import React from 'react';
import { formatClock, formatDuration } from '../lib/format';
import { isFailedAjax } from '../lib/journey';

const SLOW_MS = 2000; // a screen load this slow is marked, the same line the findings use

/**
 * Everything worth a mark: { ts, kind, label, target }. Only problems; healthy events are left out.
 * `target` is the event itself, in the shape the side panel opens it, so a click can show it.
 */
function collectMarks(journey) {
  const marks = [];
  journey.errors.forEach((e, i) =>
    marks.push({
      ts: e.timestamp,
      kind: 'err',
      label: `Error: ${e.errorMessage}`,
      target: { type: 'error', item: e, list: journey.errors, idx: i },
    })
  );
  journey.ajax.forEach((a) => {
    if (!isFailedAjax(a.httpResponseCode)) return;
    const v = journey.visits[journey.visitIndexAt(a.timestamp)];
    marks.push({
      ts: a.timestamp,
      kind: 'fail',
      label: `Failed request (${a.httpResponseCode || 'no status'}): ${a.requestUrl || ''}`,
      target: { type: 'ajax', item: { a, v } },
    });
  });
  journey.visits.forEach((v) => {
    if (v.loadMs != null && v.loadMs >= SLOW_MS) {
      marks.push({ ts: v.t, kind: 'slow', label: `Slow load: ${v.screen} took ${(v.loadMs / 1000).toFixed(1)} s`, target: null });
    }
  });
  journey.actions.forEach((a, i) => {
    const kind = a.rageClick ? 'rage' : a.deadClick ? 'dead' : a.errorClick ? 'errclick' : null;
    if (!kind) return;
    const label = { rage: 'Rage click', dead: 'Dead click', errclick: 'Click that led to an error' }[kind];
    marks.push({ ts: a.timestamp, kind, label, target: { type: 'action', item: a, list: journey.actions, idx: i } });
  });
  return marks.sort((a, b) => a.ts - b.ts);
}

const NAMES = {
  err: ['error', 'errors'],
  fail: ['failed request', 'failed requests'],
  slow: ['slow load', 'slow loads'],
  rage: ['rage click', 'rage clicks'],
  dead: ['dead click', 'dead clicks'],
  errclick: ['error click', 'error clicks'],
};

// one row each, so a busy stretch of one kind never hides another
const LANES = [
  { title: 'Errors', kinds: ['err', 'fail'] },
  { title: 'Slow screens', kinds: ['slow'] },
  { title: 'Bad clicks', kinds: ['rage', 'dead', 'errclick'] },
];

/**
 * The whole session on a few lines: where the errors, failed requests, slow screens and bad clicks
 * happened, and where the user was idle. Click a mark to open that event; click a lane to go to that time.
 */
