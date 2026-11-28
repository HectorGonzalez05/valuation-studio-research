import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, MotionConfig, useReducedMotion } from 'motion/react';
import {
  Activity, ArrowDownRight, ArrowRight, ArrowUpRight, BookOpenText,
  ChartNoAxesCombined, ChevronRight, CircleHelp, Compass, Download, FileText,
  Grid2X2, Landmark, Layers, Search, Send, Sparkles, TrendingUp, X,
} from 'lucide-react';
import SpatialBackdrop from './SpatialBackdrop';
import ForecastPanel, { forecastDefaults, simulationSettings } from './ForecastPanel';
import { Breakdown, CashFlows, Sensitivity, exportModel, money } from './main';
import './research.css';

const tabs = [
  ['research', 'Research', Compass], ['forecast', 'Forecast', Activity],
  ['scenarios', 'Scenarios', Grid2X2], ['evidence', 'Evidence', Layers],
];
const prompts = ['Explain terminal value', 'Show FRED’s impact', 'Compare scenarios'];
const promptsInitial = [
  { question: 'Why is the estimate sensitive to WACC?',
    answer: 'The discount rate affects the present value of every future cash flow. It also changes the terminal-value multiple.',
    mode: 'intro', citations: [] },
];
const sourceInfo = [
  ['financials', 'Company financials', 'Cash-flow history', Activity],
  ['sec', 'SEC filings', '10-K excerpts', FileText],
  ['fred', 'FRED', 'Macro observations', Landmark],
];

async function post(url, payload, signal) {
  const response = await fetch(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload), signal,
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) throw new Error(result?.error || 'The request couldn’t finish. Try again.');
  return result;
}

function valueLabel(amount, currency, compact) {
  return (amount > 0 ? '+' : '') + money(amount, currency, compact);
}

function Drivers({ run, openDriver }) {
  const { model, forecast } = run;
  const hasShares = model.result.value_per_share != null;
  const base = model.result.value_per_share;
  const sensitivity = (row, col) => {
    const number = model.grid?.[row]?.[col];
    return hasShares && Number.isFinite(number) ? number - base : null;
  };
  const macro = forecast.macro;
  const rows = [
    { title: 'Cash-flow growth', summary: 'Higher annual growth compounds the cash-flow forecast.',
      detail: 'Cash-flow growth rises by one percentage point in each forecast year. This comparison holds the discount rate and terminal growth at their base values.',
      value: model.operatingGrowthImpact, compact: !hasShares, icon: TrendingUp },
    { title: 'Discount rate', summary: 'Higher financing costs reduce the present value of future cash flows.',
      detail: 'This comparison uses the next higher WACC scenario at the same long-run growth assumption.',
      value: sensitivity(3, 2), compact: false, icon: ArrowDownRight },
    { title: 'Macro sensitivity', summary: 'Rate and inflation inputs flow through editable company exposure assumptions.',
      detail: 'This comparison uses identical simulated paths with and without the macro exposure. The difference is a model response under the selected assumptions.',
      value: macro?.available && macro.enabled ? macro.combinedDelta : null, compact: forecast.valuation?.unit === 'equityTotal', icon: Landmark },
  ];
  const maximum = Math.max(1, ...rows.map(({ value }) => Math.abs(value ?? 0)));
  return <section className="rs-card">
    <h2>What drives the estimate</h2>
    <p>Compare what changes when one model assumption moves.</p>
    <div className="rs-drivers">
      {rows.map(({ icon: Icon, ...row }) => <button className="rs-driver" key={row.title} type="button"
        onClick={() => openDriver(row)}>
        <span className="rs-driver-icon"><Icon size={17} /></span>
        <span className="rs-driver-copy"><b>{row.title}</b><small>{row.summary}</small></span>
        <span className="rs-driver-value" data-negative={row.value < 0}>
          {row.value == null ? '—' : valueLabel(row.value, model.currency, row.compact)}
        </span>
        <i style={{ width: (Math.abs(row.value ?? 0) / maximum * 100) + '%' }} />
      </button>)}
    </div>
  </section>;
}

