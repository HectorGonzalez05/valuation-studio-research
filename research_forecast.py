"""Seeded cash-flow and DCF scenarios with explicit economic assumptions."""

from math import isfinite
from numbers import Real

import numpy as np


REGIME_LABELS = ("Contraction", "Normal", "Expansion")
INITIAL_REGIME = 1
TRANSITION = np.array([
    [0.58, 0.36, 0.06],
    [0.15, 0.68, 0.17],
    [0.08, 0.34, 0.58],
])
REGIME_GROWTH = np.array([-0.06, 0.0, 0.045])
PERCENTILES = (10, 50, 90)


def finite_number(value):
    """Read a real number from the snapshot without treating booleans as numbers."""
    if isinstance(value, bool) or not isinstance(value, Real):
        return None
    try:
        number = float(value)
    except OverflowError:
        return None
    return number if isfinite(number) else None


def number_option(options, name, label, default, low, high, *, integer=False, nullable=False):
    value = options.get(name, default)
    if value is None and nullable:
        return None
    number = finite_number(value)
    if number is None or not low <= number <= high or (integer and type(value) is not int):
        kind = "a whole number" if integer else "a number"
        raise ValueError(f"{label} must be {kind} from {low} to {high}.")
    return int(number) if integer else number


def latest_cash_flow(history):
    """Anchor the projection to the most recent financial year in the snapshot."""
    if not isinstance(history, dict):
        return None, None
    annual_rows = {
        int(year): row for year, row in history.items()
        if str(year).isascii() and str(year).isdigit() and len(str(year)) == 4
    }
    if not annual_rows:
        return None, None
    year = max(annual_rows)
    row = annual_rows[year]
    return year, finite_number(row.get("fcff")) if isinstance(row, dict) else None


def market_context(macro, enabled, growth_sensitivity, discount_sensitivity, wacc, terminal_growth):
    """Map inflation to CF growth and policy rates to WACC via stated exposures."""
    macro = macro if isinstance(macro, dict) else {}
    rate = finite_number(macro.get("rate"))
    inflation = finite_number(macro.get("inflation"))
    rate_benchmark = finite_number(macro.get("rateBenchmark", 3.0))
    inflation_benchmark = finite_number(macro.get("inflationBenchmark", 2.0))
    rate_gap = finite_number(rate - rate_benchmark) if rate is not None and rate_benchmark is not None else None
    inflation_gap = (
        finite_number(inflation - inflation_benchmark)
        if inflation is not None and inflation_benchmark is not None else None
    )
    mode = macro.get("mode")
    if mode == "unavailable":
        rate_gap = inflation_gap = None
    available = rate_gap is not None or inflation_gap is not None
    if not available:
        mode = "unavailable"
    elif mode not in ("observed", "partial", "illustrative"):
        mode = "observed" if rate_gap is not None and inflation_gap is not None else "partial"

    growth_impact = 0.0
    adjusted_wacc = wacc
    if enabled and inflation_gap is not None:
        growth_impact = float(np.clip(-inflation_gap * growth_sensitivity, -4.0, 4.0))
    if enabled and rate_gap is not None:
        discount_impact = float(np.clip(rate_gap * discount_sensitivity, -3.0, 3.0))
        # Preserve at least a 50 bp terminal spread unless the base has a smaller spread.
        minimum_wacc = min(wacc, terminal_growth + 0.005)
        adjusted_wacc = max(wacc + discount_impact / 100, minimum_wacc)

    return {
        "enabled": enabled,
        "available": available,
        "mode": mode,
        "rateGapPp": rate_gap,
        "inflationGapPp": inflation_gap,
        "growthImpactPp": growth_impact,
        "discountImpactPp": (adjusted_wacc - wacc) * 100,
    }, adjusted_wacc


def markov_paths(rng, years, path_count):
    """Draw annual regimes using the previous annual state as the only memory."""
    cdf = TRANSITION.cumsum(axis=1)
    draws = rng.random((path_count, years))
    paths = np.empty((path_count, years), dtype=int)
    previous = np.full(path_count, INITIAL_REGIME)
    for index in range(years):
        previous = (draws[:, [index]] >= cdf[previous, :-1]).sum(axis=1)
        paths[:, index] = previous
    return paths


