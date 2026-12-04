import React from 'react';
import { fetchLogCounts, fetchLogs, levelKey, logKey, mergeLogPage } from '../lib/logQueries';
import { formatOffset } from '../lib/format';
import { humanize } from '../lib/journey';
import { clickable } from '../lib/a11y';

const LEVELS = [
  ['WARN+ERROR', 'Warn + Error'],
  ['ERROR', 'Error'],
  ['WARN', 'Warn'],
  ['INFO', 'Info'],
  ['ALL', 'All'],
];

export default class LogsTab extends React.Component {
  state = {
    counts: null,
    level: 'WARN+ERROR',
    text: '',
    appliedText: '',
    logs: [],
    loading: false,
    done: false,
    error: null,
  };

  componentDidMount() {
    this.loadCounts();
    this.reset();
  }

  componentWillUnmount() {
    this.gone = true;
  }

  base() {
    const { app, session, window, traceIds } = this.props;
    return { app, session, window, traceIds };
  }

  async loadCounts() {
    try {
      const counts = await fetchLogCounts(this.base());
      if (!this.gone) this.setState({ counts });
    } catch (e) {
      if (!this.gone) this.setState({ error: e.message });
    }
  }

  reset = () => {
    this.generation = (this.generation || 0) + 1;
    this.skipSameMs = false;
    this.setState({ logs: [], done: false, error: null }, () => this.loadMore());
  };

  loadMore = async () => {
    const gen = this.generation;
    const { logs, level, appliedText, loading, done } = this.state;
    if (loading || done) return;
    this.setState({ loading: true });
    try {
      const last = logs[logs.length - 1];
      const rows = await fetchLogs({
        ...this.base(),
        level,
        text: appliedText,
        afterTs: last ? last.timestamp + (this.skipSameMs ? 1 : 0) : undefined,
      });
      if (this.gone || gen !== this.generation) return;
      const page = mergeLogPage(logs, rows);
      this.skipSameMs = page.stuck;
      this.setState({ logs: page.logs, loading: false, done: page.done });
    } catch (e) {
      if (!this.gone) this.setState({ error: e.message, loading: false });
    }
  };

  setLevel = (level) => this.setState({ level }, this.reset);

  applySearch = () => this.setState((s) => ({ appliedText: s.text.trim() }), this.reset);

  render() {
    const { journey, selected, onSelect } = this.props;
    const { counts, level, text, logs, loading, done, error } = this.state;
    const total = counts ? counts.ERROR + counts.WARN + counts.INFO + counts.OTHER : null;
    return (
      <div className="sd-tabbody">
        <div className="sd-filterbar">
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
          <span className="sd-search">
            <input
              className="sd-input"
              placeholder="Search message…"
              value={text}
              onChange={(e) => this.setState({ text: e.target.value })}
              onKeyDown={(e) => e.key === 'Enter' && this.applySearch()}
            />
            <button type="button" className="sd-btn sd-btn--small" onClick={this.applySearch}>
              Search
            </button>
          </span>
        </div>
        {counts && (
          <div className="sd-muted sd-small sd-hint">
            {total.toLocaleString()} logs in this session ·{' '}
            <span className="sd-bad">{counts.ERROR.toLocaleString()} error</span> ·{' '}
            <span className="sd-lvl--warn">{counts.WARN.toLocaleString()} warn</span> ·{' '}
            {counts.INFO.toLocaleString()} info. Click a log for full details.
          </div>
        )}
        {error && <div className="sd-bad sd-small">{error}</div>}
        <div className="sd-tablewrap">
          <table className="sd-table">
            <thead>
              <tr>
                <th style={{ width: 70 }}>Time</th>
                <th style={{ width: 80 }}>Level</th>
                <th style={{ width: 170 }}>Screen</th>
                <th>Message</th>
              </tr>
            </thead>
            <tbody>
              {logs.map((l, i) => {
                const v = journey.visits[journey.visitIndexAt(l.timestamp)];
                const lvl = levelKey(l.level);
                const isSel =
                  selected && selected.type === 'log' && logKey(selected.item) === logKey(l);
                return (
                  <tr
                    key={`${logKey(l)}#${i}`}
                    className={isSel ? 'sd-row--selected' : ''}
                    {...clickable(() => onSelect({ type: 'log', item: l, list: logs, idx: i }))}
                  >
                    <td>+{formatOffset(l.timestamp - journey.startedAt)}</td>
                    <td className={`sd-lvl sd-lvl--${lvl}`}>{l.level}</td>
                    <td>{v ? humanize(v.screen) : ''}</td>
                    <td className="sd-mono sd-logmsg">{l.message}</td>
                  </tr>
                );
              })}
              {!logs.length && !loading && (
                <tr>
                  <td colSpan={4} className="sd-muted">
                    No logs match.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="sd-logfoot">
          <span className="sd-muted sd-small">{logs.length.toLocaleString()} loaded</span>
          {loading && <span className="sd-muted sd-small"> · loading…</span>}
          {!done && !loading && logs.length > 0 && (
            <button type="button" className="sd-btn sd-btn--small" onClick={this.loadMore}>
              Load more
            </button>
          )}
        </div>
      </div>
    );
  }
}
