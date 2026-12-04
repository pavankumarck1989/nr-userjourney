import React from 'react';
import { clickable } from '../lib/a11y';
import CopyButton from './CopyButton';

const SEV_LABEL = { bad: 'High', warn: 'Medium', info: 'Note' };

/**
 * A short, ranked list of things worth looking at. Items that belong to this
 * session can be clicked to jump to their moment in the journey.
 */
function Findings({
  findings,
  session,
  onJump,
  title = 'What stands out',
  okText = 'Nothing stands out.',
  limit = 4,
  getSummary = null,
}) {
  const [all, setAll] = React.useState(false);
  const shown = all ? findings : findings.slice(0, limit);

  return (
    <div className={`sd-finds${findings.length ? '' : ' sd-finds--ok'}${findings.length && findings.every((f) => f.severity === 'info') ? ' sd-finds--quiet' : ''}`}>
      <div className="sd-finds__head">
        <div className="sd-section">{title}</div>
        {getSummary && (
          <CopyButton
            getText={getSummary}
            title="Copies who, when and these findings as plain text for a ticket or chat"
          />
        )}
      </div>
      {!findings.length && <div className="sd-finds__ok">✓ {okText}</div>}
      <ul className="sd-finds__list">
        {shown.map((f, i) => {
          const jump = f.ts && (!f.session || f.session === session);
          return (
            <li
              key={`${f.title}-${i}`}
              className={`sd-find sd-find--${f.severity}${jump ? ' sd-find--click' : ''}`}
              {...(jump ? clickable(() => onJump(f), 'button') : {})}
            >
              <span className="sd-find__tag">{SEV_LABEL[f.severity]}</span>
              <span className="sd-find__body">
                <span className="sd-find__title">{f.title}</span>
                {f.detail && <span className="sd-find__detail">{f.detail}</span>}
              </span>
              <span className="sd-find__go">
                {jump
                  ? f.target
                    ? 'Open it ›'
                    : 'Jump to it ›'
                  : f.ts && f.session
                  ? `session ${String(f.session).slice(0, 8)}`
                  : ''}
              </span>
            </li>
          );
        })}
      </ul>
      {findings.length > limit && (
        <button type="button" className="sd-btn sd-btn--small" onClick={() => setAll(!all)}>
          {all ? 'Show fewer' : `Show all ${findings.length}`}
        </button>
      )}
    </div>
  );
}

export default React.memo(Findings);
