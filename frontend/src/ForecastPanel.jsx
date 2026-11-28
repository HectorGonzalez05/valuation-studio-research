import React from 'react';
import { SlidersHorizontal, AudioWaveform } from 'lucide-react';
import { money, pct } from './main';

export const forecastDefaults = { years: 5, paths: 1000, seed: 42, macroEnabled: true };

export function simulationSettings(forecast) {
  if (!forecast.available) return forecastDefaults;
  return {
    years: forecast.cashFlow.length,
    paths: forecast.pathCount,
    seed: forecast.seed,
    macroEnabled: forecast.macro.enabled,
    volatility: forecast.assumptions.volatility * 100,
    regimeScale: forecast.assumptions.regimeScale,
    growthSensitivity: forecast.assumptions.growthSensitivity,
    discountSensitivity: forecast.assumptions.discountSensitivity,
  };
}

function ForecastChart({ rows, currency }) {
  const width = 760;
  const height = 280;
  const left = 74;
  const right = width - 30;
  const top = 15;
  const bottom = height - 36;
  const maximum = Math.max(...rows.map((row) => row.p90)) * 1.08;
  const x = (index) => left + (right - left) * index / (rows.length - 1);
  const y = (value) => bottom - (bottom - top) * value / maximum;
  const points = (key) => rows.map((row, index) => `${x(index)},${y(row[key])}`);
  const band = [...points('p90'), ...points('p10').reverse()].join(' ');
  const labelStep = rows.length > 6 ? 2 : 1;
  return <>
    <svg className="rs-chart" viewBox={`0 0 ${width} ${height}`} role="img"
      aria-label="Annual cash-flow forecast, showing the median and middle 80 percent of paths. Exact values are in the expandable table below.">
      {[0, .25, .5, .75, 1].map((tick) => <g key={tick}>
        <line x1={left} x2={right} y1={y(tick * maximum)} y2={y(tick * maximum)} className="rs-gridline" />
        <text x={left - 9} y={y(tick * maximum) + 4} textAnchor="end">{money(tick * maximum, currency, true)}</text>
      </g>)}
      <polygon points={band} className="rs-band" />
      <polyline points={points('p50').join(' ')} className="rs-median" />
      {rows.map((row, index) => <g key={row.year}>
        <circle cx={x(index)} cy={y(row.p50)} r="4" className="rs-dot">
          <title>{`Year ${index + 1} median ${money(row.p50, currency, true)}`}</title>
        </circle>
        {(index % labelStep === 0 || index === rows.length - 1) &&
          <text x={x(index)} y={height - 9} textAnchor="middle">Year {index + 1}</text>}
      </g>)}
    </svg>
    <ul className="rs-legend"><li><i /> P10–P90 range</li><li><i /> P50 median</li></ul>
    <details className="rs-details">
      <summary>View annual forecast data</summary>
      <div className="rs-table-wrap"><table className="rs-table">
        <thead><tr><th scope="col">Year</th><th scope="col">P10</th><th scope="col">P50</th><th scope="col">P90</th></tr></thead>
        <tbody>{rows.map((row, index) => <tr key={row.year}><th scope="row">{index + 1}</th>
          {['p10', 'p50', 'p90'].map((key) => <td key={key}>{money(row[key], currency, true)}</td>)}
        </tr>)}</tbody>
      </table></div>
    </details>
  </>;
}

function NumberSetting({ label, value, onChange, ...input }) {
  return <label className="rs-field">{label}<input type="number" value={value ?? ''}
    onChange={(event) => onChange(event.target.value === '' ? null : event.target.valueAsNumber)} {...input} /></label>;
}

