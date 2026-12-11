import React from 'react';
import { PlatformStateContext, navigation } from 'nr1';
import Findings from './Findings';
import CopyButton from './CopyButton';
import CaseSummary from './CaseSummary';
import CaseEvents from './CaseEvents';
import { fetchCaseSessions, fetchCaseEvents } from '../lib/caseQueries';
import { aggregate, caseFindings, sortFindings, summaryText } from '../lib/caseAnalysis';

// New Relic returns at most about this many raw events for one query.
const EVENT_LIMIT = 2000;

/**
 * Case view tab: the customer's PageAction query, scoped to the session's case
 * over the time picker's range, shown as a case summary or the raw events.
 */
class CaseTab extends React.Component {
  state = {
    rows: null,
    error: null,
    lookup: true,
    view: 'summary',
    sessionOnly: Boolean(this.props.startSessionOnly), // opened from another session: start on this session alone
    caseGUID: '',
    caseId: '',
    bounds: null,
    sessionInfo: null, // who / when / errors per session of the case, filled in a moment after the events
  };

  componentDidMount() {
    this.load();
  }

  /** The case to show: the one selected for the page (top or this tab), else the session's latest. */
  wanted() {
    return this.props.pinnedCase || '';
  }

  componentDidUpdate(prev) {
    if (JSON.stringify(prev.timeRange) !== JSON.stringify(this.props.timeRange) || prev.pinnedCase !== this.props.pinnedCase) {
      this.setState({ rows: null, sessionInfo: null });
      this.load();
    }
  }

