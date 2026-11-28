import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion, MotionConfig, useMotionValue, useReducedMotion, useSpring, useTransform } from 'motion/react';
import { Activity, ChartNoAxesCombined, Check, Download, Grid2X2, Maximize2, Minimize2, PanelRightClose, PanelRightOpen, Pause, Play, Search, SlidersHorizontal, Sun } from 'lucide-react';
import SpatialBackdrop from './SpatialBackdrop';
import WaccDial from './WaccDial';
import './styles.css';
import './spatial.css';

const defaults = { ticker: 'DEMO', source: 'yahoo', years: 5, historyYears: 5, growth: 2.5, wacc: null };
const pct = (value) => value == null ? '—' : (value * 100).toFixed(2) + '%';
const validValue = (value) => typeof value === 'number' && Number.isFinite(value);
const money = (value, currency, compact = false) => validValue(value)
  ? new Intl.NumberFormat('en-US', {
      ...(currency ? { style: 'currency', currency } : {}),
      notation: compact ? 'compact' : 'standard', maximumFractionDigits: 2,
      minimumFractionDigits: compact ? 0 : 2,
    }).format(value)
  : '—';

function NumberField({ label, value, onChange, min, max, step = 1, placeholder }) {
  return <label className="field"><span>{label}</span>
    <input type="number" {...{ min, max, step, placeholder }} value={value ?? ''}
      onChange={(event) => onChange(event.target.value === '' ? null : event.target.valueAsNumber)} />
  </label>;
}

function Assumptions({ model, update, data, lookup, setLookup, search, loadSample, pending, notify }) {
  const updateLookup = (key, value) => setLookup((old) => ({ ...old, [key]: value }));
  return <>
    <section className="panel controls">
      <h2>Model assumptions</h2>
      <WaccDial value={model.wacc} effective={data?.result.wacc * 100}
        onChange={(value) => update('wacc', value)}
        onCommit={(value) => notify(value == null ? 'Modeled WACC restored' : 'WACC set to ' + value.toFixed(1) + '%')} />
      <NumberField label="WACC override (%)" value={model.wacc} onChange={(value) => update('wacc', value)} min={1} max={30} step={.1} placeholder="Use modeled rate" />
      <label className="field"><span>Projection horizon <b>{model.years} years</b></span>
        <input type="range" aria-label="Projection horizon" min="3" max="10" value={model.years} onChange={(event) => update('years', +event.target.value)} /></label>
      <label className="field"><span>Terminal growth <b>{model.growth.toFixed(1)}%</b></span>
        <input type="range" aria-label="Terminal growth" min="1" max="5" step=".1" value={model.growth} onChange={(event) => update('growth', +event.target.value)} /></label>
      <p className="muted">Effective WACC <strong>{pct(data?.result.wacc)}</strong></p>
    </section>
    <form className="panel controls" onSubmit={(event) => { event.preventDefault(); search(); }}>
      <h2>Company lookup</h2>
      <label className="field"><span>Stock ticker</span><input value={lookup.ticker} maxLength={15} placeholder="e.g. AAPL" required onChange={(event) => updateLookup('ticker', event.target.value.toUpperCase())} /></label>
      <label className="field"><span>Data source</span><select value={lookup.source} onChange={(event) => updateLookup('source', event.target.value)}>
        <option value="yahoo">Yahoo Finance</option><option value="edgar">SEC EDGAR</option></select></label>
      <NumberField label="Historical years" value={lookup.historyYears} onChange={(value) => updateLookup('historyYears', value)} min={3} max={10} />
      <button className="primary" disabled={pending || lookup.historyYears == null}><Search size={17} /> Analyze company</button>
      <button className="button" type="button" onClick={loadSample}>Load sample model</button>
    </form>
  </>;
}

