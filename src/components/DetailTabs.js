import React from 'react';
import LogsTab from './LogsTab';
import CaseTab from './CaseTab';
import { formatBytes, formatDuration, formatLoad, formatOffset } from '../lib/format';
import {
  ajaxLabel,
  actionLabel,
  clickIssueCounts,
  issueKind,
  humanize,
  isFailedAjax,
  loadTone,
} from '../lib/journey';
import { clickable } from '../lib/a11y';
import ClickFlags, { ClickCounts } from './ClickFlags';

const ROW_LIMIT = 300;

/** Is the error open in the side panel one of this group's occurrences? */
const isOpenGroup = (g, selected) =>
  !!selected && selected.type === 'error' && selected.item.errorMessage === g.message;

function ErrorsTab({ journey, onJumpTs, selected }) {
  const { errorGroups, maskedTotal, startedAt } = journey;
  return (
    <div className="sd-tabbody">
      {maskedTotal > 0 && (
        <div className="sd-banner">
          <b>{maskedTotal.toLocaleString()} masked errors</b> ("Script error.")
          were recorded. The browser hides the message and stack of these
          because a script is served cross-origin without CORS headers, so
          they can't be attributed to a screen or line of code. Adding{' '}
          <code>crossorigin="anonymous"</code> to the Unqork script tags would
          reveal the real errors.
        </div>
      )}
      {errorGroups.length === 0 ? (
        <div className="sd-empty">No attributable (real) errors in this session.</div>
      ) : (
        errorGroups.map((g) => (
          <details
            className={`sd-errgroup${isOpenGroup(g, selected) ? ' sd-errgroup--selected' : ''}`}
            key={g.key}
            open={isOpenGroup(g, selected) || undefined}
          >
            <summary>
              <span className="sd-errgroup__count">{g.count}×</span>
              <span className="sd-errgroup__msg">
                {g.errorClass ? `${g.errorClass}: ` : ''}
                {g.message}
              </span>
              <span className="sd-errgroup__when">
                +{formatOffset(g.first - startedAt)}
              </span>
              <button
                type="button"
                className="sd-btn sd-btn--small"
                onClick={(e) => {
                  e.preventDefault();
                  onJumpTs(g.first);
                }}
              >
                Jump to first
              </button>
            </summary>
            <div className="sd-errgroup__body">
              <div className="sd-muted">
                Screens: {g.screens.map(humanize).join(', ') || '—'} · first +
                {formatOffset(g.first - startedAt)} · last +
                {formatOffset(g.last - startedAt)}
              </div>
              <pre className="sd-stack">{g.stackTrace || 'No stack trace captured.'}</pre>
            </div>
          </details>
        ))
      )}
    </div>
  );
}

class AjaxTab extends React.Component {
  state = { onlyFailed: false };

