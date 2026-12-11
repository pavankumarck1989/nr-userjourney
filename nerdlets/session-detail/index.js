import React from 'react';
import ThemeScope from '../../src/components/ThemeScope';
import { NerdletStateContext, Spinner } from 'nr1';

import { isAccountId, isAppName, isEntityGuid, isSessionId, toEpochMs } from '../../src/lib/validate';
import { ACCOUNT_LIST, accountName } from '../../src/lib/config';
import { fetchSessionDetail } from '../../src/lib/sessionQueries';
import { fetchBaseline, fetchSessionCases } from '../../src/lib/caseQueries';
import { sessionFindings, summaryText } from '../../src/lib/caseAnalysis';
import { buildJourney, selectionTime } from '../../src/lib/journey';
import { revealSelected } from '../../src/lib/reveal';
import SessionHeader from '../../src/components/SessionHeader';
import StageCard from '../../src/components/StageCard';
import FlowMap from '../../src/components/FlowMap';
import Scrubber from '../../src/components/Scrubber';
import DetailTabs from '../../src/components/DetailTabs';
import DetailPanel from '../../src/components/DetailPanel';
import Findings from '../../src/components/Findings';
import SessionTimeline from '../../src/components/SessionTimeline';
import CaseFilter from '../../src/components/CaseFilter';

const TICK_MS = 100;

// What the steps were built from, when the application sends no navigationLog events
const STEP_SOURCE_NOTE = {
  screenArrival:
    'This application does not send navigationLog events, so each step here is a screen arrival (upxScreenArrival) recorded for the session.',
  browserInteraction:
    'This application does not send navigationLog events, so each step here is a page load or route change recorded by the browser agent. Screen names come from the page URL.',
  pageView:
    'This application does not send navigationLog events, so each step here is a page view recorded by the browser agent. Screen names come from the page URL.',
  none: 'This application sends no screen data, so the whole session is shown as one step. Errors, AJAX calls, user actions and logs are all still listed.',
};

// which step-card tab shows each kind of event
const STEP_TAB = { error: 'errors', action: 'actions', ajax: 'ajax', log: 'logs' };

class SessionDetail extends React.Component {
  state = {
    loading: true,
    error: null,
    data: null,
    journey: null,
    baseline: null,
    findings: [],
    pos: 0,
    focusTab: null,
    playing: false,
    speed: 4,
    selected: null,
    caseOptions: [], // every case this session worked on
    selectedCases: [], // the ones ticked in the case filter; none means the whole session
    reloading: false,
    caseError: '',
  };

  timer = null;

  /** The application this session belongs to (passed from the Overview). */
  app() {
    if (!this.appObj) {
      const { appName, appGuid, accountId } = this.props;
      // an older link has no account: use the first configured one; a link naming an account that
      // is not configured gets none, and the page says so
      const account = accountId == null ? (ACCOUNT_LIST[0] || {}).id : isAccountId(accountId) ? Number(accountId) : 0;
      this.appObj = {
        name: isAppName(appName) ? appName : '',
        guid: isEntityGuid(appGuid) ? appGuid : '',
        accountId: account || 0,
      };
    }
    return this.appObj;
  }

  componentDidMount() {
    this.load();
  }

  componentDidUpdate(prevProps, prevState) {
    // the open event (or the tab to show) changed: make sure its highlighted row is on screen
    if (prevState.selected !== this.state.selected || prevState.focusTab !== this.state.focusTab) {
      clearTimeout(this.revealTimer);
      this.revealTimer = setTimeout(() => revealSelected(), 60);
    }
  }

  componentWillUnmount() {
    this.stop();
    clearTimeout(this.revealTimer);
    this.unmounted = true;
  }

  async load() {
    const { session, startedAt, endedAt } = this.props;
    if (!isSessionId(session)) {
      this.setState({ error: 'This link does not contain a valid session id.', loading: false });
      return;
    }
    if (!this.app().name) {
      this.setState({ error: 'This link does not name a valid application.', loading: false });
      return;
    }
    if (!this.app().accountId) {
      this.setState({
        error: 'This link refers to an account that is not set up in this app (see ACCOUNTS in src/lib/config.js).',
        loading: false,
      });
      return;
    }
    try {
      // "normal" load times are only used to flag slow screens, so never let them block the page
      const [data, baseline] = await Promise.all([
        fetchSessionDetail({
          app: this.app(),
          session,
          startedAt: toEpochMs(startedAt),
          endedAt: toEpochMs(endedAt),
        }),
        fetchBaseline({ app: this.app() }).catch(() => null),
      ]);
      if (this.unmounted) return;
      const journey = buildJourney(data);
      const findings = sessionFindings({ journey, baseline, session });
      this.setState({ data, journey, baseline, findings, loading: false });
      this.loadCaseOptions(data.window);
    } catch (e) {
      if (!this.unmounted) this.setState({ error: e.message, loading: false });
    }
  }