function AmbientControls({ brightness, setBrightness, play, togglePlayback }) {
  return <section className="panel controls ambient-controls">
    <h2><Sun size={17} /> Ambience</h2>
    <label className="field"><span>Backdrop brightness <b>{brightness}%</b></span>
      <input type="range" aria-label="Backdrop brightness" min="1" max="100" value={brightness}
        onChange={(event) => setBrightness(+event.target.value)} /></label>
    <button className="button" type="button" onClick={togglePlayback}>
      {play ? <Pause size={16} /> : <Play size={16} />}
      {play ? 'Pause backdrop motion' : 'Play backdrop motion'}
    </button>
  </section>;
}

const presets = [
  { label: 'Downside', growth: 1.5, waccOffset: 1, detail: 'Lower growth' },
  { label: 'Base', growth: 2.5, waccOffset: 0, detail: 'Modeled rate' },
  { label: 'Upside', growth: 3.5, waccOffset: -1, detail: 'Higher growth' },
];

function ScenarioPresets({ apply, disabled, active }) {
  return <section className="panel scene-presets" aria-label="Scenario presets">
    <h2>Scenario presets</h2>
    <div className="preset-actions">
      {presets.map((preset) => <button key={preset.label} className="button scene-preset" disabled={disabled}
        type="button" aria-pressed={active === preset.label} onClick={() => apply(preset)}>
        <span>{preset.label}</span><small>{preset.detail}</small>
      </button>)}
    </div>
  </section>;
}

function Sensitivity({ data, selected, onSelect }) {
  const [r, c] = selected;
  const amount = data.grid[r][c];
  const base = data.result.value_per_share;
  const delta = validValue(amount) && validValue(base) ? amount - base : null;
  return <section className="panel sensitivity">
    <div className="section-heading"><div><h2>Valuation sensitivity</h2><p>Fair value per share across discount rates and terminal growth assumptions.</p></div></div>
    <div className="table-scroll">
      <table>
        <caption>WACC × terminal growth</caption>
        <thead><tr><th scope="col">WACC</th>{data.growthRates.map((rate) => <th key={rate} scope="col">{pct(rate)}</th>)}</tr></thead>
        <tbody>{data.grid.map((row, ri) => <tr key={data.discountRates[ri]}>
          <th scope="row">{pct(data.discountRates[ri])}</th>
          {row.map((value, ci) => <td key={ci} data-tone={value == null ? 'empty' : Math.min(4, Math.max(0, 2 + Math.round((value - (base ?? value)) / Math.max(1, Math.abs(base ?? value)) * 8)))}>
            <button type="button" aria-pressed={r === ri && c === ci} disabled={value == null}
              aria-label={pct(data.discountRates[ri]) + ' WACC, ' + pct(data.growthRates[ci]) + ' terminal growth, ' + money(value, data.currency)}
              className={ri === 2 && ci === 2 ? 'base-cell' : undefined}
              onClick={() => onSelect([ri, ci])}>{money(value, data.currency)}</button>
          </td>)}
        </tr>)}</tbody>
      </table>
    </div>
    <motion.div className="scenario-detail" key={r + ':' + c} initial={{ opacity: 0, y: 5 }} animate={{ opacity: 1, y: 0 }} aria-live="polite">
      <div><span>{r === 2 && c === 2 ? 'Base case' : 'Selected scenario'}</span><strong>{money(amount, data.currency)}</strong></div>
      <div><span>WACC</span><strong>{pct(data.discountRates[r])}</strong></div>
      <div><span>Terminal growth</span><strong>{pct(data.growthRates[c])}</strong></div>
      <div><span>Change from base</span><strong>{delta == null ? '—' : (delta > 0 ? '+' : '') + money(delta, data.currency)}</strong></div>
    </motion.div>
  </section>;
}

function CashFlows({ data }) {
  const past = Object.entries(data.history).map(([year, item]) => [year, item.fcff]);
  const future = data.forecast.map((value, index) => ['Y' + (index + 1), value]);
  const max = Math.max(1, ...[...past, ...future].map(([, value]) => Math.abs(value)));
  return <section className="panel sensitivity"><h2>Free cash flow</h2>
    <p className="muted">Historical statements and model projections.</p>
    <ul className="flow-list">{[...past, ...future].map(([year, value], index) =>
      <li key={year}><span>{year}</span><div className="bar-track">
        <motion.div className={index >= past.length ? 'projected' : ''} initial={{ width: 0 }} animate={{ width: Math.abs(value) / max * 100 + '%' }} />
      </div><strong>{money(value, data.currency, true)}</strong></li>)}</ul>
  </section>;
}

