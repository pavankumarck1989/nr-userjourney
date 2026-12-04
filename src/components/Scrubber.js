import React from 'react';
import { formatDuration, formatOffset } from '../lib/format';

const SPEEDS = [1, 2, 4, 8, 16];

/** Play controls + a timeline with idle gaps and error markers. */
export default function Scrubber({
  journey,
  pos,
  playing,
  speed,
  onSeek,
  onToggle,
  onSpeed,
  onStep,
}) {
  const total = journey.totalVirtual || 1;
  const pct = (v) => `${(v / total) * 100}%`;

  const marks = [];
  journey.visits.forEach((v) => {
    v.errors.forEach((e) => marks.push({ at: journey.toVirtual(e.timestamp), kind: 'err' }));
    v.actions.forEach((a) => {
      const at = journey.toVirtual(a.timestamp);
      if (a.rageClick) marks.push({ at, kind: 'rage' });
      if (a.deadClick) marks.push({ at, kind: 'dead' });
      if (a.errorClick) marks.push({ at, kind: 'errclick' });
    });
  });

  return (
    <div className="sd-player">
      <div className="sd-track">
        <div className="sd-track__bar">
          {journey.visits.map((v) => (
            <div
              key={v.index}
              className={`sd-seg ${v.idle ? 'sd-seg--idle' : ''} ${
                v.masked ? 'sd-seg--masked' : ''
              } ${v.errors.length ? 'sd-seg--error' : ''}`}
              style={{ left: pct(v.vStart), width: pct(v.vDur) }}
              title={v.idle ? `Idle ${formatDuration(v.realDur)}` : undefined}
            />
          ))}
          {marks.map((m, i) => (
            <span key={i} className={`sd-mark sd-mark--${m.kind}`} style={{ left: pct(m.at) }} />
          ))}
          <div className="sd-track__fill" style={{ width: pct(pos) }} />
        </div>
        <input
          className="sd-range"
          type="range"
          min={0}
          max={total}
          step={50}
          value={Math.min(pos, total)}
          onChange={(e) => onSeek(Number(e.target.value))}
          aria-label="Journey position"
        />
      </div>

      <div className="sd-controls">
        <button type="button" className="sd-btn sd-btn--primary" onClick={onToggle}>
          {playing ? '❚❚ Pause' : '▶ Play'}
        </button>
        <button type="button" className="sd-btn" onClick={() => onStep(-1)}>
          ⏮ Prev
        </button>
        <button type="button" className="sd-btn" onClick={() => onStep(1)}>
          Next ⏭
        </button>
        <span className="sd-speed">
          {SPEEDS.map((s) => (
            <button
              key={s}
              type="button"
              className={`sd-btn sd-btn--small ${speed === s ? 'sd-btn--on' : ''}`}
              onClick={() => onSpeed(s)}
            >
              {s}x
            </button>
          ))}
        </span>
        <span className="sd-legend">
          <i className="sd-key sd-key--err" /> real error
          <i className="sd-key sd-key--rage" /> rage click
          <i className="sd-key sd-key--dead" /> dead click
          <i className="sd-key sd-key--errclick" /> error click
          <i className="sd-key sd-key--masked" /> masked errors
          <i className="sd-key sd-key--idle" /> idle gap
        </span>
        <span className="sd-time">
          {formatOffset(pos)} / {formatOffset(total)}
        </span>
      </div>
    </div>
  );
}
