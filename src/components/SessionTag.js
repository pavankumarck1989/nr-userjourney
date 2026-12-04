import React from 'react';

/** Short session id, with a "this" tag when it is the session being viewed. */
export default function SessionTag({ id, current }) {
  return (
    <>
      <span className="sd-muted sd-small">{String(id || '').slice(0, 8)}</span>
      {id === current && <span className="sd-chip sd-chip--loop"> this</span>}
    </>
  );
}
