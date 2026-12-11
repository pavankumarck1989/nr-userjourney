import React from 'react';
import { humanize } from '../lib/journey';

/** The state of one case: Signed (green) or Not signed (red when it had problems, amber when not), and where the user was last seen. */
export default function CaseStatus({ c, showLast = true }) {
  if (!c) return null;
  const p = c.problems;
  // the same rule as the Overview: a real error, a failed request, a dead click or a rage click
  const troubled = Boolean(p && (p.errors || p.failedRequests || p.deadClicks || p.rageClicks));
  const tone = c.signed ? 'good' : troubled ? 'bad' : 'warn';
  return (
    <span className="sd-casestatus">
      <span className={`sd-status sd-status--${tone}`}>{c.signed ? 'Signed' : 'Not signed'}</span>
      {showLast && c.lastScreen && <span className="sd-muted sd-small">Last seen on {humanize(c.lastScreen)}</span>}
    </span>
  );
}