function evidenceForGroup(evidence, group) {
  const prefix = { financials: 'financial-', sec: 'sec-', fred: 'fred-' }[group];
  return evidence.filter((item) => item.id.startsWith(prefix) || (group === 'sec' && item.id === 'sample-filing'));
}

function EvidenceBubbles({ run, onSelect }) {
  const { context, model } = run;
  return <section className="rs-card">
    <h2>Evidence bubbles</h2>
    <p>Open a bubble to see the source and how it informs the analysis.</p>
    <div className="rs-bubbles">
      {sourceInfo.map(([group, title, label, Icon]) => {
        const evidence = evidenceForGroup(context.evidence, group);
        const source = group === 'financials' ? (model.sample ? 'Sample financials' : model.source === 'edgar' ? 'SEC financials' : 'Yahoo Finance') : title;
        return <button type="button" key={group} className="rs-bubble" onClick={() => onSelect({ group })}>
          <span className="rs-bubble-top"><Icon size={17} /> {source}</span>
          <strong>{label}</strong><small>{evidence.length ? evidence[0].title : context.statuses[group]?.state === 'not_configured' ? 'Setup required' : 'Source status'}</small>
          <span className="rs-bubble-link">Inspect evidence <ChevronRight size={14} /></span>
        </button>;
      })}
    </div>
  </section>;
}

function Assistant({ messages, prompt, setPrompt, ask, busy, error, onSelect }) {
  const thread = useRef(null);
  useEffect(() => {
    if (thread.current && messages.length > 1) thread.current.scrollTop = thread.current.scrollHeight;
  }, [messages, busy]);
  return <section className="rs-card rs-assistant">
    <h2><span className="rs-spark"><Sparkles size={16} /></span> Research assistant</h2>
    <p>Ask about the current model and its evidence.</p>
    <div className="rs-thread" ref={thread} aria-live="polite" aria-relevant="additions">
      {messages.map((entry, index) => <article className="rs-message" key={index}>
        <h3>{entry.question}</h3>
        <p>{entry.answer}</p>
        {entry.mode !== 'intro' && <small>{entry.mode === 'ai' ? 'AI answer' : 'Guided answer'}</small>}
        {entry.citations?.length > 0 && <div className="rs-citations">
          {entry.citations.map((id, citation) => <button type="button" className="rs-chip" key={id}
            onClick={() => onSelect({ id })}>Source {citation + 1}</button>)}
        </div>}
      </article>)}
      {busy && <p className="rs-message">Checking this run…</p>}
    </div>
    <div className="rs-prompts">
      {prompts.map((question) => <button type="button" className="rs-chip" key={question} disabled={busy}
        onClick={() => ask(question)}>{question}</button>)}
    </div>
    <form className="rs-composer" onSubmit={(event) => { event.preventDefault(); ask(prompt); }}>
      <input aria-label="Ask about this valuation" placeholder="Ask about this valuation" maxLength={500}
        value={prompt} onChange={(event) => setPrompt(event.target.value)} />
      <button type="submit" title="Send question" aria-label="Send question" className="rs-primary"
        disabled={busy || !prompt.trim()}><Send size={17} /></button>
    </form>
    {error && <p className="rs-error" role="alert">{error}</p>}
  </section>;
}

function QuickExplore({ visit, onSelect }) {
  return <section className="rs-card">
    <h2>Quick exploration</h2>
    <p>Start with a question, then inspect the inputs.</p>
    <div className="rs-quick">
      <button className="rs-chip" type="button" onClick={() => visit('forecast')}><Activity size={15} /> Explore the forecast <ArrowRight size={14} /></button>
      <button className="rs-chip" type="button" onClick={() => visit('scenarios')}><Grid2X2 size={15} /> Compare assumptions <ArrowRight size={14} /></button>
      <button className="rs-chip" type="button" onClick={() => onSelect({ group: 'sec' })}><BookOpenText size={15} /> Read filing evidence <ArrowRight size={14} /></button>
    </div>
  </section>;
}

