import React from 'react';

/** A labelled number with an optional second line. `tone` is bad, warn or muted. */
export default function StatTile({ label, value, sub, tone }) {
  return (
    <div className={`sd-stat ${tone ? `sd-stat--${tone}` : ''}`}>
      <div className="sd-stat__value">{value}</div>
      <div className="sd-stat__label">{label}</div>
      {sub && <div className="sd-stat__label">{sub}</div>}
    </div>
  );
}
