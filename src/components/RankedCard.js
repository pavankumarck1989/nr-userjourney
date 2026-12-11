import React from 'react';
import { runIn } from '../lib/nrql';

// One colour per row (cycling), like New Relic's own top lists, so rows are easy to tell apart.
const PALETTE = ['#1fc8a7', '#f5b82e', '#f2792c', '#ec4899', '#8b5cf6', '#3b82f6', '#06b6d4', '#84cc16', '#ef4444', '#a3a3a3'];

/**
 * The number of a result row: the first numeric field that is not the facet label. A percentile comes
 * back as an object keyed by the percentile ({ "75": 1234 }), so a field like that is read through.
 */
function valueOf(r) {
  for (const key of Object.keys(r)) {
    if (key === 'facet') continue;
    const v = r[key];
    if (typeof v === 'number') return v;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      const inner = Object.values(v).find((x) => typeof x === 'number');
      if (inner !== undefined) return inner;
    }
  }
  return 0;
}

/** The label of a result row: its facet, whichever form the query result gives it. */
function labelOf(r) {
  if (Array.isArray(r.facet)) return String(r.facet[0]);
  if (r.facet != null) return String(r.facet);
  const k = Object.keys(r).find((key) => typeof r[key] === 'string');
  return k ? r[k] : '';
}

/**
 * A ranked list: one row per facet with a bar sized against the biggest, like New Relic's own
 * "top transactions" list. Click a row to pick it (click again to clear); the owner decides what a pick does.
 */
export default function RankedCard({ title, hint, app, query, since, picked, onPick, format = (n) => n.toLocaleString() }) {
  const [rows, setRows] = React.useState(null);
  const [error, setError] = React.useState('');
  React.useEffect(() => {
    let live = true;
    setRows(null);
    setError('');
    runIn(app, `${query} ${since}`)
      .then((r) => live && setRows(r.map((x) => ({ label: labelOf(x), value: valueOf(x) })).filter((x) => x.label).sort((x, y) => y.value - x.value)))
      .catch((e) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [app, query, since]);
  const max = rows ? Math.max(1, ...rows.map((r) => r.value)) : 1;
  return (
    <div className="uj-card">
      <div className="uj-card__title">
        {title}
        {hint && <span className="uj-muted uj-small uj-card__hint"> {hint}</span>}
      </div>
      <div className="uj-card__body uj-ranked">
        {error && <div className="uj-muted uj-small">Could not load: {error}</div>}
        {!error && !rows && <div className="uj-muted uj-small">Loading…</div>}
        {rows && !rows.length && <div className="uj-muted uj-small">Nothing in this time range.</div>}
        {rows &&
          rows.map((r, i) => (
            <button
              key={r.label}
              type="button"
              className={`uj-ranked__row${picked === r.label ? ' uj-ranked__row--on' : ''}`}
              onClick={() => onPick(picked === r.label ? null : r.label)}
              title={`${r.label}\nClick to list the sessions with this`}
            >
              <span className="uj-ranked__top">
                <span className="uj-ranked__label">{r.label}</span>
                <span className="uj-ranked__value">{format(r.value)}</span>
              </span>
              <span className="uj-ranked__bar">
                <i style={{ width: `${Math.max(2, (r.value / max) * 100)}%`, background: PALETTE[i % PALETTE.length] }} />
              </span>
            </button>
          ))}
      </div>
    </div>
  );
}