function SimulationForm({ forecast, settings, setSettings, onRun, pending, error }) {
  const update = (name) => (value) => setSettings((current) => ({ ...current, [name]: value }));
  const model = forecast.assumptions;
  return <form className="rs-card rs-simulation" onSubmit={(event) => { event.preventDefault(); onRun(); }}>
    <h2><SlidersHorizontal size={20} /> Simulation controls</h2>
    <p>Choose how much uncertainty to simulate.</p>
    <label className="rs-field rs-range"><span>Cash-flow horizon <b>{settings.years} years</b></span>
      <input type="range" min="3" max="10" value={settings.years}
        onChange={(event) => update('years')(event.target.valueAsNumber)} /></label>
    <label className="rs-field rs-range"><span>Simulated paths <b>{settings.paths.toLocaleString()}</b></span>
      <input type="range" min="200" max="5000" step="100" value={settings.paths}
        onChange={(event) => update('paths')(event.target.valueAsNumber)} /></label>
    <button className="rs-primary" disabled={pending}>{pending ? 'Simulating…' : 'Run simulation'}</button>
    {error && <p className="rs-error" role="alert">{error}</p>}
    <details className="rs-details">
      <summary>Advanced assumptions</summary>
      <div className="rs-fields">
        <NumberSetting label="Random seed" min={0} max={4294967295} value={settings.seed} required onChange={update('seed')} />
        <NumberSetting label="WACC override (%)" min={1} max={30} step="any" value={settings.wacc} placeholder={pct(model?.wacc)} onChange={update('wacc')} />
        <NumberSetting label="Terminal growth (%)" min={1} max={5} step="any" value={settings.terminalGrowth} placeholder={pct(model?.terminalGrowth)} onChange={update('terminalGrowth')} />
        <NumberSetting label="Annual cash-flow volatility (%)" min={0} max={25} step="any" value={settings.volatility} required onChange={update('volatility')} />
        <NumberSetting label="Regime growth effect multiplier" min={0} max={2} step="any" value={settings.regimeScale} required onChange={update('regimeScale')} />
        <NumberSetting label="FCFF growth response per 1 pp inflation gap" min={0} max={2} step="any" value={settings.growthSensitivity}
          required onChange={update('growthSensitivity')} />
        <NumberSetting label="WACC response per 1 pp rate gap" min={0} max={2} step="any" value={settings.discountSensitivity}
          required onChange={update('discountSensitivity')} />
        <label className="rs-check"><input type="checkbox" checked={settings.macroEnabled}
          onChange={(event) => update('macroEnabled')(event.target.checked)} /> Apply the modeled rate exposure</label>
      </div>
    </details>
  </form>;
}