function EvidenceItem({ item }) {
  const url = typeof item.url === 'string' && item.url.startsWith('https://') ? item.url : null;
  return <article className="rs-evidence-item">
    <div className="rs-item-meta"><span className="rs-pill">{item.kind}</span><span>{item.source}{item.date ? ' · ' + item.date : ''}</span></div>
    <h3>{item.title}</h3>
    <p>{item.detail}</p>
    {item.excerpt && <blockquote>{item.excerpt}</blockquote>}
    {item.interpretation && <p>{item.interpretation}</p>}
    {url && <a href={url} target="_blank" rel="noreferrer">Open source <ArrowUpRight size={14} /></a>}
  </article>;
}

function Inspector({ run, selected, close }) {
  const dialog = useRef(null);
  useEffect(() => {
    const element = dialog.current;
    if (selected && element && !element.open) element.showModal();
    if (!selected && element?.open) element.close();
  }, [selected]);
  if (!selected) return null;
  const { context, model } = run;
  const group = sourceInfo.find(([key]) => key === selected.group);
  const items = selected.id ? context.evidence.filter((item) => item.id === selected.id)
    : group ? evidenceForGroup(context.evidence, group[0]) : [];
  const note = group ? context.statuses[group[0]]?.message : null;
  const title = selected.driver?.title ?? group?.[2] ?? items[0]?.title ?? 'Source evidence';
  return <dialog ref={dialog} className="rs-dialog" onClose={close} onClick={(event) => {
    if (event.target === event.currentTarget) close();
  }} aria-labelledby="inspector-title">
    <div className="rs-inspector">
      <header><h2 id="inspector-title">{title}</h2>
        <button className="rs-chip" aria-label="Close details" type="button" onClick={close}><X size={18} /></button></header>
      {selected.driver ? <>
        <p>{selected.driver.detail}</p>
        <p className="rs-driver-amount">{selected.driver.value == null ? 'Comparison unavailable' :
          valueLabel(selected.driver.value, model.currency, selected.driver.compact)}</p>
        <p>Change in modeled value</p>
      </> : <>
        {note && <p>{note}</p>}
        {items.map((item) => <EvidenceItem key={item.id} item={item} />)}
        {!items.length && !note && <p>There is no excerpt for this source in the current run.</p>}
      </>}
    </div>
  </dialog>;
}

function EvidencePanel({ run, pastedText, setPastedText, onSubmit, pending, error, onSelect }) {
  const { context } = run;
  return <div className="rs-layout">
    <section className="rs-card">
      <h2>Source library</h2>
      <p>Reported observations, extracted passages and model interpretations.</p>
      <div className="rs-evidence-grid">{context.evidence.map((item) =>
        <button type="button" className="rs-evidence-button" key={item.id} onClick={() => onSelect({ id: item.id })}>
          <small>{item.kind} · {item.source}</small><b>{item.title}</b><ChevronRight size={16} />
        </button>)}</div>
    </section>
    <aside className="rs-column">
      <section className="rs-card">
        <h2>Source status</h2>
        <ul className="rs-status-list">{sourceInfo.map(([key, title]) => <li key={key}>
          <strong>{title}</strong><span>{context.statuses[key]?.message || 'Source status unavailable.'}</span>
        </li>)}</ul>
      </section>
      <form className="rs-card rs-paste" onSubmit={(event) => { event.preventDefault(); onSubmit(pastedText); }}>
        <h2>Structure public research text</h2>
        <p>Paste a public filing excerpt or a company release to extract evidence by topic.</p>
        <label className="rs-field">Public source text<textarea value={pastedText} onChange={(event) => setPastedText(event.target.value)}
          rows="5" maxLength={12000} /></label>
        <button className="rs-primary" disabled={!pastedText.trim() || pending}>Extract evidence</button>
        {error && <p className="rs-error" role="alert">{error}</p>}
        {context.statuses.pasted?.state !== 'not_requested' && <p>{context.statuses.pasted?.message}</p>}
      </form>
    </aside>
  </div>;
}

