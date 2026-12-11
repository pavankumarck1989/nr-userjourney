import React from 'react';
import SessionTag from './SessionTag';
import StatTile from './StatTile';
import CaseTimeline from './CaseTimeline';
import { sessionColour } from '../lib/palette';
import { clickable } from '../lib/a11y';
import { toneVs } from '../lib/caseAnalysis';
import { formatDuration, formatLoad as rawLoad, formatStamp } from '../lib/format';
import { humanize } from '../lib/journey';

// Loads under 50 ms are tab switches that needed no loading; "1 ms" reads like a bad value.
const formatLoad = (ms) => (ms != null && ms >= 0 && ms < 50 ? 'instant' : rawLoad(ms));

export default function CaseSummary({ findings, a, baseline, session, onJumpTs, sessionInfo, onOpenSession }) {
  const [onlySlow, setOnlySlow] = React.useState(false); // only screens slower than their normal range
  const [tab, setTab] = React.useState('screens'); // which of the three detail tables is shown
  const [order, setOrder] = React.useState('seen'); // 'seen' = first-seen order, 'worst' = slowest vs normal first
  const maxAvg = Math.max(1, ...a.screens.map((s) => (s.visits ? s.sumMs / s.visits : 0)));
  const slow = a.slowest[0];
  const slowSessions = new Set(a.slowest.map((x) => x.session)).size;
  const firstStart = Math.min(...a.sessions.map((x) => (sessionInfo && sessionInfo[x.session] ? sessionInfo[x.session].startedAt : x.first)));
  const hasOnScreen = a.screens.some((s) => s.onScreenN > 0);
  const hasReq = a.requests > 0;
  const tabList = [
    ['screens', 'Screen by screen'],
    ...(a.slowest.length > 0 ? [['slowest', 'Slowest screen loads']] : []),
    ...(a.modules.length > 0 ? [['modules', 'Requests by Unqork module / API']] : []),
  ];
  const shownTab = tabList.some(([k]) => k === tab) ? tab : 'screens';
  const nameOf = (v) => humanize(String(v || '')) || '—';

  // How many times slower than typical the screen's slowest load was (null when there is no baseline).
  const slowness = (r) => (r.base && r.s.visits ? r.s.maxMs / Math.max(1, r.base.p50) : null);
  const avgOf = (r) => (r.s.visits ? r.s.sumMs / r.s.visits : 0);
  const screenRows = a.screens.map((s, i) => ({ s, n: i + 1, base: baseline && baseline[s.screen] }));
  const isSlow = (r) => r.s.visits > 0 && r.base && toneVs(r.s.maxMs, r.base) !== 'good';
  const slowCount = screenRows.filter(isSlow).length;
  const ordered =
    order === 'worst'
      ? [...screenRows].sort((x, y) => {
          const sx = slowness(x);
          const sy = slowness(y);
          if (sx !== null && sy !== null) return sy - sx;
          if (sx !== null) return -1; // screens we can compare come before the ones we cannot
          if (sy !== null) return 1;
          return avgOf(y) - avgOf(x);
        })
      : screenRows;
  const screens = onlySlow ? ordered.filter(isSlow) : ordered;

  // the case in one sentence: how long, who, and where it ended up
  const people = new Set();
  const roles = new Set();
  // only the sessions in scope (the whole case, or the one session)
  a.sessions.forEach((x) => {
    const i = sessionInfo && sessionInfo[x.session];
    if (!i) return;
    if (i.userId) people.add(i.userId);
    if (i.userRole) roles.add(i.userRole);
  });
  const lastStep = a.path[a.path.length - 1];
  const caseStart = Math.min(...a.sessions.map((x) => x.first));
  const caseEnd = Math.max(...a.sessions.map((x) => x.last));

  return (
    <>
      {a.sessions.length > 0 && (
        <div className="sd-casehead">
          <b>{formatDuration(caseEnd - caseStart)}</b> from the first to the last recorded screen ·{' '}
          <b>{a.sessions.length}</b> session{a.sessions.length === 1 ? '' : 's'}
          {people.size > 0 && (
            <>
              {' '}
              · <b>{people.size}</b> {people.size === 1 ? 'person' : 'people'}
              {roles.size > 0 && ` (${[...roles].join(', ')})`}
            </>
          )}
          {lastStep && (
            <>
              {' '}
              · last seen on <b>{nameOf(lastStep.screen)}</b>
            </>
          )}
        </div>
      )}
      {findings}
      <CaseTimeline a={a} session={session} sessionInfo={sessionInfo} onOpenSession={onOpenSession} onJumpTs={onJumpTs} />
      <div className="sd-casekpis">
        <StatTile label="Sessions" value={a.sessions.length} />
        <StatTile label="Screens" value={a.screens.length} />
        <StatTile label="Screen loads" value={a.transitions.length} />
        <StatTile label="Total load time" value={formatDuration(a.totalMs)} />
        <StatTile
          label="Average load"
          value={a.avgMs == null ? '—' : formatLoad(a.avgMs)}
        />
        <StatTile
          label="Slowest load"
          value={slow ? formatLoad(slow.ms) : '—'}
          sub={slow ? `${slow.from ? nameOf(slow.from) : 'Opened'} → ${nameOf(slow.to)}` : ''}
          tone={slow && toneVs(slow.ms, baseline && baseline[slow.to]) === 'bad' ? 'bad' : ''}
        />
        {hasReq && (
        <StatTile
          label="Browser requests"
          value={a.requests}
          sub={`${a.failed} failed`}
          tone={a.failed ? 'bad' : ''}
        />
        )}
        {(a.docusign > 0) && (
        <StatTile
          label="DocuSign events"
          value={a.docusign}
          sub={a.docusignErrors ? `${a.docusignErrors} errors` : ''}
          tone={a.docusignErrors ? 'bad' : ''}
        />
        )}
      </div>

      <div className="sd-tabs sd-tabs--sub" role="tablist">
        {tabList.map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={shownTab === key}
            className={`sd-tabbtn ${shownTab === key ? 'sd-tabbtn--on' : ''}`}
            onClick={() => setTab(key)}
          >
            {label}
          </button>
        ))}
      </div>
      {shownTab === 'screens' && (
        <>
      <div className="sd-filterbar" style={{ marginBottom: 6 }}>
        <span className="sd-speed">
          <button
            type="button"
            className={`sd-btn sd-btn--small ${order === 'seen' ? 'sd-btn--on' : ''}`}
            onClick={() => setOrder('seen')}
          >
            First seen
          </button>
          <button
            type="button"
            className={`sd-btn sd-btn--small ${order === 'worst' ? 'sd-btn--on' : ''}`}
            onClick={() => setOrder('worst')}
          >
            Worst first
          </button>
        </span>
        <label className="sd-check sd-check--inline">
          <input type="checkbox" checked={onlySlow} onChange={(e) => setOnlySlow(e.target.checked)} />
          Only slower than normal ({slowCount})
        </label>
        <span className="sd-muted sd-small" style={{ marginLeft: 12 }}>
          {screens.length === screenRows.length
            ? `${screenRows.length} screen${screenRows.length === 1 ? '' : 's'}`
            : `${screens.length} of ${screenRows.length} screens`}
          {' · click a row to jump to its first visit'}
        </span>
      </div>
      <details className="sd-help">
        <summary>How to read this table</summary>
        <div className="sd-muted sd-small">
          <b>Load</b> is how long a screen took to appear, as recorded by the app; under 50 ms
          shows as "instant" (a tab switch with nothing to load). <b>Normal</b> is that screen's
          typical (p50) and slow (p95) load across the whole application over the last 7 days;
          screens with fewer than 10 recent loads have none. <b>vs typical</b> is this case's
          slowest load divided by the typical one. Colours: green = typical, amber = slower than
          75% of loads, red = slower than 95%.
        </div>
      </details>
      <div className="sd-tablewrap sd-tablewrap--screens">
        <table className="sd-table">
          <thead>
            <tr>
              <th title="Order in which the screens were first reached">#</th>
              <th>Screen</th>
              <th className="sd-right" title="How many times this screen was reached in the case">Visits</th>
              <th className="sd-right" title="Average recorded load time">Avg load</th>
              <th className="sd-right" title="The slowest single load">Slowest</th>
              <th className="sd-right" title="Typical (median, p50) and slow (95th percentile) load for this screen across the application, last 7 days">Normal (p50 / p95)</th>
              <th className="sd-right" title="The slowest load divided by the typical load">vs typical</th>
              <th className="sd-right" title="All load time spent on this screen in the case">Total</th>
              {hasOnScreen && <th className="sd-right" title="Time the user stayed on the screen">Time on screen</th>}
              {hasReq && <th className="sd-right" title="Browser requests made from this screen, with failures and the slowest">Requests</th>}
              <th style={{ width: '22%' }}>Avg load vs slowest screen</th>
            </tr>
          </thead>
          <tbody>
            {screens.length === 0 && (
              <tr style={{ cursor: 'default' }}>
                <td colSpan={12} className="sd-muted">No screen was slower than its normal range.</td>
              </tr>
            )}
            {screens.map((r) => {
              const { s, n, base } = r;
              const avg = s.visits ? s.sumMs / s.visits : null;
              const times = slowness(r);
              return (
                <tr
                  key={s.screen}
                  {...(s.mineTs ? clickable(() => onJumpTs(s.mineTs)) : {})}
                  style={s.mineTs ? undefined : { cursor: 'default' }}
                >
                  <td>{n}</td>
                  <td>{nameOf(s.screen)}</td>
                  <td className="sd-right">
                    {s.visits || s.seen || (
                      <span className="sd-muted" title="Only requests from this screen were logged; the app logged no visit to it">
                        —
                      </span>
                    )}
                  </td>
                  <td className={`sd-right sd-load--${toneVs(avg, base)}`}>{formatLoad(avg)}</td>
                  <td className={`sd-right sd-load--${toneVs(s.visits ? s.maxMs : null, base)}`}>
                    {s.visits ? formatLoad(s.maxMs) : '—'}
                  </td>
                  <td className="sd-right sd-muted">
                    {base ? `${formatLoad(base.p50)} / ${formatLoad(base.p95)}` : 'no baseline'}
                  </td>
                  <td className={`sd-right sd-load--${toneVs(s.visits ? s.maxMs : null, base)}`}>
                    {times === null ? '—' : `${times >= 10 ? Math.round(times) : times.toFixed(1)}×`}
                  </td>
                  <td className="sd-right">{s.visits ? formatDuration(s.sumMs) : '—'}</td>
                  {hasOnScreen && (
                    <td className="sd-right">{s.onScreenN ? formatDuration(s.onScreenMs) : '—'}</td>
                  )}
                  {hasReq && (
                    <td className="sd-right">
                      {s.reqs ? (
                        <>
                          {s.reqs}
                          {s.reqFailed > 0 && <span className="sd-bad"> · {s.reqFailed} failed</span>}
                          <span className="sd-muted sd-small"> · max {formatLoad(s.reqMaxMs)}</span>
                        </>
                      ) : (
                        '—'
                      )}
                    </td>
                  )}
                  <td>
                    <span className="sd-bar">
                      <i
                        className={`sd-bar__fill sd-bar__fill--${toneVs(avg, base)}`}
                        style={{ width: `${avg ? Math.max(2, (avg / maxAvg) * 100) : 0}%` }}
                      />
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

        </>
      )}

      {shownTab === 'slowest' && (
        <>
          <div className="sd-muted sd-small" style={{ marginBottom: 6 }}>
            The five slowest screen loads in this case, each compared with that screen's normal range.
          </div>
          <div className="sd-tablewrap">
            <table className="sd-table">
              <thead>
                <tr>
                  <th>When</th>
                  <th>From → To</th>
                  <th className="sd-right">Load</th>
                  <th className="sd-right">Normal (p50 / p95)</th>
                  {slowSessions > 1 && <th>Session</th>}
                </tr>
              </thead>
              <tbody>
                {a.slowest.map((x, i) => (
                  <tr key={i} {...(x.session === session ? clickable(() => onJumpTs(x.ts)) : {})}>
                    <td>{formatStamp(x.ts)}</td>
                    <td>
                      <span className="sd-muted">{x.from ? nameOf(x.from) : 'Opened'} → </span>
                      {nameOf(x.to)}
                    </td>
                    <td className={`sd-right sd-load--${toneVs(x.ms, baseline && baseline[x.to])}`}>
                      {formatLoad(x.ms)}
                    </td>
                    <td className="sd-right sd-muted">
                      {baseline && baseline[x.to]
                        ? `${formatLoad(baseline[x.to].p50)} / ${formatLoad(baseline[x.to].p95)}`
                        : '—'}
                    </td>
                    {slowSessions > 1 && (
                      <td>
                        <SessionTag id={x.session} current={session} />
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {shownTab === 'modules' && (
        <>
          <div className="sd-muted sd-small" style={{ marginBottom: 6 }}>
            Calls the application made to Unqork modules and APIs during the case, slowest first.
          </div>
          <div className="sd-tablewrap">
            <table className="sd-table">
              <thead>
                <tr>
                  <th>Module</th>
                  <th className="sd-right">Calls</th>
                  <th className="sd-right">Avg</th>
                  <th className="sd-right">Slowest</th>
                  <th className="sd-right">Failed</th>
                </tr>
              </thead>
              <tbody>
                {a.modules.map((m) => (
                  <tr key={m.module} style={{ cursor: 'default' }}>
                    <td>{m.module}</td>
                    <td className="sd-right">{m.count}</td>
                    <td className="sd-right">{formatLoad(m.sumMs / m.count)}</td>
                    <td className="sd-right">{formatLoad(m.maxMs)}</td>
                    <td className={`sd-right ${m.failed ? 'sd-bad' : ''}`}>{m.failed}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      <div className="sd-section sd-section--gap">Sessions in this case</div>
      <div className="sd-muted sd-small" style={{ marginBottom: 6 }}>
        Every session that worked on this case; the one you are viewing is highlighted. Click another to open its journey on top of this one.
        User, start, duration and errors come from the browser agent.
      </div>
      <div className="sd-tablewrap">
        <table className="sd-table">
          <thead>
            <tr>
              <th>Session</th>
              <th>User</th>
              <th>Started</th>
              <th className="sd-right" title="From the session's first to its last event">Duration</th>
              <th className="sd-right" title="Real JavaScript errors, then browser-masked ones">Errors</th>
              <th className="sd-right" title="Events recorded for the case">Events</th>
              <th className="sd-right" title="Screen loads with a valid recorded time">Loads</th>
              <th className="sd-right" title="Total load time of those loads">Total load</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {a.sessions.map((x, xi) => {
              const info = sessionInfo && sessionInfo[x.session];
              const canOpen = Boolean(info) && x.session !== session && Boolean(onOpenSession);
              const started = info ? info.startedAt : x.first;
              const ended = info ? info.endedAt : x.last;
              return (
                <tr
                  key={x.session}
                  className={x.session === session ? 'sd-row--current' : undefined}
                  {...(canOpen ? clickable(() => onOpenSession(x.session)) : {})}
                  style={canOpen ? undefined : { cursor: 'default' }}
                >
                  <td>
                    <span className="sd-tl__swatch" style={{ background: sessionColour(xi) }} />
                    <SessionTag id={x.session} current={session} />
                  </td>
                  <td>
                    {info ? (
                      <>
                        {info.userId || '—'}{' '}
                        {info.userRole && <span className="sd-chip"> {info.userRole}</span>}
                      </>
                    ) : (
                      <span className="sd-muted">…</span>
                    )}
                  </td>
                  <td>
                    {formatStamp(started)}
                    {started - firstStart >= 3600000 && (
                      <span className="sd-muted sd-small"> · {formatDuration(started - firstStart)} after the first</span>
                    )}
                  </td>
                  <td className="sd-right">{formatDuration(ended - started)}</td>
                  <td className="sd-right">
                    {info ? (
                      <>
                        <span className={info.realErrors ? 'sd-bad' : ''}>{info.realErrors}</span>
                        {info.maskedErrors > 0 && (
                          <span className="sd-muted sd-small"> · {info.maskedErrors} masked</span>
                        )}
                      </>
                    ) : (
                      <span className="sd-muted">…</span>
                    )}
                  </td>
                  <td className="sd-right">{x.events}</td>
                  <td className="sd-right">{x.transitions}</td>
                  <td className="sd-right">{x.transitions ? formatDuration(x.sumMs) : '—'}</td>
                  <td className="sd-muted sd-small">{canOpen ? 'Open ›' : ''}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}