function RegimeModel({ forecast, currency }) {
  const { regimes, macro, assumptions } = forecast;
  const points = (value) => Number.isFinite(value) ? value.toFixed(2) + ' pp' : 'unavailable';
  const asMoney = (value) => money(value, currency, forecast.valuation.unit !== 'perShare');
  return <section className="rs-card rs-model">
    <h2>Advanced model</h2>
    <p>Inspect the assumptions that shape the range.</p>
    <details className="rs-details">
      <summary>Markov regime switching</summary>
      <div className="rs-model-detail">
        <p>Each path starts in the {regimes.initial.toLowerCase()} regime. Rows show the assumed chances of moving to each regime the following year.</p>
        <div className="rs-table-wrap"><table className="rs-table">
          <thead><tr><th scope="col">From / to</th>{regimes.labels.map((name) => <th key={name} scope="col">{name}</th>)}</tr></thead>
          <tbody>{regimes.labels.map((name, index) => <tr key={name}><th scope="row">{name}</th>
            {regimes.transition[index].map((value, column) => <td key={regimes.labels[column]}>{pct(value)}</td>)}
          </tr>)}</tbody>
        </table></div>
        <p>Simulated paths by regime in each forecast year.</p>
        <div className="rs-table-wrap"><table className="rs-table">
          <thead><tr><th scope="col">Year</th>{regimes.labels.map((name) => <th key={name} scope="col">{name}</th>)}</tr></thead>
          <tbody>{regimes.yearlyShares.map(({ year, shares }) => <tr key={year}><th scope="row">{year}</th>
            {shares.map((value, column) => <td key={regimes.labels[column]}>{pct(value)}</td>)}
          </tr>)}</tbody>
        </table></div>
      </div>
    </details>
    <details className="rs-details"><summary>Monte Carlo cash-flow paths</summary>
      <div className="rs-model-detail">
        <p>{forecast.pathCount.toLocaleString()} paths with seed {forecast.seed}. Annual cash flows compound from the last positive FCFF with baseline growth of {pct(assumptions.baseGrowth)} and annual shocks with a {pct(assumptions.volatility)} standard deviation before bounds.</p>
        <p>P10, P50 and P90 are percentiles of the simulated outcomes.</p>
      </div>
    </details>
    <details className="rs-details"><summary>FRED counterfactual</summary>
      <div className="rs-model-detail">
        {macro.available ? <>
          <p>Policy-rate gap {points(macro.rateGapPp)} and inflation gap {points(macro.inflationGapPp)}. The assumed FCFF growth response starts at {points(macro.growthImpactPp)} and fades over three years. The WACC response is {points(macro.discountImpactPp)}.</p>
          <dl className="rs-mini-dl">
            <div><dt>Macro-neutral median</dt><dd>{asMoney(macro.neutralMedian)}</dd></div>
            <div><dt>Growth channel</dt><dd>{asMoney(macro.growthDelta)}</dd></div>
            <div><dt>Discount-rate channel</dt><dd>{asMoney(macro.discountDelta)}</dd></div>
            <div><dt>Combined median change</dt><dd>{asMoney(macro.combinedDelta)}</dd></div>
          </dl>
          <p>{macro.enabled ? 'The forecast applies the exposure.' : 'The forecast currently uses the macro-neutral paths.'} The comparison uses identical draws.</p>
        </> : <p>Comparable macro observations are unavailable for this run.</p>}
      </div>
    </details>
  </section>;
}

export default function ForecastPanel({ run, settings, setSettings, onRun, pending, error }) {
  const { model, forecast } = run;
  const unit = forecast.valuation?.unit === 'perShare' ? 'per share' : 'of equity';
  return <div className="rs-layout">
    <div className="rs-column">
      <section className="rs-card">
        <div className="rs-card-header"><div><h2>Forecast cash flows</h2>
          <p>The middle 80% of simulated annual free cash flows.</p></div>
          {forecast.available && <span className="rs-pill"><AudioWaveform size={14} /> {forecast.pathCount.toLocaleString()} simulated paths</span>}</div>
        {forecast.available ? <ForecastChart rows={forecast.cashFlow} currency={model.currency} /> : <p className="rs-empty">{forecast.reason}</p>}
      </section>
      {forecast.available && <section className="rs-card">
        <h2>Modeled value {unit}</h2>
        <div className="rs-percentiles">
          {[['P10 downside', 'p10'], ['P50 median', 'p50'], ['P90 upside', 'p90']].map(([label, key]) =>
            <div key={key}><small>{label}</small><strong>{money(forecast.valuation[key], model.currency, unit !== 'per share')}</strong></div>)}
        </div>
        {forecast.valuation.reference != null && <div className="rs-market">
          <strong>{pct(forecast.valuation.aboveReferenceShare)} of simulated valuations above {money(forecast.valuation.reference, model.currency)}</strong>
          <meter min="0" max="1" value={forecast.valuation.aboveReferenceShare}
            aria-label="Share of simulated valuations above the reference price" />
          <p>{model.sample ? 'Illustrative reference price.' : 'Compared with the available market quote.'} The percentage describes the selected model assumptions.</p>
        </div>}
        <p>{forecast.limitations?.[0]}</p>
      </section>}
    </div>
    <aside className="rs-column">
      {forecast.available && <>
        <SimulationForm {...{ forecast, settings, setSettings, onRun, pending, error }} />
        <RegimeModel forecast={forecast} currency={model.currency} />
      </>}
    </aside>
  </div>;
}
