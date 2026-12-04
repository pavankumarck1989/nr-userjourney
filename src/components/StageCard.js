import React from 'react';
import {
  formatBytes,
  formatClock,
  formatDuration,
  formatLoad,
  formatOffset,
} from '../lib/format';
import {
  issueKind,
  actionLabel,
  ajaxLabel,
  humanize,
  isFailedAjax,
  loadTone,
  shortModule,
} from '../lib/journey';

import StepLogs from './StepLogs';
import ClickFlags from './ClickFlags';

const AJAX_LIMIT = 40;

function Metric({ label, value, total, tone }) {
  return (
    <div className={`sd-metric ${tone ? `sd-metric--${tone}` : ''}`}>
      <div className="sd-metric__value">
        {value}
        {total != null && <span className="sd-metric__of"> / {total}</span>}
      </div>
      <div className="sd-metric__label">{label}</div>
    </div>
  );
}

/**
 * "Stage": the current screen of the journey at the playhead. Counts only
 * include events that already happened at `realNow`, so they tick up while
 * playing. AJAX calls, errors and actions live in tabs under the metrics.
 */
export default class StageCard extends React.Component {
  state = { tab: null }; // null = pick a sensible default per screen

  componentDidUpdate(prev) {
    const { focusTab } = this.props;
    if (focusTab && focusTab !== prev.focusTab) this.setState({ tab: focusTab.tab });
  }

  defaultTab() {
    const { visit } = this.props;
    if (visit.errors.length || visit.masked) return 'errors';
    if (visit.ajax.length) return 'ajax';
    return 'actions';
  }

  renderAjax(visit, realNow, startedAt) {
    const { onSelect, selected } = this.props;
    if (!visit.ajax.length) return <div className="sd-empty">No AJAX calls on this screen.</div>;
    // the panel's Previous / Next walk this same list
    const list = visit.ajax.map((a) => ({ a, v: visit }));
    return (
      <div className="sd-list">
        {visit.ajax.slice(0, AJAX_LIMIT).map((a, i) => {
          const bad = isFailedAjax(a.httpResponseCode);
          const isSel = selected && selected.type === 'ajax' && selected.item.a === a;
          return (
            <button
              key={i}
              type="button"
              className={`sd-recent__row ${a.timestamp > realNow ? 'sd-recent__row--future' : ''}${
                isSel ? ' sd-recent__row--selected' : ''
              }`}
              onClick={() => onSelect({ type: 'ajax', item: list[i], list, idx: i })}
              title={a.requestUrl || a.groupedRequestUrl}
            >
              <span className="sd-recent__t">+{formatOffset(a.timestamp - startedAt)}</span>
              <span className="sd-recent__a">{a.httpMethod || 'GET'}</span>
              <span className="sd-mono sd-recent__url">{ajaxLabel(a)}</span>
              <span className={bad ? 'sd-bad' : 'sd-good'}>{a.httpResponseCode || 'failed'}</span>
              <span className="sd-muted sd-small sd-recent__size">
                {formatBytes(a.responseBodySize)}
              </span>
            </button>
          );
        })}
        {visit.ajax.length > AJAX_LIMIT && (
          <div className="sd-muted sd-small sd-recent__more">
            + {visit.ajax.length - AJAX_LIMIT} more — see the AJAX requests tab below
          </div>
        )}
      </div>
    );
  }

  renderErrors(visit, realNow, startedAt) {
    const { onSelect, selected } = this.props;
    if (!visit.errors.length && !visit.masked) {
      return <div className="sd-empty">No errors on this screen.</div>;
    }
    return (
      <div className="sd-list">
        {visit.errors.map((e, i) => (
          <button
            key={i}
            type="button"
            className={`sd-recent__row ${e.timestamp > realNow ? 'sd-recent__row--future' : ''}${
              selected && selected.type === 'error' && selected.item === e
                ? ' sd-recent__row--selected'
                : ''
            }`}
            onClick={() => onSelect({ type: 'error', item: e, list: visit.errors, idx: i })}
          >
            <span className="sd-recent__t">+{formatOffset(e.timestamp - startedAt)}</span>
            <span className="sd-recent__a sd-bad">error</span>
            <span className="sd-recent__url">
              {e.errorClass ? `${e.errorClass}: ` : ''}
              {e.errorMessage}
            </span>
          </button>
        ))}
        {visit.maskedEvents.map((m, i) => (
          <div
            key={`m${i}`}
            className={`sd-recent__row sd-recent__row--static ${
              m.ts > realNow ? 'sd-recent__row--future' : ''
            }`}
          >
            <span className="sd-recent__t">+{formatOffset(m.ts - startedAt)}</span>
            <span className="sd-recent__a sd-muted">masked</span>
            <span className="sd-recent__url sd-muted">
              {m.count > 1 ? `${m.count}× ` : ''}"Script error." — message hidden by the
              browser (cross-origin script)
            </span>
          </div>
        ))}
      </div>
    );
  }

