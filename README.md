# Valuation Studio Research

A standalone React workspace built around the existing Python DCF model. It opens with a fictional company and shows how source evidence, assumptions and uncertainty affect a valuation.

## Run locally

Clone this repository, then use [uv](https://docs.astral.sh/uv/) to install the locked Python dependencies and start the server.

```sh
git clone https://github.com/HectorGonzalez05/valuation-studio-research.git
cd valuation-studio-research
uv sync --locked
uv run --locked gunicorn react_server:server --bind 127.0.0.1:8057 --workers 1 --threads 4 --timeout 120
```

Open [Valuation Studio Research](http://127.0.0.1:8057). The React build is included. One worker keeps each in-memory research run and its chat available for an hour. Restarting the server clears those runs.

Try **Show FRED’s impact** in the assistant, open **Forecast**, and then expand **Advanced assumptions**. **Scenarios** contains the sensitivity grid, cash-flow history and CSV export. **Open DCF controls** brings up the original WACC dial, presets and ambience settings in this copy of the studio. Under **Evidence**, paste public text to extract relevant sentences and classify them by topic.

## Data and assistant setup

- **Yahoo Finance** provides financial statements when selected and supports the inherited quote and capital-input lookup. The sample works offline.
- **SEC EDGAR** supplies optional statement history and the latest U.S. 10-K evidence when available. Set `SEC_USER_AGENT` to your organization or product name followed by a monitored contact email before launching the server. The file excerpts come from the [official SEC filings APIs](https://www.sec.gov/search-filings/edgar-application-programming-interfaces).
- **FRED** uses public CSV observations for the federal funds rate, CPI and real GDP. An optional `FRED_API_KEY` switches requests to the [FRED API](https://fred.stlouisfed.org/docs/api/fred/series_observations.html). The evidence view shows when a source returns only partial data.
- **Chat** defaults to built-in guided answers. Set both `VALUATION_ASSISTANT_MODEL` and `ANTHROPIC_API_KEY` to enable AI answers. With the provider enabled, the typed question, modeled results and eligible public-source evidence are sent to Anthropic. Pasted evidence passages stay within the local research run. The app falls back to guided answers if the provider times out.

## Forecast methodology

The simulation starts with the most recent annual free cash flow to the firm and requires that value to be positive. It draws each year's economic regime from a preset Markov transition matrix, adds a normally distributed cash-flow growth shock, and applies the original DCF framework to each path. P10, P50 and P90 describe the modeled distribution. Use the same assumptions and seed to reproduce a run.

The macro run maps the inflation gap relative to 2% to an assumed FCFF growth change that fades over three years. It maps the federal-funds-rate gap relative to 3% to an assumed WACC change. Both exposures are editable. Real GDP is context only. The macro comparison holds the random draws constant. The preset transition probabilities, exposures and ranges require calibration and out-of-sample validation before use as evidence of a competitive investment advantage.

## Edit the React interface

Use Node.js 22.12 or newer and pnpm. With the Python server running, run these commands from the repository root.

```sh
cd frontend
pnpm install --frozen-lockfile
pnpm dev
```

Run `pnpm build` from `frontend` to update the Flask-served build.

## Credits

This research workspace builds on [Valuation Studio](https://github.com/HectorGonzalez05/valuation-studio) and the original [DCF AI Calculator](https://github.com/NIsaeff/dcf-ai-calculator).