function Breakdown({ data }) {
  const { result, currency } = data;
  return <section className="panel sensitivity"><h2>Valuation breakdown</h2><dl className="breakdown">
    {[['Enterprise value', result.enterprise_value], ['Equity value', result.equity_value], ['Present value of projected cash flows', result.pv_operating_cash_flows], ['Present value of terminal value', result.pv_terminal_value], ['Net debt', result.net_debt]].map(([label, value]) =>
      <div key={label}><dt>{label}</dt><dd>{money(value, currency, true)}</dd></div>)}
    <div><dt>Projected annual cash-flow growth</dt><dd>{pct(data.forecastGrowth)}</dd></div>
  </dl></section>;
}

function exportModel(data) {
  const rows = [
    ['Ticker', data.ticker], ['Data', data.sample ? 'Illustrative' : data.source],
    ['Model currency', data.currency], ['Quote currency', data.quoteCurrency], ['Reference price per share', data.quote],
    ['Projection years', data.forecast.length], ['Forecast cash-flow growth (%)', data.forecastGrowth * 100],
    ['WACC (%)', data.result.wacc * 100], ['Terminal growth (%)', data.result.terminal_growth_rate * 100],
    ['Shares outstanding', data.shares], ['Fair value per share', data.result.value_per_share],
    ['Enterprise value', data.result.enterprise_value], ['Equity value', data.result.equity_value],
    ['PV of projected cash flows', data.result.pv_operating_cash_flows],
    ['PV of terminal value', data.result.pv_terminal_value], ['Net debt', data.result.net_debt],
    ...data.forecast.map((value, index) => ['Year ' + (index + 1) + ' FCFF', value]),
  ];
  const csv = [['Metric', 'Value'], ...rows].map((row) => row.map((cell) => '"' + String(cell ?? '').replaceAll('"', '""') + '"').join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = data.ticker + '-valuation.csv';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const views = [['scenarios', 'Scenarios', Grid2X2], ['cash', 'Cash flow', Activity], ['breakdown', 'Breakdown', ChartNoAxesCombined]];

function App() {
  const [model, setModel] = useState(() => {
    const query = new URLSearchParams(window.location.search);
    const ticker = query.get('ticker');
    return ticker ? { ...defaults, ticker, source: query.get('source') === 'edgar' ? 'edgar' : 'yahoo' } : defaults;
  });
  const [data, setData] = useState(null);
  const [selected, setSelected] = useState([2, 2]);
  const [view, setView] = useState('scenarios');
  const [controls, setControls] = useState(true);
  const [focused, setFocused] = useState(false);
  const [lookup, setLookup] = useState({ ticker: '', source: defaults.source, historyYears: defaults.historyYears });
  const [brightness, setBrightness] = useState(72);
  const reducedMotion = useReducedMotion();
  const [playOverride, setPlayOverride] = useState(null);
  const playback = playOverride ?? !reducedMotion;
  const [toast, setToast] = useState(null);
  const [baseline, setBaseline] = useState(null);
  const [activePreset, setActivePreset] = useState('Base');
  const px = useMotionValue(0);
  const py = useMotionValue(0);
  const x = useSpring(px, { stiffness: 85, damping: 22 });
  const y = useSpring(py, { stiffness: 85, damping: 22 });
  const rotateX = useTransform(y, [-1, 1], [2, -2]);
  const rotateY = useTransform(x, [-1, 1], [-2.6, 2.6]);
  const backdropX = useTransform(x, [-1, 1], [-14, 14]);
  const backdropY = useTransform(y, [-1, 1], [-9, 9]);
  const showControls = controls && !focused;
  const notify = (message) => setToast({ message });

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 2400);
    return () => clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    if (!focused) return;
    const exitFocus = (event) => {
      if (event.key === 'Escape') setFocused(false);
    };
    window.addEventListener('keydown', exitFocus);
    return () => window.removeEventListener('keydown', exitFocus);
  }, [focused]);

  function trackPointer(event) {
    if (reducedMotion || event.pointerType !== 'mouse' || window.innerWidth <= 900) return;
    px.set(event.clientX / window.innerWidth * 2 - 1);
    py.set(event.clientY / window.innerHeight * 2 - 1);
  }

  function applyPreset(preset) {
    const baselineRate = (baseline?.ticker === data?.ticker ? baseline?.wacc : data?.result.wacc) * 100;
    const wacc = preset.waccOffset === 0 || !Number.isFinite(baselineRate) ? null
      : Math.round(Math.min(30, Math.max(preset.growth + .2, baselineRate + preset.waccOffset)) * 10) / 10;
    setModel((old) => ({ ...old, growth: preset.growth, wacc }));
    setSelected([2, 2]);
    setView('scenarios');
    setActivePreset(preset.label);
    notify(preset.label + ' scenario applied');
  }
  const [pending, setPending] = useState(true);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setPending(true);
    setError('');
    const timer = setTimeout(async () => {
      try {
        const response = await fetch('/api/valuation', { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(model), signal: controller.signal });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'Unable to calculate valuation.');
        if (!controller.signal.aborted) {
          setData(result);
          if (model.wacc == null) setBaseline({ ticker: result.ticker, wacc: result.result.wacc });
          setSelected(([r, c]) => result.grid[r][c] == null ? [2, 2] : [r, c]);
        }
      } catch (failure) {
        if (!controller.signal.aborted) setError(failure.message);
      } finally {
        if (!controller.signal.aborted) setPending(false);
      }
    }, 240);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [model, retry]);

  const update = (key, value) => {
    setModel((old) => ({ ...old, [key]: value }));
    if (key === 'wacc' || key === 'growth') setActivePreset(null);
  };
  const fair = data?.result.value_per_share;
  const difference = data?.currency && data.currency === data.quoteCurrency && data.quote > 0 && validValue(fair)
    ? fair / data.quote - 1 : null;

  return <MotionConfig reducedMotion="user">
    <div className="spatial-app" onPointerMove={trackPointer} onPointerLeave={() => { px.set(0); py.set(0); }}>
      <SpatialBackdrop brightness={brightness} play={playback} x={backdropX} y={backdropY} />
      <header className="topbar"><a className="brand" href="/"><span><ChartNoAxesCombined size={20} /></span>Valuation Studio</a>
        <div className="actions"><button className="button" disabled={!data || pending || !!error} onClick={() => { exportModel(data); notify('Model exported'); }}><Download size={17} /> <span>Export CSV</span></button>
          <button className="button" aria-expanded={showControls} aria-controls="model-controls" onClick={() => {
            if (focused) { setFocused(false); setControls(true); } else { setControls(!controls); }
          }}>
            {showControls ? <PanelRightClose size={17} /> : <PanelRightOpen size={17} />} <span>Inputs</span></button></div>
      </header>
      <main className="shell">
        <nav className="tabs" aria-label="Analysis views">{views.map(([id, label, Icon]) =>
          <button type="button" key={id} aria-pressed={view === id} onClick={() => setView(id)}>
            {view === id && <motion.span className="tab-active" layoutId="active-view" transition={{ type: 'spring', stiffness: 360, damping: 30 }} />}
            <Icon size={17} /><span>{label}</span>
          </button>)}</nav>
        <div className="page-heading"><div><h1>Scenario Studio</h1><p>Discounted cash flow valuation</p></div>
          <span className="status" role="status">{pending ? 'Updating model' : error && data ? 'Previous result shown' : data?.sample ? 'Illustrative data' : data ? 'Market data' : 'Model unavailable'}</span>
        </div>
        {error && <div className="error" role="alert">{error} <button className="button" onClick={() => setRetry((number) => number + 1)}>Retry</button></div>}
        <motion.div className="spatial-stage" style={reducedMotion ? undefined : { rotateX, rotateY, transformPerspective: 1700 }}
          initial={reducedMotion ? false : { opacity: 0, z: -110, y: 18 }}
          animate={{ opacity: 1, z: 0, y: 0 }} transition={{ duration: .65, ease: [.16, 1, .3, 1] }}>
          <div className={'workspace' + (showControls ? ' has-controls' : '') + (focused ? ' focused' : '')}>
            <nav className="panel-rail" aria-label="Analysis shortcuts">{views.map(([id, label, Icon]) =>
              <button key={id} type="button" aria-label={label} aria-pressed={view === id} data-tooltip={label} onClick={() => setView(id)}><Icon size={19} /></button>
            )}</nav>
            <div className="content">
              <section className="hero" aria-label="Valuation summary" aria-busy={pending}>
                <button type="button" className="hero-focus" aria-label={focused ? 'Exit focus view' : 'Enter focus view'} aria-pressed={focused} onClick={() => setFocused(!focused)}>
                  {focused ? <Minimize2 size={17} /> : <Maximize2 size={17} />}
                </button>
                <div className="hero-main"><span>{data?.ticker ?? model.ticker} <span className="separator">/</span> Fair value per share</span>
                  <AnimatePresence mode="popLayout" initial={false}>
                    <motion.strong key={fair ?? 'empty'} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -7 }} transition={{ duration: .2 }}>{money(fair, data?.currency)}</motion.strong>
                  </AnimatePresence>
                </div>
                <div><span>{data?.sample ? 'Sample price' : 'Reference price'}</span><strong>{money(data?.quote, data?.quoteCurrency)}</strong></div>
                <div><span>Implied difference</span><strong className={difference > 0 ? 'positive' : difference < 0 ? 'negative' : ''}>{difference > 0 ? '+' : ''}{pct(difference)}</strong></div>
              </section>
              <ScenarioPresets apply={applyPreset} active={activePreset} disabled={!data || pending} />
              <AnimatePresence mode="wait" initial={false}>
                <motion.div key={view} initial={{ opacity: 0, y: 9, clipPath: reducedMotion ? undefined : 'inset(0 0 12% 0)' }}
                  animate={{ opacity: 1, y: 0, clipPath: 'inset(0 0 0% 0)' }} exit={{ opacity: 0, y: -5 }} transition={{ duration: .2 }}>
                  {!data ? <div className="panel empty">{pending ? 'Calculating valuation…' : 'Load the sample model or look up a company.'}</div>
                    : view === 'cash' ? <CashFlows data={data} /> : view === 'breakdown' ? <Breakdown data={data} />
                      : <Sensitivity data={data} selected={selected} onSelect={setSelected} />}
                </motion.div>
              </AnimatePresence>
            </div>
            <AnimatePresence initial={false}>
              {showControls && <motion.aside id="model-controls" className="sidebar" initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 16 }}>
                <div className="sidebar-label"><SlidersHorizontal size={16} /> Model inputs</div>
                <Assumptions {...{ model, update, data, lookup, setLookup, pending, notify }} search={() => {
                  setModel((old) => ({ ...old, ...lookup, ticker: lookup.ticker.trim(), wacc: null }));
                  setSelected([2, 2]); setActivePreset(model.growth === defaults.growth ? 'Base' : null);
                }} loadSample={() => { setModel({ ...defaults }); setSelected([2, 2]); setActivePreset('Base'); notify('Illustrative model loaded'); }} />
                <AmbientControls {...{ brightness, setBrightness }} play={playback} togglePlayback={() => setPlayOverride(!playback)} />
              </motion.aside>}
            </AnimatePresence>
          </div>
        </motion.div>
      </main>
      <div className="toast-anchor" aria-live="polite" aria-atomic="true"><AnimatePresence>
        {toast && <motion.div className="toast" key={toast.message} initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 10 }}>
          <Check size={17} /> {toast.message}
        </motion.div>}
      </AnimatePresence></div>
    </div>
  </MotionConfig>;
}

export { App as ClassicApp, Breakdown, CashFlows, Sensitivity, exportModel, money, pct };
