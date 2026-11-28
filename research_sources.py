"""Build source-linked research context from public data and the DCF inputs."""

import csv
import io
import json
import os
import re
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from functools import lru_cache
from math import isfinite
from threading import Lock
from time import monotonic, sleep
from urllib.parse import quote

import requests
from bs4 import BeautifulSoup


FRED_SERIES = {
    "FEDFUNDS": ("rate", "Federal funds rate", "Federal Reserve Board", None),
    "CPIAUCSL": ("inflation", "CPI inflation", "U.S. Bureau of Labor Statistics", "year over year"),
    "GDPC1": ("gdpGrowth", "Real GDP growth", "U.S. Bureau of Economic Analysis", "year over year"),
}
RATE_BENCHMARK = 3.0
INFLATION_BENCHMARK = 2.0
MAX_PASTED_TEXT = 12_000
SEC_ARCHIVES = "https://www.sec.gov/Archives/edgar/data"
SEC_SEARCH = "https://www.sec.gov/edgar/search/"
SEC_REQUEST_LOCK = Lock()
last_sec_request = 0.0

TOPICS = {
    "financing": ("Financing costs", r"interest rates?|interest expense|borrowings?|refinanc\w+", "Test how financing costs affect the discount rate."),
    "costs": ("Operating costs", r"inflation|input costs?|labor costs?|raw materials|supply chain", "Test whether rising expenses could reduce cash-flow growth."),
    "demand": ("Customer demand", r"demand|consumer spending|customer budgets?|volume decline", "Test how weaker or stronger demand could affect cash-flow growth."),
    "competition": ("Competitive pressure", r"competition|competitors?|pricing pressure|market share", "Test whether pricing pressure could limit cash-flow growth."),
    "reinvestment": ("Reinvestment", r"capital (?:expenditures?|investments?)|capital intens\w+", "Review the cash the business may need to reinvest."),
    "currency": ("Currency exposure", r"foreign exchange|exchange rates?|currenc(?:y|ies)", "Review the potential sensitivity of reported cash flow to exchange rates."),
}


def status(state, message):
    return {"state": state, "message": message}


def evidence_card(card_id, title, kind, source, detail, **metadata):
    return {"id": card_id, "title": title, "kind": kind, "source": source, "detail": detail, **metadata}


def fetch_text(url, *, limit, params=None, user_agent=None):
    """Bound the response body and rate-limit the SEC requests in this process."""
    global last_sec_request
    headers = {"User-Agent": user_agent} if user_agent else None
    if user_agent:
        with SEC_REQUEST_LOCK:
            sleep(max(0.0, 0.2 - (monotonic() - last_sec_request)))
            last_sec_request = monotonic()
    with requests.get(url, params=params, headers=headers, stream=True, timeout=(3, 4), allow_redirects=False) as response:
        response.raise_for_status()
        if response.status_code != 200:
            raise ValueError("The source did not return a data response.")
        body = bytearray()
        deadline = monotonic() + 8
        for chunk in response.iter_content(chunk_size=64 * 1024):
            body.extend(chunk)
            if len(body) > limit or monotonic() > deadline:
                raise ValueError("The source response exceeded retrieval limits.")
        return body.decode("utf-8-sig", errors="replace")


def parse_observations(rows, series):
    observations = {}
    for recorded_at, value in rows:
        try:
            day, number = date.fromisoformat(recorded_at), float(value)
        except (ValueError, TypeError):
            continue
        if isfinite(number) and day <= date.today():
            observations[day] = number
    if not observations:
        return None
    newest = max(observations)
    if not FRED_SERIES[series][3]:
        return round(observations[newest], 2), newest.isoformat()
    for day in sorted(observations, reverse=True):
        if (newest - day).days > 93:
            break
        previous = observations.get(date(day.year - 1, day.month, 1))
        if previous:
            return round(100 * (observations[day] / previous - 1), 2), day.isoformat()
    return None


