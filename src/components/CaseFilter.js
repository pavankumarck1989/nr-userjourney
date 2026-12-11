import React from 'react';
import CaseStatus from './CaseStatus';

/** The label for one case of the session: its number, or a note that it had none yet. */
function caseLabel(c) {
  return c.temp ? 'Temporary ID (no case number yet)' : c.caseId || c.caseGUID;
}

const time = (ms) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

const plural = (n, one, many) => `${n.toLocaleString()} ${n === 1 ? one : many || `${one}s`}`;

/** What went wrong in one case, as small badges; "No problems" when it was clean. */
function Problems({ p }) {
  if (!p) return <span className="sd-muted">—</span>;
  const items = [
    p.deadClicks > 0 && ['dead', plural(p.deadClicks, 'dead click')],
    p.rageClicks > 0 && ['rage', plural(p.rageClicks, 'rage click')],
    p.errors > 0 && ['bad', plural(p.errors, 'error')],
    p.failedRequests > 0 && ['bad', plural(p.failedRequests, 'failed request')],
    p.slowLoads > 0 && ['warn', plural(p.slowLoads, 'slow load')],
  ].filter(Boolean);
  if (!items.length) return <span className="sd-badge sd-badge--ok">No problems</span>;
  return items.map(([kind, text]) => (
    <span key={text} className={`sd-badge sd-badge--${kind}`}>
      {text}
    </span>
  ));
}

/**
 * The cases this session worked on, one row each with what went wrong in it, so it is clear which are
 * worth opening. Click rows to show only those cases (journey, findings and tabs reload for them);
 * nothing selected means the whole session. Only shown when the session worked on more than one case.
 */
function CaseFilter({ cases, selected, onChange, busy }) {
  if (!cases || cases.length < 2) return null;
  const isOn = (c) => c.guids.every((g) => selected.includes(g));
  const toggle = (c) =>
    onChange(
      isOn(c)
        ? selected.filter((g) => !c.guids.includes(g))
        : [...selected.filter((g) => !c.guids.includes(g)), ...c.guids]
    );
  const shownCount = cases.filter(isOn).length;
  const flagged = cases.filter((c) => c.problems && (c.problems.errors || c.problems.failedRequests || c.problems.slowLoads || c.problems.deadClicks || c.problems.rageClicks)).length;
  return (
    <div className="sd-casefilter">
      <div className="sd-casefilter__head">
        <span className="sd-casefilter__title">This session worked on {cases.length} cases</span>
        <span className="sd-muted">
          {flagged ? `${flagged} had errors or slow screens` : 'none had errors or slow screens'} · select a case to show only that case
        </span>
        <button
          type="button"
          className={`sd-btn sd-btn--small${selected.length ? '' : ' sd-btn--on'}`}
          disabled={busy || !selected.length}
          onClick={() => onChange([])}
        >
          Whole session
        </button>
      </div>
      <table className="sd-casefilter__table">
        <thead>
          <tr>
            <th aria-label="Selected" />
            <th>Case</th>
            <th>Status</th>
            <th>When</th>
            <th>Events</th>
            <th>Problems</th>
          </tr>
        </thead>
        <tbody>
          {cases.map((c) => {
            const on = isOn(c);
            return (
              <tr
                key={c.caseGUID}
                className={on ? 'sd-casefilter__row--on' : undefined}
                title={c.temp ? c.caseGUID : undefined}
              >
                <td>
                  <input
                    type="checkbox"
                    checked={on}
                    disabled={busy}
                    onChange={() => toggle(c)}
                    aria-label={`Show only ${caseLabel(c)}`}
                  />
                </td>
                <td>
                  <button type="button" className="sd-link" disabled={busy} onClick={() => toggle(c)}>
                    {caseLabel(c)}
                  </button>
                  {c.startedAsTemp && <span className="sd-muted sd-small"> · started under a temporary ID</span>}
                </td>
                <td>
                  <CaseStatus c={c} />
                </td>
                <td className="sd-muted">
                  {time(c.first)} to {time(c.last)}
                </td>
                <td className="sd-muted">{c.events.toLocaleString()}</td>
                <td>
                  <Problems p={c.problems} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="sd-muted sd-small" style={{ marginTop: 6 }}>
        {selected.length
          ? `Showing only ${shownCount === 1 ? 'this case' : `these ${shownCount} cases`}. The Logs tab is not tagged by case, so it still covers the whole session.`
          : 'Showing the whole session.'}
      </div>
    </div>
  );
}

export default React.memo(CaseFilter);