def cash_flow_paths(anchor, growth):
    """Limit extreme annual shocks and compound without allowing growth below −100%."""
    return anchor * np.cumprod(1 + np.clip(growth, -0.60, 0.60), axis=1)


def equity_values(paths, wacc, terminal_growth, net_debt, shares):
    """Apply the base calculator's Gordon-growth DCF to all paths at once."""
    periods = np.arange(1, paths.shape[1] + 1)
    discount = (1 + wacc) ** periods
    terminal = paths[:, -1] * (1 + terminal_growth) / (wacc - terminal_growth)
    values = (paths / discount).sum(axis=1) + terminal / discount[-1] - net_debt
    return values / shares if shares is not None else values


def quantiles(values):
    return {f"p{point}": float(value) for point, value in zip(PERCENTILES, values)}


def simulate_forecast(model: dict, options: dict, macro: dict | None) -> dict:
    """Forecast annual cash flows and DCF distributions on shared random paths.

    WACC, terminal growth and volatility options use percentages. Output assumption
    rates use fractions, macro gaps and impacts use percentage points, and paired
    valuation changes use the same units as the simulated valuation.
    """
    if not isinstance(options, dict):
        raise ValueError("Send the simulation settings as a JSON object.")
    if not isinstance(model, dict):
        return {"available": False, "reason": "Calculate a base valuation before running a forecast."}
    base_forecast = model.get("forecast")
    default_years = len(base_forecast) if isinstance(base_forecast, list) and 3 <= len(base_forecast) <= 10 else 5
    years = number_option(options, "years", "Forecast years", default_years, 3, 10, integer=True)
    path_count = number_option(options, "paths", "Simulation paths", 1000, 200, 5000, integer=True)
    seed = number_option(options, "seed", "Random seed", 42, 0, 4_294_967_295, integer=True)
    wacc_override = number_option(options, "wacc", "WACC (%)", None, 1, 30, nullable=True)
    growth_override = number_option(options, "terminalGrowth", "Terminal growth (%)", None, 1, 5, nullable=True)
    volatility = number_option(options, "volatility", "Annual volatility (%)", 4, 0, 25) / 100
    regime_scale = number_option(options, "regimeScale", "Regime intensity", 1, 0, 2)
    growth_sensitivity = number_option(options, "growthSensitivity", "Growth sensitivity", 0.35, 0, 2)
    discount_sensitivity = number_option(options, "discountSensitivity", "WACC sensitivity", 0.30, 0, 2)
    enabled = options.get("macroEnabled", True)
    if type(enabled) is not bool:
        raise ValueError("Set the macro scenario to on or off.")

    fiscal_year, anchor = latest_cash_flow(model.get("history"))
    if anchor is None or anchor <= 0:
        return {"available": False, "reason": "The latest financial year needs positive free cash flow for this forecast."}
    result = model.get("result")
    if not isinstance(result, dict):
        return {"available": False, "reason": "Calculate a base valuation before running a forecast."}
    wacc = finite_number(result.get("wacc")) if wacc_override is None else wacc_override / 100
    terminal_growth = (
        finite_number(result.get("terminal_growth_rate")) if growth_override is None else growth_override / 100
    )
    base_growth = finite_number(model.get("forecastGrowth"))
    net_debt = finite_number(result.get("net_debt"))
    if None in (wacc, terminal_growth, base_growth, net_debt):
        return {"available": False, "reason": "The base valuation is missing a usable growth, discount rate or net debt input."}
    if wacc <= terminal_growth or terminal_growth <= -1:
        if wacc_override is not None or growth_override is not None:
            raise ValueError("WACC must be greater than terminal growth.")
        return {"available": False, "reason": "The base valuation needs WACC above terminal growth."}

    shares = finite_number(model.get("shares"))
    shares = shares if shares is not None and shares > 0 else None
    currency = model.get("currency")
    currency = currency if isinstance(currency, str) and currency else None
    quote_currency = model.get("quoteCurrency")
    reference = finite_number(model.get("quote"))
    comparable = shares is not None and currency and quote_currency == currency and reference is not None and reference > 0

    macro_effect, adjusted_wacc = market_context(
        macro, enabled, growth_sensitivity, discount_sensitivity, wacc, terminal_growth
    )
    rng = np.random.default_rng(seed)
    regimes = markov_paths(rng, years, path_count)
    growth = base_growth + REGIME_GROWTH[regimes] * regime_scale + rng.normal(0, volatility, regimes.shape)
    # The current inflation gap fades to zero after year three. The WACC sensitivity is constant.
    fade = np.maximum(0, 1 - np.arange(years) / 3)
    growth_shift = macro_effect["growthImpactPp"] / 100 * fade
    with np.errstate(over="ignore", invalid="ignore", divide="ignore", under="ignore"):
        neutral_paths = cash_flow_paths(anchor, growth)
        forecast_paths = cash_flow_paths(anchor, growth + growth_shift)
        neutral = equity_values(neutral_paths, wacc, terminal_growth, net_debt, shares)
        growth_only = equity_values(forecast_paths, wacc, terminal_growth, net_debt, shares)
        discount_only = equity_values(neutral_paths, adjusted_wacc, terminal_growth, net_debt, shares)
        simulated = equity_values(forecast_paths, adjusted_wacc, terminal_growth, net_debt, shares)
        # Pair each counterfactual with its own neutral path before taking the median.
        valuation_deltas = np.array([growth_only - neutral, discount_only - neutral, simulated - neutral])
    if not all(np.isfinite(values).all() for values in (forecast_paths, simulated, neutral, valuation_deltas)):
        return {"available": False, "reason": "These cash-flow and discount assumptions exceed the model's numerical range."}

    with np.errstate(over="ignore", invalid="ignore"):
        cash_flow_bands = np.percentile(forecast_paths, PERCENTILES, axis=0).T
        value_band = np.percentile(simulated, PERCENTILES)
        median_deltas = np.percentile(valuation_deltas, 50, axis=1)
        neutral_median = np.percentile(neutral, 50)
    if not all(np.isfinite(values).all() for values in (cash_flow_bands, value_band, median_deltas, neutral_median)):
        return {"available": False, "reason": "These cash-flow and discount assumptions exceed the model's numerical range."}
    yearly_cash_flow = [
        {"year": index + 1, "fiscalYear": fiscal_year + index + 1, **quantiles(band)}
        for index, band in enumerate(cash_flow_bands)
    ]
    results = quantiles(value_band)
    results.update(
        unit="perShare" if shares is not None else "equityTotal",
        currency=currency,
        reference=reference if comparable else None,
        aboveReferenceShare=float(np.mean(simulated > reference)) if comparable else None,
    )
    growth_delta, discount_delta, combined_delta = median_deltas
    macro_effect.update(
        growthDelta=float(growth_delta),
        discountDelta=float(discount_delta),
        combinedDelta=float(combined_delta),
        neutralMedian=float(neutral_median),
    )
    return {
        "available": True,
        "seed": seed,
        "pathCount": path_count,
        "cashFlow": yearly_cash_flow,
        "valuation": results,
        "regimes": {
            "labels": list(REGIME_LABELS),
            "initial": REGIME_LABELS[INITIAL_REGIME],
            "transition": TRANSITION.tolist(),
            "yearlyShares": [
                {"year": index + 1, "shares": (np.bincount(states, minlength=3) / path_count).tolist()}
                for index, states in enumerate(regimes.T)
            ],
        },
        "assumptions": {
            "baseGrowth": base_growth,
            "wacc": wacc,
            "effectiveWacc": adjusted_wacc,
            "terminalGrowth": terminal_growth,
            "growthSensitivity": growth_sensitivity,
            "discountSensitivity": discount_sensitivity,
            "volatility": volatility,
            "regimeScale": regime_scale,
        },
        "macro": macro_effect,
        "limitations": [
            "The simulation uses preset transition probabilities and growth effects. Annual cash-flow growth is limited to −60% to +60%.",
            "U.S. inflation affects assumed cash-flow growth for three years. U.S. policy rates shift assumed WACC throughout the scenario.",
            "Macro changes compare matching paths. The two individual median effects can interact and need not add to the combined effect.",
            "The percentiles describe this simulation under its assumptions. They are not calibrated price probabilities or evidence of investment outperformance.",
        ],
    }