def get_fred_export(series, since):
    try:
        raw = fetch_text(
            "https://fred.stlouisfed.org/graph/fredgraph.csv",
            limit=256_000,
            params={"id": series, "cosd": since},
        )
        rows = csv.DictReader(io.StringIO(raw, newline=""))
        return parse_observations(((row.get("observation_date") or row.get("DATE"), row.get(series)) for row in rows), series)
    except (requests.RequestException, ValueError, csv.Error):
        return None


def get_fred_series(series, api_key, since):
    try:
        raw = fetch_text("https://api.stlouisfed.org/fred/series/observations", limit=512_000, params={
            "series_id": series, "api_key": api_key, "file_type": "json", "observation_start": since,
        })
        rows = json.loads(raw)["observations"]
        return parse_observations(((row.get("date"), row.get("value")) for row in rows), series)
    except (requests.RequestException, ValueError, KeyError, TypeError):
        return None


@lru_cache(maxsize=8)
def fred_snapshot(api_key, cache_window):
    since = date(date.today().year - 2, 1, 1).isoformat()
    with ThreadPoolExecutor(max_workers=len(FRED_SERIES)) as pool:
        if api_key:
            by_series = {series: pool.submit(get_fred_series, series, api_key, since) for series in FRED_SERIES}
        else:
            by_series = {series: pool.submit(get_fred_export, series, since) for series in FRED_SERIES}
        return {series: future.result() for series, future in by_series.items()}


@lru_cache(maxsize=4)
def sec_tickers(user_agent, cache_day):
    raw = fetch_text("https://www.sec.gov/files/company_tickers.json", limit=2_000_000, user_agent=user_agent)
    return {row["ticker"].replace(".", "-"): int(row["cik_str"]) for row in json.loads(raw).values()}


def paragraphs_from_filing(html):
    soup = BeautifulSoup(html, "lxml")
    for hidden in soup.find_all(["script", "style", "noscript", "ix:header", "ix:hidden"]):
        hidden.decompose()
    blocks = ("p", "div", "li", "td", "h1", "h2", "h3", "h4")
    section = None
    for node in soup.find_all(blocks):
        if node.find(blocks):
            continue
        paragraph = re.sub(r"\s+", " ", node.get_text(" ", strip=True)).strip()
        if len(paragraph) < 150:
            heading = re.match(r"^Item\s+(\d{1,2}[A-Z]?)\.?\s+(?:[A-Z]|$)", paragraph, flags=re.I)
            if heading:
                section = f"Item {heading.group(1).upper()}"
        if len(paragraph) >= 70:
            yield paragraph, section


def topic_cards(paragraphs, source, filing_url=None, filed_at=None):
    best = {}
    for paragraph, section in paragraphs:
        for sentence in re.split(r"(?<=[.!?])\s+(?=[A-Z])", paragraph):
            if not 45 <= len(sentence) <= 850:
                continue
            for topic, (title, pattern, interpretation) in TOPICS.items():
                matches = list(re.finditer(rf"\b(?:{pattern})\b", sentence, flags=re.I))
                if not matches:
                    continue
                start = max(0, matches[0].start() - 100) if len(sentence) > 360 else 0
                excerpt = sentence[start:start + 360].strip()
                score = (section in ("Item 1A", "Item 7"), len(matches), 100 <= len(sentence) <= 360)
                if topic not in best or score > best[topic][0]:
                    card = evidence_card(
                        f"{'sec' if filing_url else 'pasted'}-{topic}", title, "Extracted", source,
                        f"The text mentions {title.lower()}. Review the excerpt for context.", topic=topic,
                        excerpt=excerpt, interpretation=interpretation, url=filing_url, date=filed_at, section=section,
                    )
                    best[topic] = (score, card)
    return [card for _, card in sorted(best.values(), key=lambda entry: entry[0], reverse=True)][:5]


