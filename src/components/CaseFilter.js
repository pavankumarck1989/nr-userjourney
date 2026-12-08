import React from 'react';

/** The label for one case of the session: its number, or a note that it had none yet. */
function caseLabel(c) {
  return c.temp ? 'Temporary ID (no case number yet)' : c.caseId || c.caseGUID;
}

const time = (ms) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

/**
 * Tick the cases of this session to show; the whole page (journey, findings, tabs) reloads for them.
 * Nothing ticked means the whole session. Only shown when the session worked on more than one case.
 */
function CaseFilter({ cases, selected, onChange, busy }) {
  if (!cases || cases.length < 2) return null;
  const toggle = (guid) =>
    onChange(selected.includes(guid) ? selected.filter((g) => g !== guid) : [...selected, guid]);
  return (
    <div className="sd-casefilter">
      <div className="sd-casefilter__row">
        <span className="sd-casefilter__title">This session worked on {cases.length} cases</span>
        {cases.map((c) => (
          <label key={c.caseGUID} className="sd-check" title={c.temp ? c.caseGUID : undefined}>
            <input
              type="checkbox"
              checked={selected.includes(c.caseGUID)}
              disabled={busy}
              onChange={() => toggle(c.caseGUID)}
            />
            <span>
              {caseLabel(c)}{' '}
              <span className="sd-muted">
                · {c.events.toLocaleString()} events · {time(c.first)} to {time(c.last)}
              </span>
            </span>
          </label>
        ))}
        <button
          type="button"
          className="sd-btn sd-btn--small"
          disabled={busy || !selected.length}
          onClick={() => onChange([])}
        >
          Whole session
        </button>
      </div>
      <div className="sd-muted sd-small" style={{ marginTop: 4 }}>
        {selected.length
          ? `Showing only ${selected.length === 1 ? 'this case' : `these ${selected.length} cases`}. The Logs tab is not tagged by case, so it still covers the whole session.`
          : 'Showing the whole session. Tick a case to show only that case across the journey, findings and tabs.'}
      </div>
    </div>
  );
}

export default React.memo(CaseFilter);