  render() {
    const { journey, currentIndex, selected, onSelect } = this.props;
    const { onlyFailed } = this.state;
    const rows = [];
    journey.visits.forEach((v) => {
      v.ajax.forEach((a) => rows.push({ a, v }));
    });
    const shown = rows.filter(({ a }) => !onlyFailed || isFailedAjax(a.httpResponseCode));
    return (
      <div className="sd-tabbody">
        <label className="sd-check">
          <input
            type="checkbox"
            checked={onlyFailed}
            onChange={(e) => this.setState({ onlyFailed: e.target.checked })}
          />
          Only failed requests ({journey.ajaxFailed})
        </label>
        <div className="sd-muted sd-small sd-hint">
          Click a request to open its full details.
        </div>
        <div className="sd-tablewrap">
          <table className="sd-table">
            <thead>
              <tr>
                <th>Time</th>
                <th>Screen</th>
                <th>Method</th>
                <th>Request</th>
                <th>Status</th>
                <th className="sd-right">Size</th>
              </tr>
            </thead>
            <tbody>
              {shown.slice(0, ROW_LIMIT).map(({ a, v }, i) => {
                const isSel =
                  selected && selected.type === 'ajax' && selected.item.a === a;
                return (
                  <tr
                    key={i}
                    className={
                      isSel
                        ? 'sd-row--selected'
                        : v.index === currentIndex
                        ? 'sd-row--current'
                        : ''
                    }
                    {...clickable(() => onSelect({ type: 'ajax', item: { a, v }, list: shown, idx: i }))}
                  >
                    <td>+{formatOffset(a.timestamp - journey.startedAt)}</td>
                    <td>{humanize(v.screen)}</td>
                    <td>{a.httpMethod || 'GET'}</td>
                    <td className="sd-mono" title={a.requestUrl || a.groupedRequestUrl}>
                      {ajaxLabel(a)}
                    </td>
                    <td className={isFailedAjax(a.httpResponseCode) ? 'sd-bad' : 'sd-good'}>
                      {a.httpResponseCode || 'failed'}
                    </td>
                    <td className="sd-right">{formatBytes(a.responseBodySize)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {shown.length > ROW_LIMIT && (
          <div className="sd-muted sd-small">
            Showing first {ROW_LIMIT} of {shown.length} requests.
          </div>
        )}
      </div>
    );
  }
}

const ACTION_TYPES = ['all', 'click', 'focus', 'blur', 'keydown', 'scrollend', 'paste', 'copy'];

class ActionsTab extends React.Component {
  state = { type: 'all', onlyFlagged: false };

  render() {
    const { journey, currentIndex, selected, onSelect } = this.props;
    const { type, onlyFlagged } = this.state;
    const rows = [];
    journey.visits.forEach((v) => {
      v.actions.forEach((a) => rows.push({ a, v }));
    });
    const shown = rows.filter(
      ({ a }) =>
        (type === 'all' || a.action === type) &&
        (!onlyFlagged || issueKind(a))
    );
    const clickCounts = clickIssueCounts(journey.actions);
    const actionList = shown.map((r) => r.a); // the panel's Previous / Next walk the rows shown
    return (
      <div className="sd-tabbody">
        <div className="sd-filterbar">
          <span className="sd-speed">
            {ACTION_TYPES.map((t) => (
              <button
                key={t}
                type="button"
                className={`sd-btn sd-btn--small ${type === t ? 'sd-btn--on' : ''}`}
                onClick={() => this.setState({ type: t })}
              >
                {t}
              </button>
            ))}
          </span>
          <label className="sd-check">
            <input
              type="checkbox"
              checked={onlyFlagged}
              onChange={(e) => this.setState({ onlyFlagged: e.target.checked })}
            />
            Only rage / dead / error clicks ({clickCounts.total})
          </label>
          <ClickCounts counts={clickCounts} />
        </div>
        <div className="sd-tablewrap">
          <table className="sd-table">
            <thead>
              <tr>
                <th>Time</th>
                <th>Screen</th>
                <th>Action</th>
                <th>Element</th>
                <th>Flags</th>
              </tr>
            </thead>
            <tbody>
              {shown.slice(0, ROW_LIMIT).map(({ a, v }, i) => {
                const kind = issueKind(a);
                const isSel =
                  selected && selected.type === 'action' && selected.item === a;
                return (
                  <tr
                    key={i}
                    className={`${
                      isSel
                        ? 'sd-row--selected'
                        : v.index === currentIndex
                        ? 'sd-row--current'
                        : ''
                    }${kind ? ` sd-row--click sd-row--click-${kind}` : ''}`}
                    {...clickable(() => onSelect({ type: 'action', item: a, list: actionList, idx: i }))}
                  >
                    <td>+{formatOffset(a.timestamp - journey.startedAt)}</td>
                    <td>{humanize(v.screen)}</td>
                    <td>
                      {a.action}
                      {a.actionCount > 1 && ` ×${a.actionCount}`}
                    </td>
                    <td className="sd-mono">
                      {actionLabel(a)}
                      <span className="sd-muted"> {a.targetTag || a.nearestTag}</span>
                    </td>
                    <td>
                      <ClickFlags action={a} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {shown.length > ROW_LIMIT && (
          <div className="sd-muted sd-small">
            Showing first {ROW_LIMIT} of {shown.length} actions.
          </div>
        )}
      </div>
    );
  }
}

const SCREEN_COLS = [
  ['firstIndex', '#', ''],
  ['label', 'Screen', ''],
  ['visits', 'Visits', 'sd-right'],
  ['timeMs', 'Time spent', 'sd-right'],
  ['avgLoad', 'Avg load', 'sd-right'],
  ['maxLoad', 'Max load', 'sd-right'],
  ['errors', 'Real errors', 'sd-right'],
  ['masked', 'Masked', 'sd-right'],
];

const SCREEN_MODES = [
  ['tab', 'Screen + tab'],
  ['step', 'Every step'],
  ['screen', 'By screen'],
];

const visitLabel = (v) => `${humanize(v.screen)}${v.tab ? ` · ${humanize(v.tab)}` : ''}`;

/** Rows for the Screens tab at three levels of detail. */
function screenRowsFor(journey, mode) {
  if (mode === 'step') {
    // One row per visit: the journey path, step for step.
    return journey.visits.map((v) => ({
      key: v.index,
      label: visitLabel(v),
      firstIndex: v.index,
      firstT: v.t,
      visits: v.nth,
      timeMs: v.idle ? 0 : v.realDur,
      avgLoad: v.loadMs,
      maxLoad: v.loadMs,
      errors: v.errors.length,
      masked: v.masked,
      idle: v.idle,
    }));
  }
  if (mode === 'screen') {
    return journey.screenRows.map((r) => ({
      ...r,
      key: r.screen,
      label: humanize(r.screen),
    }));
  }
  // screen + tab: a screen's tabs are separate entries, revisits are merged
  const groups = {};
  journey.visits.forEach((v) => {
    const k = `${v.screen}|${v.tab}`;
    const g = (groups[k] = groups[k] || {
      key: k,
      label: visitLabel(v),
      firstIndex: v.index,
      firstT: v.t,
      visits: 0,
      timeMs: 0,
      loads: [],
      errors: 0,
      masked: 0,
    });
    g.visits += 1;
    g.timeMs += v.idle ? 0 : v.realDur;
    if (v.loadMs != null) g.loads.push(v.loadMs);
    g.errors += v.errors.length;
    g.masked += v.masked;
  });
  return Object.values(groups).map((g) => ({
    ...g,
    avgLoad: g.loads.length ? g.loads.reduce((x, y) => x + y, 0) / g.loads.length : null,
    maxLoad: g.loads.length ? Math.max(...g.loads) : null,
  }));
}

class ScreensTab extends React.Component {
  // Default: the order screens were first visited (journey order).
  state = { key: 'firstIndex', dir: 'asc', mode: 'tab' };

  setSort = (key) =>
    this.setState((s) => ({
      key,
      dir: s.key === key && s.dir === 'asc' ? 'desc' : 'asc',
    }));

  render() {
    const { journey, onJumpTs } = this.props;
    const { key, dir, mode } = this.state;
    const sign = dir === 'asc' ? 1 : -1;
    const rows = screenRowsFor(journey, mode).sort((a, b) => {
      const x = a[key] == null ? -1 : a[key];
      const y = b[key] == null ? -1 : b[key];
      if (typeof x === 'string') return x.localeCompare(y) * sign;
      return (x - y) * sign;
    });
    return (
      <div className="sd-tabbody">
        <div className="sd-filterbar">
          <span className="sd-speed">
            {SCREEN_MODES.map(([m, label]) => (
              <button
                key={m}
                type="button"
                className={`sd-btn sd-btn--small ${mode === m ? 'sd-btn--on' : ''}`}
                onClick={() => this.setState({ mode: m, key: 'firstIndex', dir: 'asc' })}
              >
                {label}
              </button>
            ))}
          </span>
          <span className="sd-muted sd-small">
            {rows.length} rows ·{' '}
            {mode === 'step'
              ? 'one row per step, matching the journey path'
              : mode === 'tab'
              ? 'each screen tab listed once; revisits are merged'
              : 'tabs and revisits merged into one row per screen'}
            . Click a row to jump to it.
          </span>
        </div>
        <div className="sd-tablewrap">
          <table className="sd-table">
            <thead>
              <tr>
                {SCREEN_COLS.map(([k, label, cls]) => (
                  <th key={k} className={cls} {...clickable(() => this.setSort(k))}>
                    {label}
                    {key === k ? (dir === 'asc' ? ' ▲' : ' ▼') : ''}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key} {...clickable(() => onJumpTs(r.firstT))}>
                  <td>{r.firstIndex + 1}</td>
                  <td>
                    {r.label}
                    {r.idle && <span className="sd-muted sd-small"> · idle</span>}
                  </td>
                  <td className="sd-right">
                    {r.visits}
                    {r.visits > 1 && <span className="sd-loopmark"> ↻</span>}
                  </td>
                  <td className="sd-right">{formatDuration(r.timeMs)}</td>
                  <td className={`sd-right sd-load--${loadTone(r.avgLoad)}`}>
                    {formatLoad(r.avgLoad)}
                  </td>
                  <td className={`sd-right sd-load--${loadTone(r.maxLoad)}`}>
                    {formatLoad(r.maxLoad)}
                  </td>
                  <td className={`sd-right ${r.errors ? 'sd-bad' : ''}`}>{r.errors}</td>
                  <td className="sd-right sd-muted">{r.masked.toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  }
}

export default class DetailTabs extends React.PureComponent {
  state = { tab: 'actions' };

  componentDidUpdate(prev) {
    // a finding was opened or the panel stepped to another kind of event: show that tab
    const { focusTab } = this.props;
    if (focusTab && focusTab !== prev.focusTab) this.setState({ tab: focusTab.tab });
  }

  render() {
    const { journey, currentIndex, onJumpTs, selected, onSelect, app, session, window, traceIds, meta, baseline, findings, caseScope, pinnedCase, cases, onPickCase, busy } =
      this.props;
    const { tab } = this.state;
    const tabs = [
      ['actions', `User actions (${journey.actionCount})`],
      ['errors', `Errors (${journey.realErrorCount})`],
      ['ajax', `AJAX requests (${journey.ajaxCount})`],
      ['logs', 'Logs'],
      [
        'screens',
        `Screens (${new Set(journey.visits.map((v) => `${v.screen}|${v.tab}`)).size})`,
      ],
      ['case', 'Case view'],
    ];
    return (
      <div className="sd-card">
        <div className="sd-tabs">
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
        {tab === 'actions' && (
          <ActionsTab
            journey={journey}
            currentIndex={currentIndex}
            selected={selected}
            onSelect={onSelect}
          />
        )}
        {tab === 'errors' && <ErrorsTab journey={journey} onJumpTs={onJumpTs} selected={selected} />}
        {tab === 'ajax' && (
          <AjaxTab
            journey={journey}
            currentIndex={currentIndex}
            selected={selected}
            onSelect={onSelect}
          />
        )}
        {tab === 'logs' && (
          <LogsTab
            journey={journey}
            app={app}
            session={session}
            window={window}
            traceIds={traceIds}
            selected={selected}
            onSelect={onSelect}
          />
        )}
        {tab === 'screens' && <ScreensTab journey={journey} onJumpTs={onJumpTs} />}
        {tab === 'case' && (
          <CaseTab
            meta={meta}
            baseline={baseline}
            sessionFindings={findings}
            journey={journey}
            app={app}
            session={session}
            window={window}
            onJumpTs={onJumpTs}
            startSessionOnly={caseScope === 'session'}
            pinnedCase={pinnedCase}
            cases={cases}
            onPickCase={onPickCase}
            busy={busy}
          />
        )}
      </div>
    );
  }
}