  renderActions(visit, realNow, startedAt) {
    const { onSelect, selected } = this.props;
    if (!visit.actions.length) {
      return <div className="sd-empty">No user actions on this screen.</div>;
    }
    return (
      <div className="sd-list">
        {visit.actions.map((a, i) => (
          <button
            key={i}
            type="button"
            className={`sd-recent__row ${a.timestamp > realNow ? 'sd-recent__row--future' : ''}${
              issueKind(a) ? ` sd-recent__row--click-${issueKind(a)}` : ''
            }${
              selected && selected.type === 'action' && selected.item === a
                ? ' sd-recent__row--selected'
                : ''
            }`}
            onClick={() => onSelect({ type: 'action', item: a, list: visit.actions, idx: i })}
          >
            <span className="sd-recent__t">+{formatOffset(a.timestamp - startedAt)}</span>
            <span className="sd-recent__a">{a.action}</span>
            <span className="sd-mono sd-recent__url">{actionLabel(a)}</span>
            <ClickFlags action={a} />
          </button>
        ))}
      </div>
    );
  }

  render() {
    const { visit, allVisits, realNow, startedAt, onSelect, app, session, window, traceIds } =
      this.props;
    if (!visit) return null;

    const tab = this.state.tab || this.defaultTab();
    const errorsNow = visit.errors.filter((e) => e.timestamp <= realNow);
    const ajaxNow = visit.ajax.filter((a) => a.timestamp <= realNow);
    const actionsNow = visit.actions.filter((a) => a.timestamp <= realNow);
    const failedNow = ajaxNow.filter((a) => isFailedAjax(a.httpResponseCode));
    const inVisit = Math.max(0, Math.min(realNow, visit.end) - visit.t);
    const maskedNow = visit.realDur
      ? Math.round(visit.masked * Math.min(1, inVisit / visit.realDur))
      : visit.masked;

    const tabs = [
      ['ajax', `AJAX calls (${visit.ajax.length})`],
      [
        'errors',
        `Errors (${visit.errors.length}${visit.masked ? ` + ${visit.masked} masked` : ''})`,
      ],
      ['actions', `User actions (${visit.actions.length})`],
      ['logs', 'Logs'],
    ];

    return (
      <div className={`sd-stage ${errorsNow.length ? 'sd-stage--error' : ''}`}>
        <div className="sd-stage__top">
          <div className="sd-stage__step">
            Step {visit.index + 1} of {allVisits.length}
            {visit.journey && <span className="sd-chip sd-chip--journey">{visit.journey}</span>}
            {visit.nth > 1 && <span className="sd-chip sd-chip--loop">↻ Visit #{visit.nth}</span>}
            {visit.idle && <span className="sd-chip sd-chip--idle">⏸ Idle</span>}
          </div>
          <div className="sd-stage__clock">
            {formatClock(realNow)} · +{formatOffset(realNow - startedAt)}
          </div>
        </div>

        <div className="sd-stage__title">{humanize(visit.screen)}</div>
        <div className="sd-stage__module">
          {shortModule(visit.module)}
          {visit.tab && (
            <span className="sd-tab">
              Tab:{' '}
              {visit.tabModule && !visit.tabModule.startsWith('UPX')
                ? visit.tabModule
                : humanize(visit.tab)}
            </span>
          )}
        </div>

        {visit.idle && (
          <div className="sd-idle">
            No activity for {formatDuration(visit.realDur)} on this screen (playback skips ahead).
          </div>
        )}

        <div className="sd-metrics">
          <Metric label="Screen load" value={formatLoad(visit.loadMs)} tone={loadTone(visit.loadMs)} />
          <Metric
            label="Time on screen"
            value={visit.idle ? '—' : formatDuration(visit.realDur)}
          />
          <Metric
            label={`AJAX calls so far / total${failedNow.length ? ` (${failedNow.length} failed)` : ''}`}
            value={ajaxNow.length}
            total={visit.ajax.length}
          />
          <Metric
            label="User actions so far / total"
            value={actionsNow.length}
            total={visit.actions.length}
          />
          <Metric
            label="Real errors so far / total"
            value={errorsNow.length}
            total={visit.errors.length}
            tone={errorsNow.length ? 'bad' : undefined}
          />
          <Metric
            label="Masked errors so far / total"
            value={maskedNow.toLocaleString()}
            total={visit.masked.toLocaleString()}
            tone="muted"
          />
        </div>

        <div className="sd-stagetabs">
          <div className="sd-tabs sd-tabs--inner">
            {tabs.map(([key, label]) => (
              <button
                key={key}
                type="button"
                className={`sd-tabbtn ${tab === key ? 'sd-tabbtn--on' : ''}`}
                onClick={() => this.setState({ tab: key })}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="sd-stagetabs__body">
            {tab === 'ajax' && this.renderAjax(visit, realNow, startedAt)}
            {tab === 'errors' && this.renderErrors(visit, realNow, startedAt)}
            {tab === 'actions' && this.renderActions(visit, realNow, startedAt)}
            {tab === 'logs' && (
              <StepLogs
                key={visit.index}
                visit={visit}
                app={app}
                session={session}
                window={window}
                traceIds={traceIds}
                realNow={realNow}
                startedAt={startedAt}
                onSelect={onSelect}
                selected={this.props.selected}
              />
            )}
          </div>
        </div>
      </div>
    );
  }
}
