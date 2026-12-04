import React from 'react';
import SessionTag from './SessionTag';
import { whyFiltered } from '../lib/caseQueries';
import { formatDuration, formatOffset, formatStamp } from '../lib/format';
import { humanize } from '../lib/journey';
import { clickable } from '../lib/a11y';

const ms = (v) => (v == null || v === '' ? null : Number(v));

/** First available duration for the row, with a short label of what it is. */
function durationOf(r) {
  const pick = [
    ['transitionDurationMs', 'transition'],
    ['screenArrivalLatencyMs', 'arrival'],
    ['screenDurationMs', 'on screen'],
    ['routeArrivalDurationMs', 'route'],
    ['browserRequestDurationMs', 'request'],
    ['signingExperienceDurationMs', 'signing'],
    ['sdkToReadyMs', 'sdk ready'],
    ['sdkInitializationMs', 'sdk init'],
  ];
  for (let i = 0; i < pick.length; i++) {
    const v = ms(r[pick[i][0]]);
    if (v != null && !Number.isNaN(v)) return { value: v, label: pick[i][1] };
  }
  return null;
}

/** One-line description of what the event is. */
function summarize(r) {
  const s = (v) => (v ? humanize(String(v)) : '');
  switch (r.actionName) {
    case 'navigationLog':
      return { from: s(r.previousScreen), to: s(r.currentScreen) };
    case 'upxScreenArrival':
    case 'screenViewCompleted':
      return { to: s(r.currentScreen) };
    case 'upxBrowserRouteStarted':
    case 'upxBrowserRouteArrived':
    case 'upxBrowserRouteSuperseded':
    case 'upxBrowserRouteExpired':
      return { from: s(r.sourceScreen), to: s(r.currentScreen) };
    case 'upxBrowserRequestCompleted':
      return { from: s(r.requestStartScreen), to: s(r.requestEndScreen) };
    default:
      return { to: s(r.currentScreen) };
  }
}

function detailText(r) {
  const bits = [];
  if (r.actionName === 'navigationLog') {
    if (r.arrivalSource) bits.push(`via ${r.arrivalSource}`);
    if (r.timeToLoadScreen != null) bits.push(`load ${formatDuration(r.timeToLoadScreen)}`);
  }
  if (r.actionName === 'upxScreenArrival' && r.screenReadySignal) bits.push(r.screenReadySignal);
  if (r.actionName === 'screenViewCompleted') {
    if (r.screenForegroundDurationMs != null) {
      bits.push(`foreground ${formatDuration(r.screenForegroundDurationMs)}`);
    }
    if (r.screenViewEndReason) bits.push(`ended: ${r.screenViewEndReason}`);
  }
  if (r.actionName && r.actionName.startsWith('upxBrowserRoute')) {
    if (r.routeTrigger) bits.push(r.routeTrigger);
    if (r.routeConfidence) bits.push(`confidence ${r.routeConfidence}`);
    if (r.routeExpiryReason) bits.push(r.routeExpiryReason);
  }
  if (r.actionName === 'upxBrowserRequestCompleted') {
    bits.push(`${r.requestMethod || ''} ${r.requestPath || r.requestHost || ''}`.trim());
    if (r.requestStatusCode != null) bits.push(`HTTP ${r.requestStatusCode}`);
    if (r.requestOutcome) bits.push(r.requestOutcome);
    if (r.requestPurpose) bits.push(r.requestPurpose);
  }
  if (r.actionName && r.actionName.startsWith('docusign')) {
    if (r.provider) bits.push(r.provider);
    if (r.docusignSessionEndType) bits.push(r.docusignSessionEndType);
  }
  if (r.skipReason) bits.push(`skipped: ${r.skipReason}`);
  return bits.filter(Boolean).join(' · ');
}

const HIDE = new Set(['navStartTimestamp', 'navEndTimestamp', '_k']);

const ROW_LIMIT = 300; // rows drawn at once; "Show more" adds another page