@lru_cache(maxsize=48)
def sec_evidence(symbol, user_agent, cache_hour):
    try:
        cik = sec_tickers(user_agent, int(monotonic() // 86_400)).get(symbol.replace(".", "-"))
        if not cik:
            return [], status("unavailable", "No SEC company match was found for this ticker.")
        raw = fetch_text(f"https://data.sec.gov/submissions/CIK{cik:010d}.json", limit=2_000_000, user_agent=user_agent)
        recent = json.loads(raw)["filings"]["recent"]
        entries = zip(recent["form"], recent["filingDate"], recent["accessionNumber"], recent["primaryDocument"])
        filing = next((entry for entry in entries if entry[0] == "10-K"), None)
        if filing is None:
            return [], status("unavailable", "No recent Form 10-K was found for this ticker.")
        _, filed_at, accession, document = filing
        accession = accession.replace("-", "")
        if not re.fullmatch(r"\d{18}", accession) or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]*", document):
            raise ValueError("Unexpected SEC filing path.")
        url = f"{SEC_ARCHIVES}/{cik}/{accession}/{document}"
        metadata = evidence_card("sec-filing", "Latest annual filing", "Observed", "SEC EDGAR · Form 10-K", f"Form 10-K for {symbol} filed {filed_at}.", url=url, date=filed_at)
    except (requests.RequestException, ValueError, KeyError, TypeError):
        return [], status("unavailable", "The SEC filing index could not be retrieved. You can paste an excerpt to analyze it here.")
    try:
        html = fetch_text(url, limit=8_000_000, user_agent=user_agent)
        extracted = topic_cards(paragraphs_from_filing(html), "SEC EDGAR · Form 10-K", url, filed_at)
    except (requests.RequestException, ValueError):
        return [metadata], status("unavailable", "The filing link is available, but its excerpts could not be retrieved within the download limits.")
    message = "Extracted company topics from the latest Form 10-K." if extracted else "The annual filing is linked. No matching research excerpts were found."
    return [metadata, *extracted], status("available", message)


def cash_amount(value, currency):
    for unit, scale in (("B", 1e9), ("M", 1e6)):
        if abs(value) >= scale:
            return f"{currency} {value / scale:,.2f}{unit}".strip()
    return f"{currency} {value:,.0f}".strip()


def financial_evidence(model):
    ticker = model["ticker"]
    sample = model.get("sample") or ticker == "DEMO"
    history = sorted((str(year), row["fcff"]) for year, row in model.get("history", {}).items())
    if not history:
        return [], status("unavailable", "There is no cash-flow history in this valuation.")
    source = "Illustrative studio sample" if sample else "SEC EDGAR" if model.get("source") == "edgar" else "Yahoo Finance"
    url = None
    if source == "SEC EDGAR":
        url = SEC_SEARCH
    elif source == "Yahoo Finance":
        url = f"https://finance.yahoo.com/quote/{quote(ticker, safe='')}/cash-flow/"
    year, cash_flow = history[-1]
    currency = model.get("currency") or ""
    cards = [evidence_card(
        "financial-fcff", "Latest historical cash flow", "Illustrative" if sample else "Modeled", source,
        f"The model calculated free cash flow to the firm for {year} at {cash_amount(cash_flow, currency)} from its selected statements.",
        url=url, date=year, topic="cashflow",
        interpretation="This is the starting cash flow for the forecast.",
    )]
    if len(history) > 1 and history[-2][1] > 0:
        change = 100 * (cash_flow / history[-2][1] - 1)
        cards.append(evidence_card(
            "financial-change", "Historical cash-flow change", "Illustrative" if sample else "Modeled", source,
            f"Free cash flow changed {change:+.1f}% from {history[-2][0]} to {year}, using the same source and calculation.",
            url=url, date=year, topic="cashflow", interpretation="Compare the last yearly change with the forecast growth assumption.",
        ))
    message = "Using the studio's sample financial statements." if sample else f"Using the financial statements already loaded from {source}."
    return cards, status("illustrative" if sample else "available", message)


def macro_evidence(model_is_sample):
    macro = {
        "rate": None, "inflation": None, "gdpGrowth": None, "observedAt": None, "mode": "unavailable",
        "rateBenchmark": RATE_BENCHMARK, "inflationBenchmark": INFLATION_BENCHMARK,
    }
    if model_is_sample:
        observations = {"FEDFUNDS": (4.5, None), "CPIAUCSL": (2.8, None), "GDPC1": (2.1, None)}
    else:
        observations = fred_snapshot(os.getenv("FRED_API_KEY", "").strip(), int(monotonic() // 900))
    cards = []
    for series, (field, title, origin, transformation) in FRED_SERIES.items():
        observation = observations.get(series)
        if observation is None:
            continue
        value, observed_at = observation
        macro[field] = value
        if observed_at and (macro["observedAt"] is None or observed_at > macro["observedAt"]):
            macro["observedAt"] = observed_at
        detail = f"{value:.2f}%" + (f" {transformation}" if transformation else "") + (f" for {observed_at}." if observed_at else " in the sample scenario.")
        cards.append(evidence_card(
            f"fred-{field}", title, "Illustrative" if model_is_sample else "Modeled" if transformation else "Observed",
            "Illustrative studio sample" if model_is_sample else f"{origin} via FRED", detail,
            url=None if model_is_sample else f"https://fred.stlouisfed.org/series/{series}", date=observed_at, topic=field,
        ))
    if model_is_sample:
        macro["mode"] = "illustrative"
        return cards, macro, status("illustrative", "The sample uses fixed macro assumptions for a repeatable demonstration.")
    if cards:
        macro["mode"] = "observed" if len(cards) == len(FRED_SERIES) else "partial"
        message = "Loaded dated observations from FRED." if macro["mode"] == "observed" else "Loaded the FRED series that returned usable observations."
        return cards, macro, status("available", message)
    return cards, macro, status("unavailable", "FRED observations could not be retrieved. Macro channels start neutral where data is missing.")


def with_pasted_evidence(context, pasted_text):
    pasted_cards = []
    pasted_status = status("not_requested", "Paste a filing excerpt to extract its research topics.")
    if pasted_text.strip():
        blocks = re.split(r"\n\s*\n", pasted_text[:MAX_PASTED_TEXT])
        paragraphs = ((re.sub(r"\s+", " ", paragraph).strip(), None) for paragraph in blocks)
        pasted_cards = topic_cards(paragraphs, "User-provided text")
        message = f"Extracted {len(pasted_cards)} research topics from the supplied text." if pasted_cards else "No matching research topics were found in the supplied text."
        pasted_status = status("available", message)
    public_cards = [card for card in context["evidence"] if not card["id"].startswith("pasted-")]
    return {
        **context, "evidence": [*public_cards, *pasted_cards],
        "statuses": {**context["statuses"], "pasted": pasted_status},
    }


def research_context(model, pasted_text=""):
    """Return evidence, percentage-point macro inputs, and each source's status."""
    financials, financial_status = financial_evidence(model)
    sample = model.get("sample") or model["ticker"] == "DEMO"
    sec_cards = []
    if sample:
        macro_cards, macro, fred_status = macro_evidence(True)
        excerpt = "Our subscription demand may soften when enterprise customers reduce technology budgets. Higher interest rates may increase the cost of financing planned capital investments."
        sec_cards = [evidence_card(
            "sample-filing", "Demand and financing exposure", "Illustrative", "Illustrative annual report excerpt",
            "This sample shows how operating risks can become forecast questions.", excerpt=excerpt, topic="demand",
            interpretation="Test how weaker demand and higher financing costs would change the valuation.",
        )]
        sec_status = status("illustrative", "The sample annual report excerpt is fictional.")
    else:
        user_agent = os.getenv("SEC_USER_AGENT", "").strip()
        if "@" in user_agent:
            with ThreadPoolExecutor(max_workers=2) as pool:
                sec_result = pool.submit(sec_evidence, model["ticker"], user_agent, int(monotonic() // 3600))
                macro_cards, macro, fred_status = macro_evidence(False)
                sec_cards, sec_status = sec_result.result()
        else:
            macro_cards, macro, fred_status = macro_evidence(False)
            sec_status = status("not_configured", "Automatic filing excerpts require a SEC contact identity. You can paste filing text below.")
    return with_pasted_evidence({
        "evidence": [*financials, *macro_cards, *sec_cards],
        "macro": macro,
        "statuses": {"financials": financial_status, "fred": fred_status, "sec": sec_status},
    }, pasted_text)