export default function SessionTimeline({ journey, realNow, onJumpTs, onOpen }) {
  const from = journey.startedAt;
  const span = journey.endedAt - from;
  const marks = React.useMemo(() => collectMarks(journey), [journey]);
  if (!(span > 0)) return null;
  const idle = journey.visits.filter((v) => v.idle);
  // With a long idle stretch (a tab left open overnight) real time would squeeze everything the user
  // actually did into a sliver. Then the strip uses the player's own timeline, where idle is shortened.
  const shortened = idle.length > 0 && journey.totalVirtual > 0;
  const clamp = (x) => Math.min(100, Math.max(0, x));
  const pct = (ts) =>
    `${clamp(shortened ? (journey.toVirtual(ts) / journey.totalVirtual) * 100 : ((ts - from) / span) * 100)}%`;
  // Label only the longest idle stretches, and only where the labels do not run into each other or the
  // start and end times; every stretch still has its tooltip.
  const labelled = [];
  if (shortened) {
    const at = (v) => ((v.vStart + v.vDur) / journey.totalVirtual) * 100;
    [...idle]
      .sort((x, y) => y.realDur - x.realDur)
      .forEach((v) => {
        const x = at(v);
        if (labelled.length < 3 && x > 12 && x < 80 && labelled.every((o) => Math.abs(at(o) - x) > 22)) labelled.push(v);
      });
  }
  const showNow = realNow >= from && realNow <= journey.endedAt;
  const count = (k) => marks.filter((m) => m.kind === k).length;

  const seek = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const f = (e.clientX - r.left) / r.width;
    onJumpTs(shortened ? journey.toReal(f * journey.totalVirtual) : from + f * span);
  };

  // where an idle stretch sits on the strip (its real length only when the strip is in real time)
  const gapStyle = (v) =>
    shortened
      ? { left: `${(v.vStart / journey.totalVirtual) * 100}%`, width: `${(v.vDur / journey.totalVirtual) * 100}%` }
      : { left: pct(v.t), width: `${Math.max(0.3, (v.realDur / span) * 100)}%` };

  const track = (children, extra = '', gaps = true) => (
    <div className={`sd-sess__track ${extra}`} onClick={seek} role="presentation">
      {/* the idle stretches run through every row, so a break in the strip is plain to see */}
      {gaps && idle.map((v, i) => <span key={`g${i}`} className="sd-sess__gap" style={gapStyle(v)} />)}
      {children}
      {showNow && <span className="sd-sess__now" style={{ left: pct(realNow) }} />}
    </div>
  );

  return (
    <div className="sd-card sd-card--pad sd-sess">
      <div className="sd-section">Session timeline</div>
      <div className="sd-muted sd-small sd-sess__help">
        The whole session, one row per kind of problem. Click a mark to open that event, or click a row to
        go to that time.
      </div>

      {LANES.map((lane) => {
        const inLane = marks.filter((m) => lane.kinds.includes(m.kind));
        return (
          <div className="sd-sess__lane" key={lane.title}>
            <div className="sd-sess__name">{lane.title}</div>
            {track(
              inLane.map((m, i) => (
                <button
                  key={i}
                  type="button"
                  className={`sd-sess__mark sd-sess__mark--${m.kind}`}
                  style={{ left: pct(m.ts) }}
                  title={`${formatClock(m.ts)} · ${m.label}`}
                  aria-label={`${formatClock(m.ts)} ${m.label}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpen({ ts: m.ts, target: m.target });
                  }}
                />
              ))
            )}
            <div className="sd-sess__counts sd-small">
              {lane.kinds.filter(count).map((k) => (
                <span key={k} className="sd-sess__key">
                  <i className={`sd-sess__dot sd-sess__mark--${k}`} />
                  {count(k)} {NAMES[k][count(k) === 1 ? 0 : 1]}
                </span>
              ))}
              {!inLane.length && <span className="sd-good">none</span>}
            </div>
          </div>
        );
      })}

      <div className="sd-sess__lane">
        <div className="sd-sess__name">Idle</div>
        {track(
          idle.map((v, i) => (
            <span
              key={i}
              className="sd-sess__idle"
              style={gapStyle(v)}
              title={`Idle for ${formatDuration(v.realDur)}, from ${formatClock(v.t)} to ${formatClock(v.end)}`}
            />
          )),
          'sd-sess__track--thin',
          false
        )}
        <div className="sd-sess__counts sd-small">
          {idle.length ? `${formatDuration(idle.reduce((n, v) => n + v.realDur, 0))} idle` : <span className="sd-good">none</span>}
        </div>
      </div>

      <div className="sd-sess__lane sd-sess__lane--axis">
        <div />
        <div className="sd-sess__axis sd-muted sd-small">
          <span className="sd-sess__tick" style={{ left: 0 }}>{formatClock(from)}</span>
          {shortened &&
            labelled.map((v) => (
              <span key={v.t} className="sd-sess__tick" style={{ left: `${((v.vStart + v.vDur) / journey.totalVirtual) * 100}%` }}>
                {formatDuration(v.realDur)} idle · {formatClock(v.end)}
              </span>
            ))}
          <span className="sd-sess__tick sd-sess__tick--end">{formatClock(journey.endedAt)}</span>
        </div>
        <div />
      </div>
    </div>
  );
}
