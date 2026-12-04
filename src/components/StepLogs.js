import React from 'react';
import { fetchStepLogs, levelKey, logKey } from '../lib/logQueries';
import { formatOffset } from '../lib/format';

const LEVELS = [
  ['WARN+ERROR', 'Warn + Error'],
  ['ERROR', 'Error'],
  ['WARN', 'Warn'],
  ['ALL', 'All'],
];

/**
 * Logs that happened during one step. Mounted per step (keyed by the visit),
 * and fetches after a short delay so scrubbing/playing doesn't fire a query
 * for every step that flies past.
 */
export default class StepLogs extends React.Component {
  state = { level: 'WARN+ERROR', rows: [], byLevel: null, loading: true, error: null };

  componentDidMount() {
    this.schedule();
  }

  componentWillUnmount() {
    this.gone = true;
    clearTimeout(this.timer);
  }

  schedule() {
    clearTimeout(this.timer);
    this.setState({ loading: true, error: null });
    this.timer = setTimeout(() => this.load(), 350);
  }

  async load() {
    const { app, session, traceIds, window, visit } = this.props;
    const { level } = this.state;
    const req = (this.req = (this.req || 0) + 1);
    try {
      const { rows, byLevel } = await fetchStepLogs({
        app,
        session,
        traceIds,
        window,
        fromMs: visit.t,
        toMs: visit.end + 1,
        level,
      });
      if (!this.gone && req === this.req) this.setState({ rows, byLevel, loading: false });
    } catch (e) {
      if (!this.gone && req === this.req) this.setState({ error: e.message, loading: false });
    }
  }

  setLevel = (level) => this.setState({ level }, () => this.schedule());

  render() {
    const { onSelect, realNow, startedAt, selected } = this.props;
    const { level, rows, byLevel, loading, error } = this.state;
    const total = byLevel ? byLevel.ERROR + byLevel.WARN + byLevel.INFO + byLevel.OTHER : null;
    return (
      <div>
        <div className="sd-steplogs__bar">
          <span className="sd-speed">
            {LEVELS.map(([key, label]) => (
              <button
                key={key}
                type="button"
                className={`sd-btn sd-btn--small ${level === key ? 'sd-btn--on' : ''}`}
                onClick={() => this.setLevel(key)}
              >
                {label}
              </button>
            ))}
          </span>
          {byLevel && (
            <span className="sd-muted sd-small">
              {total.toLocaleString()} logs in this step ·{' '}
              <span className="sd-bad">{byLevel.ERROR.toLocaleString()} error</span> ·{' '}
              <span className="sd-lvl--warn">{byLevel.WARN.toLocaleString()} warn</span> ·{' '}
              {byLevel.INFO.toLocaleString()} info
            </span>
          )}
        </div>
        {error && <div className="sd-bad sd-small sd-steplogs__msg">{error}</div>}
        {loading && <div className="sd-muted sd-small sd-steplogs__msg">Loading logs…</div>}
        {!loading && !error && !rows.length && (
          <div className="sd-empty">No logs match in this step.</div>
        )}
        <div className="sd-list">
          {rows.map((l, i) => (
            <button
              key={`${logKey(l)}#${i}`}
              type="button"
              className={`sd-recent__row ${l.timestamp > realNow ? 'sd-recent__row--future' : ''}${
                selected && selected.type === 'log' && logKey(selected.item) === logKey(l)
                  ? ' sd-recent__row--selected'
                  : ''
              }`}
              onClick={() => onSelect({ type: 'log', item: l, list: rows, idx: i })}
            >
              <span className="sd-recent__t">+{formatOffset(l.timestamp - startedAt)}</span>
              <span className={`sd-recent__a sd-lvl sd-lvl--${levelKey(l.level)}`}>
                {l.level}
              </span>
              <span className="sd-mono sd-recent__url">{l.message}</span>
            </button>
          ))}
        </div>
        {!loading && rows.length >= 200 && (
          <div className="sd-muted sd-small sd-recent__more">
            Showing the first 200 — open the Logs tab below to search the whole session.
          </div>
        )}
      </div>
    );
  }
}
