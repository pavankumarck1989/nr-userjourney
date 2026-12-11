import React from 'react';
import { formatDuration, formatStart } from '../lib/format';
import StatTile from './StatTile';
import CaseStatus from './CaseStatus';
import { roleKind } from '../lib/roles';

const roleClass = (role) => (roleKind(role) ? `sd-chip--${roleKind(role)}` : '');

function SessionHeader({ meta, journey, session, account, byPageLoads, cases }) {
  const place = [meta.city, meta.country].filter(Boolean).join(', ');
  return (
    <div className="sd-header">
      <div className="sd-header__who">
        <div className="sd-header__user">{meta.userId || 'Unknown user'}</div>
        <div className="sd-header__line">
          {meta.userRole && (
            <span className={`sd-chip ${roleClass(meta.userRole)}`}>
              {meta.userRole}
            </span>
          )}
          {/* several cases are listed with their numbers and state in the case table below, so not repeated here */}
          {!(cases && cases.length > 1) && (meta.caseId || (cases && cases.length === 1 && cases[0].caseId)) && (
            <span className="sd-chip sd-chip--case">{meta.caseId || cases[0].caseId}</span>
          )}
          {cases && cases.length === 1 && <CaseStatus c={cases[0]} />}
          {account && <span className="sd-chip">{account}</span>}
          <span className="sd-muted">{formatStart(journey.startedAt)}</span>
        </div>
        <div className="sd-header__line sd-muted">
          {[meta.device, meta.browser, meta.os, place].filter(Boolean).join(' · ')}
        </div>
        <div className="sd-header__line sd-muted sd-small">Session {session}</div>
      </div>
      <div className="sd-stats">
        <StatTile
          label="Active time"
          value={formatDuration(journey.activeMs)}
          sub={`${formatDuration(journey.endedAt - journey.startedAt)} total · ${formatDuration(journey.idleMs)} idle`}
        />
        <StatTile
          label={byPageLoads ? 'Page loads' : 'Screen visits'}
          value={byPageLoads ? journey.visits.filter((v) => v.screen !== 'sessionStart').length : journey.visits.length}
          sub={`${journey.loops} revisit${journey.loops === 1 ? '' : 's'}`}
          tone={journey.loops > 5 ? 'warn' : undefined}
        />
        <StatTile
          label="Real errors"
          value={journey.realErrorCount}
          sub={`${journey.maskedTotal.toLocaleString()} masked`}
          tone={journey.realErrorCount ? 'bad' : undefined}
        />
        <StatTile
          label="User actions"
          value={journey.actionCount.toLocaleString()}
          sub={`${journey.rageClicks} rage · ${journey.deadClicks} dead · ${journey.errorClicks} error clicks`}
          tone={journey.rageClicks + journey.deadClicks + journey.errorClicks ? 'warn' : undefined}
        />
        <StatTile
          label="AJAX calls"
          value={journey.ajaxCount}
          sub={`${journey.ajaxFailed} failed`}
          tone={journey.ajaxFailed ? 'bad' : undefined}
        />
      </div>
    </div>
  );
}

export default React.memo(SessionHeader);