  /** Which cases of this session can be shown here, one chip each; the one on screen is highlighted. */
  renderPicker() {
    const { cases, onPickCase, busy } = this.props;
    if (!cases || cases.length < 2) return null;
    const shown = this.state.caseGUID;
    const wanted = this.wanted();
    const label = (c) => (c.temp ? 'Temporary ID' : c.caseId || c.caseGUID);
    return (
      <div className="sd-casepick">
        <span className="sd-casepick__title">Case</span>
        {cases.map((c) => {
          const on = c.guids.includes(wanted || shown);
          return (
            <button
              key={c.caseGUID}
              type="button"
              className={`sd-btn sd-btn--small ${on ? 'sd-btn--on' : ''}`}
              aria-pressed={on}
              disabled={busy}
              onClick={() => (!wanted || !on) && onPickCase(c.guids)}
              title={`${c.events.toLocaleString()} events`}
            >
              {label(c)}
              {c.problems && (c.problems.errors || c.problems.failedRequests || c.problems.slowLoads) ? ' ⚠' : ''}
            </button>
          );
        })}
        {!wanted && <span className="sd-muted sd-small">Showing the session's latest case. Pick a case to show only that case across the whole page.</span>}
      </div>
    );
  }

  componentWillUnmount() {
    this.gone = true;
  }

  async load() {
    const { app, session, window, timeRange } = this.props;
    const pinnedCase = this.wanted();
    this.gen = (this.gen || 0) + 1;
    const gen = this.gen;
    try {
      const res = await fetchCaseEvents({ app, session, window, timeRange, caseGUID: pinnedCase || undefined });
      if (this.gone || gen !== this.gen) return;
      this.setState({
        sessionInfo: null,
        // a stable key per row, so an open row stays open while filters change
        rows: res.rows.map((r, i) => ({ ...r, _k: i })),
        error: null,
        lookup: res.lookup,
        caseGUID: res.caseGUID,
        caseId: res.caseId,
        bounds: res.bounds,
      });
      this.loadSessionInfo(res.rows, gen);
    } catch (e) {
      if (!this.gone && gen === this.gen) this.setState({ error: e.message, rows: [] });
    }
  }

  /** Who, when and how many errors for each session shown; not essential, so a failure is ignored. */
  async loadSessionInfo(rows, gen) {
    const times = rows.map((r) => r.timestamp).filter(Boolean);
    if (!times.length) return;
    try {
      const sessionInfo = await fetchCaseSessions({
        app: this.props.app,
        sessions: rows.map((r) => r.session),
        fromMs: Math.min(...times),
        toMs: Math.max(...times),
      });
      if (!this.gone && gen === this.gen) this.setState({ sessionInfo });
    } catch (e) {
      // the table still works without the extra columns
    }
  }

  /** Open another session of this case on top of this one, in the same account and application. */
  openSession = (id) => {
    const { app } = this.props;
    const info = this.state.sessionInfo && this.state.sessionInfo[id];
    if (!info) return;
    navigation.openStackedNerdlet({
      id: 'session-detail',
      urlState: {
        appName: app.name,
        appGuid: app.guid,
        accountId: app.accountId,
        session: id,
        caseScope: 'session',
        startedAt: info.startedAt,
        endedAt: info.endedAt,
      },
    });
  };

  /** Rows in scope plus the numbers and findings built from them, recomputed only when inputs change. */
  analyse() {
    const { session, baseline } = this.props;
    const { rows, sessionOnly } = this.state;
    const c = this.cache;
    if (c && c.rows === rows && c.sessionOnly === sessionOnly && c.baseline === baseline) return c;
    const scoped = rows.filter((r) => !sessionOnly || r.session === session);
    const a = aggregate(scoped, session);
    this.cache = {
      rows,
      sessionOnly,
      baseline,
      scoped,
      a,
      findings: caseFindings({ a, baseline, session }),
    };
    return this.cache;
  }

  summary = () => {
    const { app, session, meta, journey, sessionFindings } = this.props;
    const { caseId, caseGUID } = this.state;
    const c = this.analyse();
    return summaryText({
      app,
      caseId,
      caseGUID,
      session,
      meta,
      journey,
      a: c.a,
      findings: sortFindings([...(sessionFindings || []), ...c.findings]),
      url: window.location.href,
    });
  };

  render() {
    const { journey, onJumpTs, session } = this.props;
    const { rows, error, lookup, view, sessionOnly, caseGUID, caseId, bounds, sessionInfo } = this.state;
    if (rows == null)
      return (
        <div className="sd-tabbody">
          {this.renderPicker()}
          <div className="sd-muted">Loading case view…</div>
        </div>
      );
    if (error)
      return (
        <div className="sd-tabbody">
          {this.renderPicker()}
          <div className="sd-bad">Could not load the case view: {error}</div>
        </div>
      );

    const c = this.analyse();
    const sessionCount = new Set(rows.map((r) => r.session)).size;
    const outside =
      caseGUID && bounds && (journey.startedAt < bounds.from || journey.endedAt > bounds.to);

    return (
      <div className="sd-tabbody">
        {this.renderPicker()}
        <div className="sd-muted sd-small" style={{ marginBottom: 8 }}>
          {caseGUID
            ? `Case ${caseId || ''} · ${caseGUID} · ${rows.length} events in ${sessionCount} session${
                sessionCount === 1 ? '' : 's'
              } within the selected time range`
            : 'This session has no caseGUID, so only this session is shown.'}
        </div>
        {outside && (
          <div className="sd-banner">
            The time picker doesn't fully cover this session, so some of its events may be missing.
            Widen the time range to see everything.
          </div>
        )}
        {rows.length >= EVENT_LIMIT && (
          <div className="sd-banner">
            This case has {EVENT_LIMIT.toLocaleString()} or more events, which is the most New Relic
            returns for one query, so the newest ones may be missing. Narrow the time range to see
            them.
          </div>
        )}
        {!lookup && (
          <div className="sd-banner">
            The UPX_Module_Name_Lookup join isn't available in this account, so module names come
            from the events themselves.
          </div>
        )}
        <div className="sd-filterbar">
          <span className="sd-speed">
            {[
              ['summary', 'Summary'],
              ['events', 'All events'],
            ].map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={`sd-btn sd-btn--small ${view === id ? 'sd-btn--on' : ''}`}
                onClick={() => this.setState({ view: id })}
              >
                {label}
              </button>
            ))}
          </span>
          <CopyButton
            getText={this.summary}
            title="Copies the session and case findings as plain text for a ticket or chat"
          />
        </div>
        {caseGUID && sessionCount > 1 && (
          <div className="sd-scope">
            <span className="sd-muted sd-small">Showing numbers for</span>
            <span className="sd-speed">
              <button
                type="button"
                className={`sd-btn sd-btn--small ${!sessionOnly ? 'sd-btn--on' : ''}`}
                onClick={() => this.setState({ sessionOnly: false })}
              >
                The whole case ({sessionCount} sessions)
              </button>
              <button
                type="button"
                className={`sd-btn sd-btn--small ${sessionOnly ? 'sd-btn--on' : ''}`}
                onClick={() => this.setState({ sessionOnly: true })}
              >
                Only session {String(session).slice(0, 8)}
              </button>
            </span>
            <span className="sd-muted sd-small">
              {sessionOnly
                ? 'Everything below counts this session alone.'
                : 'The tiles, screens and slowest loads below add up every session of the case, so they are the same whichever session you opened. The journey above is only this session.'}
            </span>
          </div>
        )}
        {view === 'summary' ? (
          <>
            <CaseSummary
              findings={
              <Findings
                title="What stands out in this case"
                findings={c.findings}
                session={session}
                onJump={(f) => onJumpTs(f.ts)}
                okText="Nothing unusual in the rest of the case (other sessions, requests, DocuSign)."
              />
              }
              a={c.a}
              baseline={this.props.baseline}
              session={session}
              onJumpTs={onJumpTs}
              sessionInfo={sessionInfo}
              onOpenSession={this.openSession}
            />
          </>
        ) : (
          <CaseEvents
            rows={c.scoped}
            session={session}
            journey={journey}
            onJumpTs={onJumpTs}
            caseGUID={caseGUID}
          />
        )}
      </div>
    );
  }
}

export default function CaseTabWithTime(props) {
  return (
    <PlatformStateContext.Consumer>
      {({ timeRange }) => <CaseTab {...props} timeRange={timeRange} />}
    </PlatformStateContext.Consumer>
  );
}