  /** The cases this session worked on, for the case filter; not essential, so a failure just hides it. */
  async loadCaseOptions(window) {
    try {
      const caseOptions = await fetchSessionCases({ app: this.app(), session: this.props.session, window });
      if (!this.unmounted) this.setState({ caseOptions });
    } catch (e) {
      // the page works without the filter
    }
  }

  /** Reload the whole page (journey, findings, tabs) for the ticked cases; none ticked means the whole session. */
  selectCases = async (selectedCases) => {
    const { session, startedAt, endedAt } = this.props;
    this.caseGen = (this.caseGen || 0) + 1;
    const gen = this.caseGen;
    this.stop();
    const previous = this.state.selectedCases;
    this.setState({ selectedCases, reloading: true, playing: false, caseError: '' });
    try {
      const data = await fetchSessionDetail({
        app: this.app(),
        session,
        startedAt: toEpochMs(startedAt),
        endedAt: toEpochMs(endedAt),
        caseGUIDs: selectedCases,
      });
      if (this.unmounted || gen !== this.caseGen) return;
      const journey = buildJourney(data);
      const findings = sessionFindings({ journey, baseline: this.state.baseline, session });
      this.setState({ data, journey, findings, pos: 0, selected: null, focusTab: null, reloading: false });
    } catch (e) {
      // keep the page as it was and undo the tick, instead of replacing everything with an error
      if (!this.unmounted && gen === this.caseGen) {
        this.setState({
          selectedCases: previous,
          reloading: false,
          caseError: `Could not load the selected case${selectedCases.length === 1 ? '' : 's'}: ${e.message}`,
        });
      }
    }
  };

  // ---- playback -------------------------------------------------------
  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  play = () => {
    const { journey, pos } = this.state;
    if (!journey.visits.length) return;
    if (pos >= journey.totalVirtual) this.setState({ pos: 0 });
    this.stop();
    this.timer = setInterval(() => {
      this.setState((s) => {
        const next = s.pos + TICK_MS * s.speed;
        if (next >= s.journey.totalVirtual) {
          this.stop();
          return { pos: s.journey.totalVirtual, playing: false };
        }
        return { pos: next };
      });
    }, TICK_MS);
    this.setState({ playing: true });
  };

  pause = () => {
    this.stop();
    this.setState({ playing: false });
  };

  toggle = () => (this.state.playing ? this.pause() : this.play());

  seek = (pos) => this.setState({ pos });

  select = (selected) => this.setState({ selected });

  closePanel = () => this.setState({ selected: null });

  jumpToVisit = (visit) => this.setState({ pos: visit.vStart });

  /** A finding was clicked: stop, go to its moment and open the exact event behind it. */
  openFinding = (f) => {
    this.pause();
    this.jumpToTs(f.ts);
    const t = f.target;
    if (t && t.item) {
      this.select({ type: t.type, item: t.item, list: t.list, idx: t.idx });
      this.focusStep(t.type);
    }
  };

  /** Ask the step card and the bottom tabs to show the tab for this kind of event. */
  focusStep = (type) => {
    if (!STEP_TAB[type]) return;
    this.setState((st) => ({
      focusTab: { tab: STEP_TAB[type], n: (st.focusTab ? st.focusTab.n : 0) + 1 },
    }));
  };

  /** The panel opened another event (Previous / Next, or one near this moment): go there too. */
  followSelect = (sel) => {
    this.pause();
    this.select(sel);
    const ts = selectionTime(sel);
    if (ts) this.jumpToTs(ts);
    this.focusStep(sel.type);
  };

  jumpToTs = (ts) => {
    const { journey } = this.state;
    this.setState({ pos: journey.toVirtual(ts) });
  };

  step = (dir) => {
    const { journey } = this.state;
    const cur = this.currentIndex();
    const target = Math.min(Math.max(cur + dir, 0), journey.visits.length - 1);
    this.setState({ pos: journey.visits[target].vStart });
  };

  currentIndex() {
    const { journey, pos } = this.state;
    let idx = 0;
    journey.visits.forEach((v, i) => {
      if (v.vStart <= pos) idx = i;
    });
    return idx;
  }

  /** Plain-text hand-off for a ticket: who, when, and what stands out. */
  summary = () => {
    const { data, journey, findings, caseOptions, selectedCases } = this.state;
    const shown = caseOptions.filter((c) => c.guids.some((g) => selectedCases.includes(g)));
    return summaryText({
      app: this.app(),
      casesShown: shown.length ? shown.map((c) => c.caseId || c.caseGUID) : null,
      session: this.props.session,
      meta: data.meta,
      journey,
      findings,
      url: window.location.href,
    });
  };