function ScenarioPanel({ model }) {
  const [selected, setSelected] = useState([2, 2]);
  return <div className="rs-layout">
    <div className="rs-column">
      {model.result.value_per_share != null ? <Sensitivity data={model} selected={selected} onSelect={setSelected} /> :
        <section className="rs-card"><h2>Valuation sensitivity</h2><p>Shares outstanding are unavailable. Review the aggregate valuation below.</p></section>}
      <CashFlows data={model} />
    </div>
    <div className="rs-column">
      <section className="rs-card">
        <h2>DCF controls</h2>
        <p>Adjust discount rates and terminal growth with the original studio controls.</p>
        <div className="rs-quick">
          <a className="rs-chip" href={'/classic?' + new URLSearchParams({ ticker: model.ticker, source: model.source })}
            target="_blank" rel="noreferrer">Open DCF controls <ArrowUpRight size={14} /></a>
          <button className="rs-chip" type="button" onClick={() => exportModel(model)}><Download size={15} /> Export DCF CSV</button>
        </div>
      </section>
      <Breakdown data={model} />
    </div>
  </div>;
}

function Summary({ model, forecast }) {
  const { result, currency } = model;
  const perShare = result.value_per_share != null;
  const range = forecast.valuation;
  const rangePerShare = range?.unit === 'perShare';
  return <div className="rs-summary">
    <div><span>Company</span><div><strong>{model.ticker}</strong><small>{model.sample ? 'Illustrative cash flows' : model.source === 'edgar' ? 'SEC financials' : 'Yahoo Finance'}</small></div></div>
    <div><span>Base fair value</span><div><strong>{money(perShare ? result.value_per_share : result.equity_value, currency, !perShare)}</strong>
      <small>{perShare ? 'per share' : 'total equity'}</small></div></div>
    <div><span>Forecast range</span><div><strong>{range ? money(range.p10, currency, true) + '–' + money(range.p90, currency, true) : '—'}</strong>
      <small>{range ? 'P10–P90 ' + (rangePerShare ? 'per share' : 'equity') : 'Unavailable'}</small></div></div>
  </div>;
}

