"""Serve the React dashboard and its Python valuation API."""

import os
import re
from collections import OrderedDict
from functools import lru_cache
from math import isfinite
from pathlib import Path
from threading import Lock
from time import monotonic
from uuid import uuid4

import pandas as pd
import yfinance as yf
from flask import Flask, jsonify, request, send_from_directory

from dcf_calculator.core.dcf_valuation import perform_dcf_valuation
from dcf_calculator.core.fcff import convert_api_data_to_dataframe
from dcf_calculator.core.growth_rates import calculate_revenue_growth_rate
from dcf_calculator.core.wacc import calculate_wacc
from dcf_calculator.data.demo_case import DEMO_QUOTE, DEMO_TICKER, get_demo_cash_flows
from dcf_calculator.data.edgar_api import get_edgar_fcff_dataframe
from dcf_calculator.data.yahoofin_api import get_fcff_dataframe
from dcf_calculator.layouts.sensitivity import calculate_sensitivity_grid
from research_assistant import answer_question
from research_forecast import simulate_forecast
from research_sources import MAX_PASTED_TEXT, research_context, with_pasted_evidence

server = Flask(__name__)
server.config["MAX_CONTENT_LENGTH"] = 65536
DIST = Path(__file__).parent / "frontend" / "dist"
RUNS = OrderedDict()
RUN_LOCK = Lock()
RUN_TTL = 3600


@lru_cache(maxsize=32)
def company_inputs(symbol: str, source: str, years: int, cache_window: int) -> tuple:
    """Return one snapshot of financial statements, quote and capital inputs."""
    if symbol == "DEMO":
        return get_demo_cash_flows(years), calculate_wacc(DEMO_TICKER), DEMO_QUOTE
    raw = get_fcff_dataframe(symbol) if source == "yahoo" else get_edgar_fcff_dataframe(symbol, years)
    frame = convert_api_data_to_dataframe(raw, source=source)
    if frame is None or (frame := frame.dropna(subset=["fcff"]).sort_index().tail(years)).empty:
        raise LookupError("No complete cash-flow history is available for this ticker.")
    return frame.to_dict("index"), calculate_wacc(symbol), yf.Ticker(symbol).info


@server.post("/api/valuation")
def valuation():
    """Calculate base value and sensitivity scenarios for the selected company."""
    return build_valuation(request.get_json(silent=True))


def json_finite(value):
    if isinstance(value, dict):
        return {key: json_finite(item) for key, item in value.items()}
    if isinstance(value, list):
        return [json_finite(item) for item in value]
    if isinstance(value, float) and not isfinite(value):
        return None
    return value