  // ---- render ---------------------------------------------------------
  renderPlayer() {
    const { data, journey, pos, playing, speed } = this.state;
    if (!journey.visits.length) {
      return (
        <div className="sd-card sd-empty">
          This session has no screen navigation data (<code>navigationLog</code>),
          so there is no screen flow to play. Errors and AJAX calls are still
          available below.
        </div>
      );
    }
    const idx = this.currentIndex();
    const visit = journey.visits[idx];
    const loads = journey.visits.filter((v) => v.screen !== 'sessionStart');
    const samePage = new Set(loads.map((v) => v.screen)).size === 1 && loads.length > 1;
    const stepNote =
      STEP_SOURCE_NOTE[data.navSource] &&
      `${STEP_SOURCE_NOTE[data.navSource]}${
        samePage ? ` All ${loads.length} steps are loads of the same page, so the user reloaded it ${loads.length - 1} times.` : ''
      }`;
    const realNow = journey.toReal(pos);
    return (
      <>
        {stepNote && <div className="sd-banner">{stepNote}</div>}
        <SessionTimeline journey={journey} realNow={realNow} onJumpTs={this.jumpToTs} onOpen={this.openFinding} />
        <div className="sd-card" data-sd="player">
          <StageCard
            visit={visit}
            allVisits={journey.visits}
            focusTab={this.state.focusTab}
            selected={this.state.selected}
            realNow={realNow}
            startedAt={journey.startedAt}
            onSelect={this.select}
            app={this.app()}
            session={this.props.session}
            window={data.window}
            traceIds={data.meta.traceIds}
          />
          <Scrubber
            journey={journey}
            pos={pos}
            playing={playing}
            speed={speed}
            onSeek={this.seek}
            onToggle={this.toggle}
            onSpeed={(s) => this.setState({ speed: s })}
            onStep={this.step}
          />
        </div>
        <div className="sd-card sd-card--pad">
          <div className="sd-section">Journey path</div>
          <FlowMap
            visits={journey.visits}
            currentIndex={idx}
            onJump={this.jumpToVisit}
            journey={journey}
            pos={pos}
            stepsAreLoads={!['navigationLog', 'screenArrival'].includes(this.state.data.navSource)}
          />
        </div>
      </>
    );
  }

  render() {
    const { loading, error, data, journey } = this.state;
    if (loading) return <Spinner />;
    if (error) {
      return <div className="sd-page sd-bad">Could not load session: {error}</div>;
    }
    const truncated = Object.values(data.truncated).some(Boolean);
    const { selected } = this.state;
    return (
      <div className="sd-page">
        <div className="sd-layout">
          <div className="sd-main">
            <SessionHeader
              meta={data.meta}
              journey={journey}
              session={this.props.session}
              account={ACCOUNT_LIST.length > 1 ? accountName(this.app().accountId) : null}
              byPageLoads={data.navSource === 'browserInteraction' || data.navSource === 'pageView'}
              cases={this.state.caseOptions}
            />
            <CaseFilter
              cases={this.state.caseOptions}
              selected={this.state.selectedCases}
              onChange={this.selectCases}
              busy={this.state.reloading}
            />
            {this.state.caseError && <div className="sd-banner sd-bad">{this.state.caseError}</div>}
            <div className={this.state.reloading ? 'sd-reloading' : undefined}>
            {truncated && (
              <div className="sd-banner">
                This session has more than 2,000 events of one type; only the
                first 2,000 are shown.
              </div>
            )}
            <Findings
              findings={this.state.findings}
              session={this.props.session}
              onJump={this.openFinding}
              okText="Nothing stands out: no errors, failed requests, stuck loops or unusually slow screens in this session."
              getSummary={this.summary}
            />
            {this.renderPlayer()}
            <DetailTabs
              meta={data.meta}
              focusTab={this.state.focusTab}
              baseline={this.state.baseline}
              findings={this.state.findings}
              journey={journey}
              currentIndex={journey.visits.length ? this.currentIndex() : -1}
              onJumpTs={this.jumpToTs}
              selected={selected}
              onSelect={this.select}
              app={this.app()}
              session={this.props.session}
              window={data.window}
              traceIds={data.meta.traceIds}
              caseScope={this.props.caseScope === 'session' ? 'session' : 'case'}
              pinnedCase={this.state.selectedCases[0] || ''}
              cases={this.state.caseOptions}
              onPickCase={this.selectCases}
              busy={this.state.reloading}
            />
            </div>
          </div>
          {selected && (
            <DetailPanel
              selected={selected}
              journey={journey}
              app={this.app()}
              session={this.props.session}
              window={data.window}
              traceIds={data.meta.traceIds}
              onSelect={this.followSelect}
              onJumpTs={this.jumpToTs}
              onClose={this.closePanel}
            />
          )}
        </div>
      </div>
    );
  }
}

export default function SessionDetailNerdlet() {
  return (
    <ThemeScope>
      <NerdletStateContext.Consumer>
        {(state) => <SessionDetail key={state.session} {...state} />}
      </NerdletStateContext.Consumer>
    </ThemeScope>
  );
}