/** Every event row for the case, with filters, search and expandable details. */
export default function CaseEvents({ rows: scoped, session, journey, onJumpTs, caseGUID }) {
  const [filter, setFilter] = React.useState('ALL');
  const [open, setOpen] = React.useState(null);
  const [text, setText] = React.useState('');
  const [validOnly, setValidOnly] = React.useState(true);
  const [limit, setLimit] = React.useState(ROW_LIMIT);

  const rows = React.useMemo(
    () => scoped.filter((r) => !validOnly || !whyFiltered(r)),
    [scoped, validOnly]
  );
  const hiddenCount = React.useMemo(() => scoped.filter((r) => whyFiltered(r)).length, [scoped]);
  const counts = React.useMemo(() => {
    const c = {};
    rows.forEach((r) => {
      c[r.actionName] = (c[r.actionName] || 0) + 1;
    });
    return c;
  }, [rows]);
  const shown = React.useMemo(() => {
    const t = text.trim().toLowerCase();
    return rows.filter((r) => {
      if (filter !== 'ALL' && r.actionName !== filter) return false;
      if (!t) return true;
      return Object.values(r).some((v) => v != null && String(v).toLowerCase().includes(t));
    });
  }, [rows, filter, text]);

  // a new filter or search starts again from the first page
  React.useEffect(() => setLimit(ROW_LIMIT), [filter, text, validOnly, scoped]);
  const visible = shown.slice(0, limit);

  return (
    <>
      <div className="sd-filterbar">
        <span className="sd-speed">
          <button
            type="button"
            className={`sd-btn sd-btn--small ${filter === 'ALL' ? 'sd-btn--on' : ''}`}
            onClick={() => setFilter('ALL')}
          >
            all ({rows.length})
          </button>
          {Object.keys(counts).map((a) => (
            <button
              key={a}
              type="button"
              className={`sd-btn sd-btn--small ${filter === a ? 'sd-btn--on' : ''}`}
              onClick={() => setFilter(a)}
            >
              {a} ({counts[a]})
            </button>
          ))}
        </span>
        <label className="sd-check sd-check--inline">
          <input
            type="checkbox"
            checked={validOnly}
            onChange={(e) => setValidOnly(e.target.checked)}
          />
          Valid screen transitions only ({hiddenCount} navigationLog rows are not)
        </label>
        <input
          className="sd-search"
          placeholder="Search any field…"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      </div>
      {!shown.length ? (
        <div className="sd-muted">
          No navigation events (<code>navigationLog</code>, routing, request or DocuSign) match
          {caseGUID ? ' this case' : ' this session'} in the selected time range.
        </div>
      ) : (
        <div className="sd-tablewrap">
          <table className="sd-table">
            <thead>
              <tr>
                <th>Time</th>
                <th>Session</th>
                <th>Event</th>
                <th>From → To</th>
                <th>Module</th>
                <th className="sd-right">Duration</th>
                <th>Details</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((r) => {
                const sum = summarize(r);
                const dur = durationOf(r);
                const isOpen = open === r._k;
                const why = whyFiltered(r);
                return (
                  <React.Fragment key={r._k}>
                    <tr
                      className={isOpen ? 'sd-row--current' : ''}
                      {...clickable(() => setOpen(isOpen ? null : r._k))}
                    >
                      <td>
                        <span className="sd-muted">{isOpen ? '▾' : '▸'} </span>
                        {formatStamp(r.timestamp)}
                        {r.session === session && (
                          <span className="sd-muted sd-small">
                            {' '}
                            +{formatOffset(r.timestamp - journey.startedAt)}
                          </span>
                        )}
                      </td>
                      <td>
                        <SessionTag id={r.session} current={session} />
                      </td>
                      <td>{r.actionName}</td>
                      <td>
                        {sum.from && <span className="sd-muted">{sum.from} → </span>}
                        {sum.to || '—'}
                      </td>
                      <td>{humanize(r.requestModuleName || r.moduleName || '') || '—'}</td>
                      <td className="sd-right">
                        {dur ? (
                          <>
                            {formatDuration(dur.value)}{' '}
                            <span className="sd-muted sd-small">{dur.label}</span>
                          </>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td>
                        {detailText(r)}
                        {why && (
                          <span className="sd-muted sd-small"> · not a clean transition: {why}</span>
                        )}
                      </td>
                    </tr>
                    {isOpen && (
                      <tr className="sd-navdetail">
                        <td colSpan={7}>
                          {r.session === session && (
                            <button
                              type="button"
                              className="sd-btn sd-btn--small"
                              onClick={() => onJumpTs(r.timestamp)}
                            >
                              Jump to this moment in the journey
                            </button>
                          )}
                          <dl className="sd-kv">
                            {Object.entries(r)
                              .filter(([k, v]) => v != null && v !== '' && !HIDE.has(k))
                              .map(([k, v]) => (
                                <React.Fragment key={k}>
                                  <dt>{k}</dt>
                                  <dd>{String(v)}</dd>
                                </React.Fragment>
                              ))}
                          </dl>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {shown.length > visible.length && (
        <div className="sd-muted sd-small" style={{ marginTop: 8 }}>
          Showing the first {visible.length.toLocaleString()} of {shown.length.toLocaleString()} events.{' '}
          <button type="button" className="sd-btn sd-btn--small" onClick={() => setLimit(limit + ROW_LIMIT)}>
            Show {Math.min(ROW_LIMIT, shown.length - visible.length).toLocaleString()} more
          </button>
        </div>
      )}
    </>
  );
}