export default function ResearchApp() {
  const [tab, visit] = useState('research');
  const [ticker, setTicker] = useState('');
  const [source, setSource] = useState('yahoo');
  const [run, setRun] = useState(null);
  const [pending, setPending] = useState(true);
  const [error, setError] = useState('');
  const [settings, setSettings] = useState(forecastDefaults);
  const [simulating, setSimulating] = useState(false);
  const [simError, setSimError] = useState('');
  const [selected, setSelected] = useState(null);
  const [prompt, setPrompt] = useState('');
  const [messages, setMessages] = useState(promptsInitial);
  const [asking, setAsking] = useState(false);
  const [askError, setAskError] = useState('');
  const [pastedText, setPastedText] = useState('');
  const [extracting, setExtracting] = useState(false);
  const [extractError, setExtractError] = useState('');
  const request = useRef(null);
  const reduced = useReducedMotion();

  async function runResearch(symbol, financials, notes = '') {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    setError('');
    try {
      const data = await post('/api/research', { ticker: symbol, source: financials, pastedText: notes }, controller.signal);
      if (controller.signal.aborted) return;
      setRun(data);
      setSettings(simulationSettings(data.forecast));
      setMessages(promptsInitial);
      setPrompt('');
      setAskError('');
      setSimError('');
      setExtractError('');
      setPastedText(notes);
      setSelected(null);
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure.message);
    } finally {
      if (!controller.signal.aborted) setPending(false);
    }
  }

  useEffect(() => {
    runResearch('DEMO', 'yahoo');
    return () => request.current?.abort();
  }, []);

  const locked = pending || asking || simulating || extracting;

  async function simulate() {
    if (locked) return;
    setSimulating(true);
    setSimError('');
    try {
      const { forecast } = await post('/api/research/' + run.runId + '/forecast', settings);
      setRun((current) => ({ ...current, forecast }));
      setMessages(promptsInitial);
    } catch (failure) { setSimError(failure.message); }
    finally { setSimulating(false); }
  }

  async function ask(question) {
    question = question.trim();
    if (!question || locked) return;
    setAsking(true);
    setAskError('');
    try {
      const answer = await post('/api/research/' + run.runId + '/assistant', { question });
      setMessages((current) => [...current, { question, ...answer }].slice(-12));
      setPrompt('');
    } catch (failure) { setAskError(failure.message); }
    finally { setAsking(false); }
  }

  async function extract(notes) {
    if (locked) return;
    setExtracting(true);
    setExtractError('');
    try {
      const { context } = await post('/api/research/' + run.runId + '/evidence', { pastedText: notes });
      setRun((current) => ({ ...current, context }));
    } catch (failure) { setExtractError(failure.message); }
    finally { setExtracting(false); }
  }

  function loadSample() {
    setTicker('');
    setPastedText('');
    runResearch('DEMO', 'yahoo');
  }
  const blocked = !run || locked;
  const onSelect = (item) => setSelected(item);

  return <MotionConfig reducedMotion="user">
    <SpatialBackdrop brightness={64} play={!reduced} />
    <div className="rs-app">
      <header className="rs-top rs-card">
        <a className="rs-brand" href="/"><span><ChartNoAxesCombined size={21} /></span> Valuation Studio</a>
        <form className="rs-search" onSubmit={(event) => {
          event.preventDefault();
          if (!locked && ticker.trim()) runResearch(ticker.trim(), source);
        }}>
          <button type="button" className="rs-chip rs-sample" onClick={loadSample} disabled={locked}>Load sample</button>
          <div className="rs-search-input"><Search size={16} aria-hidden="true" /><input aria-label="Company ticker" placeholder="Company ticker" maxLength={15}
            required value={ticker} onChange={(event) => setTicker(event.target.value.toUpperCase())} /></div>
          <select aria-label="Data source" value={source} onChange={(event) => setSource(event.target.value)}>
            <option value="yahoo">Yahoo Finance</option><option value="edgar">SEC EDGAR</option>
          </select>
          <button className="rs-primary" type="submit" disabled={locked || !ticker.trim()}>Run research <ArrowRight size={16} /></button>
        </form>
      </header>
      <main className="rs-main" aria-busy={pending}>
        <div className="rs-heading">
          <div><h1>Research workspace</h1><p>Explore the evidence behind a discounted cash flow estimate.</p></div>
          {run && <span className="rs-pill rs-data-state">{run.model.sample ? 'Illustrative sample' : 'Company research'}</span>}
        </div>
        <nav className="rs-tabs" aria-label="Research views">
          {tabs.map(([key, label, Icon]) =>
            <button key={key} type="button" onClick={() => visit(key)} aria-pressed={tab === key}><Icon size={16} /> {label}</button>)}
        </nav>
        {pending && <div className="rs-notice" role="status">{run ? 'Gathering company data and source evidence…' : 'Loading the sample research model…'}</div>}
        {error && <div className="rs-notice rs-error" role="alert">{error}{run && ' The previous run is still shown.'}
          {!run && <button type="button" className="rs-chip" onClick={loadSample}>Retry sample</button>}</div>}
        {run && <>
          <Summary model={run.model} forecast={run.forecast} />
          <AnimatePresence mode="wait" initial={false}>
            <motion.div key={tab} initial={{ opacity: 0, y: 5 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
              transition={{ duration: reduced ? 0 : .16 }}>
              {tab === 'research' && <div className="rs-layout">
                <div className="rs-column">
                  <Drivers run={run} openDriver={(driver) => onSelect({ driver })} />
                  <EvidenceBubbles run={run} onSelect={onSelect} />
                </div>
                <aside className="rs-column">
                  <Assistant {...{ messages, prompt, setPrompt, ask, onSelect }} busy={blocked} error={askError} />
                  <QuickExplore visit={visit} onSelect={onSelect} />
                </aside>
              </div>}
              {tab === 'forecast' && <ForecastPanel {...{ run, settings, setSettings }} onRun={simulate} pending={locked} error={simError} />}
              {tab === 'scenarios' && <ScenarioPanel key={run.runId} model={run.model} />}
              {tab === 'evidence' && <EvidencePanel {...{ run, pastedText, setPastedText, onSelect }} pending={locked}
                onSubmit={extract} error={extractError} />}
            </motion.div>
          </AnimatePresence>
          <Inspector run={run} selected={selected} close={() => setSelected(null)} />
        </>}
        <footer className="rs-footer"><CircleHelp size={15} /> Model outputs depend on inputs and assumptions. Use the source links and scenarios to check your own interpretation.</footer>
      </main>
    </div>
  </MotionConfig>;
}
