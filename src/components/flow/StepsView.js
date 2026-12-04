import React from 'react';
import { formatDuration, formatLoad } from '../../lib/format';
import { clickIssueCounts, humanize, loadTone, worstKind } from '../../lib/journey';

/** The whole path as a wrapping row of nodes; the current one is highlighted. */
function StepsView({ visits, currentIndex, onJump }) {
  return (
    <div className="sd-flow">
      {visits.map((v) => {
        const state =
          v.index === currentIndex
            ? 'current'
            : v.index < currentIndex
            ? 'past'
            : 'future';
        const hasError = v.errors.length > 0;
        const clicks = clickIssueCounts(v.actions);
        return (
          <React.Fragment key={v.index}>
            {v.index > 0 && visits[v.index - 1].idle && (
              <span className="sd-flow__gap" title="Idle gap">
                ⏸ {formatDuration(visits[v.index - 1].realDur)}
              </span>
            )}
            <button
              type="button"
              className={[
                'sd-node',
                `sd-node--${state}`,
                hasError ? 'sd-node--error' : '',
                v.nth > 1 ? 'sd-node--loop' : '',
              ].join(' ')}
              onClick={() => onJump(v)}
              title={`${humanize(v.screen)}${v.tab ? ` / ${humanize(v.tab)}` : ''}`}
            >
              <span className="sd-node__num">{v.index + 1}</span>
              <span className="sd-node__name">
                {humanize(v.screen)}
                {v.tab && <span className="sd-node__tab"> · {humanize(v.tab)}</span>}
              </span>
              <span className={`sd-node__load sd-load--${loadTone(v.loadMs)}`}>
                {formatLoad(v.loadMs)}
              </span>
              {v.nth > 1 && <span className="sd-node__loop">↻{v.nth}</span>}
              {hasError && <span className="sd-node__err">{v.errors.length}</span>}
              {clicks.total > 0 && (
                <span
                  className={`sd-node__click sd-node__click--${worstKind(clicks)}`}
                  title={`${clicks.rage} rage, ${clicks.dead} dead, ${clicks.errclick} error clicks`}
                >
                  {clicks.total}
                </span>
              )}
            </button>
          </React.Fragment>
        );
      })}
    </div>
  );
}

export default React.memo(StepsView);
