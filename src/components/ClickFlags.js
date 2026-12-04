import React from 'react';
import { actionIssues } from '../lib/journey';

/** Coloured badges for the problems on one user action: rage, dead or error click. */
export default function ClickFlags({ action }) {
  return actionIssues(action).map((f) => (
    <span key={f.kind} className={`sd-flag sd-flag--${f.kind}`}>
      {f.label}
    </span>
  ));
}

/** Totals for a set of actions, e.g. "3 rage clicks", "1 dead click"; nothing if there are none. */
export function ClickCounts({ counts, short = false }) {
  const items = [
    ['rage', counts.rage, short ? 'rage' : 'rage click'],
    ['dead', counts.dead, short ? 'dead' : 'dead click'],
    ['errclick', counts.errclick, short ? 'error click' : 'error click'],
  ].filter(([, n]) => n > 0);
  if (!items.length) return null;
  return (
    <span className="sd-clickcounts">
      {items.map(([kind, n, label]) => (
        <span key={kind} className={`sd-flag sd-flag--${kind}`}>
          {n} {label}
          {!short || kind === 'errclick' ? (n === 1 ? '' : 's') : ''}
        </span>
      ))}
    </span>
  );
}