def build_valuation(payload):
    if not isinstance(payload, dict):
        return jsonify(error="Send the model assumptions as JSON."), 400
    symbol = str(payload.get("ticker", "DEMO")).strip().upper()
    source = payload.get("source", "yahoo")
    if not re.fullmatch(r"[A-Z0-9^][A-Z0-9.=-]{0,14}", symbol) or source not in ("yahoo", "edgar"):
        return jsonify(error="Enter a valid ticker and choose a data source."), 400
    if source == "edgar" and symbol != "DEMO" and "@" not in os.getenv("SEC_USER_AGENT", ""):
        return jsonify(error="Set SEC_USER_AGENT with a monitored contact email to load SEC data. Yahoo Finance and the sample are available here."), 422
    years = payload.get("years", 5)
    history_years = payload.get("historyYears", 5)
    growth = payload.get("growth", 2.5)
    override = payload.get("wacc")
    if (
        type(years) is not int or not 3 <= years <= 10
        or type(history_years) is not int or not 3 <= history_years <= 10
        or type(growth) not in (int, float) or not 1 <= growth <= 5
        or (override is not None and (type(override) not in (int, float) or not 1 <= override <= 30))
    ):
        return jsonify(error="Check the projection horizon, growth rate and WACC range."), 400
    if override is not None and override <= growth:
        return jsonify(error="WACC must be greater than terminal growth."), 422
    try:
        history, capital, quote = company_inputs(symbol, source, history_years, int(monotonic() // 300))
        financial_currency = quote.get("financialCurrency") or quote.get("currency")
        if source == "edgar" and symbol != "DEMO":
            if financial_currency and financial_currency != "USD":
                return jsonify(error="The SEC statement model uses USD filings and needs matching capital inputs. Use Yahoo Finance for this ticker."), 422
            financial_currency = "USD"
        rate = capital["wacc"] if override is None else override / 100
        if not isfinite(rate) or rate <= growth / 100:
            return jsonify(error="WACC must be greater than terminal growth."), 422
        series = pd.Series({year: row["fcff"] for year, row in history.items()}).sort_index()
        forecast_growth = 0.05
        if len(series) > 1:
            historical = calculate_revenue_growth_rate(series, method="geometric")
            forecast_growth = min(max(historical * 0.75, 0.03), 0.12) if isfinite(historical) else 0.05
        forecast = [float(series.iloc[-1]) * (1 + forecast_growth) ** year for year in range(1, years + 1)]
        frame = pd.DataFrame({"projected_fcff": forecast})
        assumptions = {"wacc": rate, "total_debt": capital.get("total_debt", 0), "cash": capital.get("cash", 0)}
        shares = quote.get("sharesOutstanding")
        shares = shares if shares and isfinite(shares) and shares > 0 else None
        result = perform_dcf_valuation(frame, assumptions, growth / 100, shares)
        discount_rates, growth_rates, grid = calculate_sensitivity_grid(frame, assumptions, growth / 100, shares)
        higher_growth = pd.DataFrame({"projected_fcff": [
            float(series.iloc[-1]) * (1 + forecast_growth + .01) ** year for year in range(1, years + 1)
        ]})
        higher_growth_result = perform_dcf_valuation(higher_growth, assumptions, growth / 100, shares)
        value_key = "value_per_share" if shares else "equity_value"
        body = jsonify(json_finite(dict(
            ticker=symbol, sample=symbol == "DEMO", source=source, history=history,
            forecast=forecast, forecastGrowth=forecast_growth, result=result, shares=shares,
            quote=quote.get("currentPrice") or quote.get("regularMarketPrice"),
            currency=financial_currency,
            quoteCurrency=quote.get("currency"), discountRates=discount_rates, growthRates=growth_rates, grid=grid,
            operatingGrowthImpact=higher_growth_result[value_key] - result[value_key],
        )))
        return body, 200
    except LookupError as error:
        return jsonify(error=str(error)), 404
    except Exception:
        server.logger.exception("Valuation request failed for %s", symbol)
        return jsonify(error="The valuation is unavailable. Try again or load the sample model."), 502


def get_run(run_id):
    with RUN_LOCK:
        run = RUNS.get(run_id)
        if run and monotonic() - run["created"] < RUN_TTL:
            RUNS.move_to_end(run_id)
            return run
        RUNS.pop(run_id, None)
        return None


@server.post("/api/research")
def start_research():
    """Gather one company snapshot, source context and a forecast from the same inputs."""
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return jsonify(error="Send the research inputs as JSON."), 400
    pasted_text = payload.get("pastedText", "")
    if not isinstance(pasted_text, str) or len(pasted_text) > MAX_PASTED_TEXT:
        return jsonify(error="Enter up to 12,000 characters of public research text."), 400
    response, status = build_valuation(payload)
    if status != 200:
        return response, status
    model = response.get_json()
    context = research_context(model, pasted_text=pasted_text)
    forecast = simulate_forecast(model, {}, context["macro"])
    run_id = uuid4().hex
    with RUN_LOCK:
        RUNS[run_id] = {"created": monotonic(), "model": model, "context": context, "forecast": forecast}
        if len(RUNS) > 48:
            RUNS.popitem(last=False)
    return jsonify(runId=run_id, model=model, context=context, forecast=forecast)


@server.post("/api/research/<run_id>/forecast")
def update_forecast(run_id):
    run = get_run(run_id)
    if run is None:
        return jsonify(error="This session expired. Run research again."), 404
    options = request.get_json(silent=True)
    if not isinstance(options, dict):
        return jsonify(error="Send the simulation settings as JSON."), 400
    try:
        forecast = simulate_forecast(run["model"], options, run["context"]["macro"])
    except ValueError as error:
        return jsonify(error=str(error)), 422
    with RUN_LOCK:
        run["forecast"] = forecast
    return jsonify(forecast=forecast)


@server.post("/api/research/<run_id>/assistant")
def research_assistant(run_id):
    run = get_run(run_id)
    if run is None:
        return jsonify(error="This session expired. Run research again."), 404
    payload = request.get_json(silent=True)
    question = payload.get("question") if isinstance(payload, dict) else None
    if not isinstance(question, str) or not question.strip() or len(question) > 500:
        return jsonify(error="Enter a question between 1 and 500 characters."), 400
    return jsonify(answer_question(question.strip(), run["model"], run["forecast"], run["context"]))


@server.post("/api/research/<run_id>/evidence")
def extract_evidence(run_id):
    run = get_run(run_id)
    if run is None:
        return jsonify(error="This session expired. Run research again."), 404
    payload = request.get_json(silent=True)
    pasted_text = payload.get("pastedText") if isinstance(payload, dict) else None
    if not isinstance(pasted_text, str) or len(pasted_text) > MAX_PASTED_TEXT:
        return jsonify(error="Enter up to 12,000 characters of public research text."), 400
    with RUN_LOCK:
        run["context"] = with_pasted_evidence(run["context"], pasted_text)
        context = run["context"]
    return jsonify(context=context)


@server.errorhandler(413)
def body_too_large(_error):
    return jsonify(error="The research request is too large."), 413


@server.get("/")
@server.get("/classic")
def index():
    """Serve the built dashboard."""
    return send_from_directory(DIST, "index.html")


@server.get("/assets/<path:name>")
def assets(name: str):
    """Serve hashed assets from the React build."""
    return send_from_directory(DIST / "assets", name)
