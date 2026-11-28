import React, { useId, useRef } from 'react';
import { Power } from 'lucide-react';
import './wacc-dial.css';

const MIN = 1;
const MAX = 30;
const STEP = 0.1;
const START = -135;
const SWEEP = 270;
const CENTER = 130;
const RADIUS = 101;
const TICK_COUNT = 31;

const limit = (value) => Math.min(MAX, Math.max(MIN, value));
const round = (value) => Math.round(limit(value) / STEP) / 10;

function point(angle, radius) {
  const radians = angle * Math.PI / 180;
  return [CENTER + radius * Math.sin(radians), CENTER - radius * Math.cos(radians)];
}

const arc = `M ${point(START, RADIUS).join(' ')} A ${RADIUS} ${RADIUS} 0 1 1 ${point(START + SWEEP, RADIUS).join(' ')}`;

function pointerValue(event, initial) {
  const box = event.currentTarget.getBoundingClientRect();
  const x = (event.clientX - box.left) / box.width - .5;
  const y = (event.clientY - box.top) / box.height - .5;
  if (Math.hypot(x, y) < .15) return null;
  const angle = Math.atan2(x, -y) * 180 / Math.PI;
  if (!initial && (angle < START || angle > START + SWEEP)) return null;
  return round(MIN + (angle - START) / SWEEP * (MAX - MIN));
}

export default function WaccDial({ value, effective, onChange, onCommit }) {
  const gradient = useId();
  const drag = useRef(null);
  const overridden = Number.isFinite(value);
  const shown = overridden ? value : Number.isFinite(effective) ? effective : 9.4;
  const progress = (limit(shown) - MIN) / (MAX - MIN);
  const progressOffset = 100 * (1 - progress);
  const knob = point(START + SWEEP * progress, RADIUS);

  function start(event) {
    if (drag.current || event.button !== 0) return;
    const next = pointerValue(event, true);
    if (next === null) return;
    event.currentTarget.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { pointer: event.pointerId, last: next };
    onChange(next);
  }

  function move(event) {
    if (drag.current?.pointer !== event.pointerId) return;
    const next = pointerValue(event, false);
    if (next === null || next === drag.current.last) return;
    drag.current.last = next;
    onChange(next);
  }

  function finish(event) {
    if (drag.current?.pointer !== event.pointerId) return;
    const next = pointerValue(event, false) ?? drag.current.last;
    if (next !== drag.current.last) onChange(next);
    drag.current = null;
    onCommit?.(next);
  }

  function cancel(event) {
    if (drag.current?.pointer === event.pointerId) drag.current = null;
  }

  function keyDown(event) {
    const changes = { ArrowUp: STEP, ArrowRight: STEP, ArrowDown: -STEP, ArrowLeft: -STEP, PageUp: 1, PageDown: -1 };
    let next;
    if (event.key === 'Home') next = MIN;
    else if (event.key === 'End') next = MAX;
    else if (Object.hasOwn(changes, event.key)) next = round(shown + changes[event.key]);
    else return;
    event.preventDefault();
    onChange(next);
    if (!event.repeat) onCommit?.(next);
  }

  function toggleOverride() {
    const next = overridden ? null : round(shown);
    onChange(next);
    onCommit?.(next);
  }

  const label = shown.toFixed(1) + '%';

  return <div className="wacc-dial">
    <div className="wacc-dial-face">
      <div
        className="wacc-dial-slider"
        role="slider"
        tabIndex={0}
        aria-label="WACC dial"
        aria-valuemin={MIN}
        aria-valuemax={MAX}
        aria-valuenow={limit(shown)}
        aria-valuetext={label + (overridden ? ' override' : ' modeled rate')}
        onKeyDown={keyDown}
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={finish}
        onPointerCancel={cancel}
        onLostPointerCapture={cancel}
      >
        <svg viewBox="0 0 260 260" aria-hidden="true" focusable="false">
          <defs>
            <linearGradient id={gradient} x1="0%" x2="100%" y1="85%" y2="10%">
              <stop offset="0%" stopColor="#fae7b4" />
              <stop offset="53%" stopColor="#e6bd79" />
              <stop offset="100%" stopColor="#bd8f52" />
            </linearGradient>
          </defs>
          <path className="wacc-dial-track" d={arc} />
          <path className="wacc-dial-progress wacc-dial-glow" d={arc} pathLength="100" stroke={`url(#${gradient})`} strokeDashoffset={progressOffset} />
          <path className="wacc-dial-progress" d={arc} pathLength="100" stroke={`url(#${gradient})`} strokeDashoffset={progressOffset} />
          {Array.from({ length: TICK_COUNT }, (_, index) => {
            const fraction = index / (TICK_COUNT - 1);
            const angle = START + SWEEP * fraction;
            const [x1, y1] = point(angle, index % 5 === 0 ? 73 : 78);
            const [x2, y2] = point(angle, 85);
            return <line key={index} className={fraction <= progress ? 'wacc-dial-tick is-lit' : 'wacc-dial-tick'} {...{ x1, y1, x2, y2 }} />;
          })}
          <circle className="wacc-dial-knob" cx={knob[0]} cy={knob[1]} r="7" />
        </svg>
      </div>
      <button
        type="button"
        className={`wacc-dial-power${overridden ? ' is-on' : ''}`}
        aria-label="Manual WACC override"
        aria-pressed={overridden}
        title={overridden ? 'Use modeled WACC' : 'Override modeled WACC'}
        onClick={toggleOverride}
      ><Power size={20} aria-hidden="true" /></button>
      <div className="wacc-dial-reading" aria-hidden="true">
        <strong>{label}</strong><span>{overridden ? 'Manual WACC' : 'Modeled WACC'}</span>
      </div>
    </div>
  </div>;
}
