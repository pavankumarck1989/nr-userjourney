import React from 'react';
import ThemeScope from '../../src/components/ThemeScope';
import {
  PlatformStateContext,
  NerdletStateContext,
  navigation,
  nerdlet,
  Spinner,
  TextField,
  Select,
  SelectItem,
  LineChart,
  AreaChart,
  BarChart,
} from 'nr1';

import { fetchApps, fetchCases, fetchHasNavLog, fetchRoles, fetchSessions, fetchSessionsHitting, fetchIdleTimes } from '../../src/lib/queries';
import DeviceIcons from '../../src/components/DeviceIcons';
import RankedCard from '../../src/components/RankedCard';
import { describeSession } from '../../src/lib/summary';
import { formatCompact, formatDuration, formatRange, formatStart, formatTight, median } from '../../src/lib/format';
import {
  ACCOUNT_LIST,
  ACTIVE_WINDOW_MS,
  APP_NAME_FILTER,
  MASKED_ERROR_MESSAGE,
  SESSION_EVENT_TYPES,
  accountName,
} from '../../src/lib/config';
import { esc, sinceClause } from '../../src/lib/nrql';
import { clickable } from '../../src/lib/a11y';
import { roleKind } from '../../src/lib/roles';

const PAGE_SIZE = 25;
// New Relic returns at most about this many rows for one grouped (FACET) query.
const SESSION_LIMIT = 5000;
const MIN_DURATIONS = [
  { label: 'Any duration', value: 0 },
  { label: '≥ 5 seconds', value: 5 },
  { label: '≥ 1 minute', value: 60 },
  { label: '≥ 10 minutes', value: 600 },
];

const MASKED = `'${esc(MASKED_ERROR_MESSAGE)}'`;

// Charts get an explicit SINCE/UNTIL built from the platform time picker.
const chartsFor = (appName, hasNavLog) => {
  const APP = `appName = '${esc(appName)}'`;
  return [
  {
    title: 'Sessions over time',
    Chart: LineChart,
    query: `SELECT uniqueCount(session) AS 'Sessions' FROM ${SESSION_EVENT_TYPES.join(
      ', '
    )} WHERE ${APP} TIMESERIES AUTO`,
  },
  {
    title: 'Errors over time: real vs masked',
    Chart: AreaChart,
    query: `SELECT filter(count(*), WHERE errorMessage != ${MASKED}) AS 'Real errors', filter(count(*), WHERE errorMessage = ${MASKED}) AS 'Masked (cross-origin)' FROM JavaScriptError WHERE ${APP} TIMESERIES AUTO`,
  },
  {
    title: 'Top real errors',
    ranked: 'error',
    Chart: BarChart,
    query: `SELECT count(*) FROM JavaScriptError WHERE ${APP} AND errorMessage != ${MASKED} FACET errorMessage LIMIT 20`,
  },
  // applications that send no screen names: show the slowest page loads / route changes instead
  hasNavLog === false
    ? {
        title: 'Slowest pages (p75 load, seconds)',
        ranked: 'screen',
        Chart: BarChart,
        query: `SELECT percentile(duration, 75) * 1000 AS 'p75 ms' FROM BrowserInteraction WHERE ${APP} AND duration > 0 FACET browserInteractionName LIMIT 20`,
      }
    : {
        title: 'Slowest screens (p75 load, seconds)',
        ranked: 'screen',
        Chart: BarChart,
        query: `SELECT percentile(timeToLoadScreen, 75) AS 'p75 ms' FROM PageAction WHERE ${APP} AND timeToLoadScreen > 0 FACET currentScreen LIMIT 20`,
      },
  ];
};

const COLUMNS = [
  { key: 'userId', label: 'User ID', width: '170px' },
  { key: 'userRole', label: 'User type', width: '170px' },
  { key: 'durationMs', label: 'Active time', width: '190px', hint: 'How long the user was active: the session\'s length less any stretch of over 5 minutes with no new screen. The total and the idle time are underneath. The screen count is navigationLog or screen arrivals, whichever is higher (page loads and route changes for apps that report none). Sorting uses active time once it has been worked out for the list.' },
  { key: 'startedAt', label: 'Started at', width: '140px' },
  { key: 'device', label: 'Device', width: '120px', hint: 'Device type, browser and operating system. Hover for the names.' },
  { key: 'realErrors', label: 'Case', width: '760px', hint: 'The case or cases the session worked on: whether each was signed, where the user was last seen, and the dead clicks, rage clicks, errors, failed requests and slow screens in it. Masked cross-origin "Script error." entries are not counted. Click a row to open the journey.' },
];

const ACTIVE_CAP = 400; // sessions whose idle time is worked out, newest first
const ACTIVE_BATCH = 10; // sessions per query (a query returns at most 5,000 rows)
const ACTIVE_PARALLEL = 4;
const MAX_CASES_SHOWN = 2; // more than this are folded into "+N more cases"

// The Problems columns, in the same order on every row so they can be read straight down the table.
const PROBLEM_SLOTS = [
  { kind: 'dead', label: 'Dead', one: 'dead click', many: 'dead clicks' },
  { kind: 'rage', label: 'Rage', one: 'rage click', many: 'rage clicks' },
  { kind: 'err', label: 'Errors', one: 'error', many: 'errors' },
  { kind: 'fail', label: 'Failed', one: 'failed request', many: 'failed requests' },
  { kind: 'slow', label: 'Slow', one: 'slow screen', many: 'slow screens' },
];

/** One number per kind of problem in a fixed slot: coloured when there is something, a quiet dash when not. */
function Problems({ counts }) {
  return (
    <span className="uj-slots">
      {PROBLEM_SLOTS.map((s) => {
        const n = counts[s.kind];
        return n > 0 ? (
          <span key={s.kind} className={`uj-slot uj-slot--${s.kind}`} title={`${n.toLocaleString()} ${n === 1 ? s.one : s.many}`}>
            {n.toLocaleString()}
          </span>
        ) : (
          <span key={s.kind} className="uj-slot uj-slot--none" aria-label={`no ${s.many}`}>
            –
          </span>
        );
      })}
    </span>
  );
}

const countsText = (counts) =>
  PROBLEM_SLOTS.filter((s) => counts[s.kind] > 0)
    .map((s) => `${counts[s.kind].toLocaleString()} ${counts[s.kind] === 1 ? s.one : s.many}`)
    .join(', ');

/**
 * The "What happened" cell: a small table inside the row, one line per case with fixed columns (case
 * number, state, where the user was last seen, then a number for each kind of problem), so the lines line up
 * with each other and with the lines of the rows around it. A session with several cases shows the two
 * worst; "+N more cases" opens the rest in place (and lists them on hover), and the rest of the row opens the session.
 * The session's length is not repeated here; it has its own column.
 */
function WhatHappened({ item }) {
  const [open, setOpen] = React.useState(false);
  const d = describeSession(item);
  const masked = item.errors - item.realErrors;
  // the two worst cases, still in the order they happened
  const worst = [...d.rows].sort((a, b) => b.score - a.score).slice(0, MAX_CASES_SHOWN);
  const visible = open || d.rows.length <= MAX_CASES_SHOWN ? d.rows : d.rows.filter((r) => worst.includes(r));
  const hiddenRows = d.rows.filter((r) => !visible.includes(r));
  const rowText = (r) =>
    `${r.id}: ${r.status}${countsText(r.counts) ? `, ${countsText(r.counts)}` : ''}${r.last ? `. ${r.last}` : ''}`;
  const hover = [
    d.rows.length ? d.rows.map(rowText).join('\n') : `${d.lead}${countsText(d.counts) ? `: ${countsText(d.counts)}` : ''}`,
    masked > 0 ? `${masked.toLocaleString()} masked cross-origin errors (not counted)` : '',
  ].filter(Boolean).join('\n');
  return (
    <div className="uj-story" title={hover}>
      <div className="uj-cases">
        {d.rows.length === 0 && (
          <>
            <span />
            <span className={`uj-status uj-status--${d.tone}`}>{d.lead}</span>
            <span className="uj-muted uj-small uj-cases__last">{d.last.replace('Last seen on ', '')}</span>
            <Problems counts={d.counts} />
          </>
        )}
        {visible.map((r, i) => (
          <React.Fragment key={`${r.id}-${i}`}>
            <span className="uj-casechip">{r.id}</span>
            <span className={`uj-status uj-status--${r.tone}`}>{r.status}</span>
            <span className="uj-muted uj-small uj-cases__last" title={r.last}>
              {r.last.replace('Last seen on ', '')}
            </span>
            <Problems counts={r.counts} />
          </React.Fragment>
        ))}
      </div>
      {d.rows.length > MAX_CASES_SHOWN && (
        <button
          type="button"
          className="uj-tag uj-tag--more uj-story__more"
          title={open ? 'Show only the two cases with the most problems' : hiddenRows.map(rowText).join('\n')}
          aria-expanded={open}
          onClick={(e) => {
            e.stopPropagation(); // opens the cases here; clicking the rest of the row opens the session
            setOpen(!open);
          }}
          onKeyDown={(e) => e.stopPropagation()}
        >
          {open ? 'Show fewer cases' : `+${hiddenRows.length} more case${hiddenRows.length === 1 ? '' : 's'}`}
        </button>
      )}
    </div>
  );
}

function Kpi({ label, value, sub, tone }) {
  return (
    <div className={`uj-kpi ${tone ? `uj-kpi--${tone}` : ''}`}>
      <div className="uj-kpi__value">{value}</div>
      <div className="uj-kpi__label">{label}</div>
      {sub && <div className="uj-kpi__sub">{sub}</div>}
    </div>
  );
}

/**
 * One headline number. `parts` ([{ n, text, kind }]) draws a proportional bar and a legend row for each part,
 * so the split behind the number (signed or not, new or earlier, with errors or without) reads at a glance;
 * `sub` is plain text for tiles that have no split.
 */
function Billboard({ label, value, sub, tone, parts, facts, note, hint }) {
  const total = parts ? parts.reduce((t, p) => t + p.n, 0) : 0;
  return (
    <div className={`uj-billboard__tile ${tone ? `uj-billboard__tile--${tone}` : ''}`} title={hint}>
      <div className="uj-billboard__label">{label}</div>
      <div className="uj-billboard__value">{value}</div>
      {note && <div className="uj-billboard__note">{note}</div>}
      {parts && (
        <>
          <div className="uj-billboard__bar" aria-hidden="true">
            {total > 0 &&
              parts
                .filter((p) => p.n > 0)
                .map((p) => (
                  <span key={p.text} className={`uj-billboard__seg uj-billboard__seg--${p.kind}`} style={{ flexGrow: p.n }} />
                ))}
          </div>
          <ul className="uj-billboard__legend">
            {parts.map((p) => (
              <li key={p.text}>
                <span className={`uj-billboard__dot uj-billboard__seg--${p.kind}`} aria-hidden="true" />
                <b>{p.n.toLocaleString()}</b> {p.text}
              </li>
            ))}
          </ul>
        </>
      )}
      {facts && (
        <ul className="uj-billboard__legend uj-billboard__legend--facts">
          {facts.map((f) => (
            <li key={f.text}>
              <b>{f.n}</b> {f.text}
            </li>
          ))}
        </ul>
      )}
      {sub && <div className="uj-billboard__sub">{sub}</div>}
    </div>
  );
}

/** A load time given in milliseconds, shown in seconds: "15.3 s", or "0.35 s" under ten seconds. */
const formatSeconds = (ms) => `${(ms / 1000).toFixed(ms < 10000 ? 2 : 1)} s`;

const roleClass = (role) => (roleKind(role) ? `uj-chip--${roleKind(role)}` : '');

/** Start on the account used last (if it is still configured), otherwise the first one. */
function initialAccountId(fromUrl) {
  if (fromUrl && ACCOUNT_LIST.some((a) => a.id === Number(fromUrl))) return Number(fromUrl);
  let saved = null;
  try {
    saved = Number(window.localStorage.getItem('uj.account'));
  } catch (e) {
    saved = null;
  }
  const found = ACCOUNT_LIST.find((a) => a.id === saved);
  return (found || ACCOUNT_LIST[0] || { id: 0 }).id;
}

class HomeNerdlet extends React.Component {
  state = {
    loading: true,
    error: null,
    accountId: initialAccountId(this.props.urlAccountId),
    apps: null,
    app: null,
    hasNavLog: null, // unknown until checked
    lastUsed: null,
    roles: [],
    sessions: [],
    cases: [],
    casesFailed: false,
    userRole: 'ALL',
    userId: '',
    caseId: '',
    minDuration: 5,
    onlyErrors: false,
    sortKey: 'startedAt',
    sortDir: 'desc',
    page: 0,
    focus: null, // a chart pick: { kind: 'error' | 'screen', value }
    focusSessions: null, // ids of the sessions that hit it
    focusLoading: false,
    idleBy: {}, // idle time per session, filled in after the list shows
    activeDone: 0,
    activeTotal: 0,
  };

  requestId = 0;

  appsRequestId = 0;

  lastKey = null;

  componentDidMount() {
    this.loadApps(this.props.timeRange);
  }

  componentDidUpdate(prevProps) {
    const { timeRange } = this.props;
    // the platform time picker changed: re-discover apps (and roles) for the new window
    if (JSON.stringify(prevProps.timeRange) !== JSON.stringify(timeRange)) {
      this.pickFocus(null);
      this.loadApps(timeRange);
    }
    // re-query sessions when the time range, app or a server-side filter changes
    const { app, userRole, userId } = this.state;
    if (!app) return;
    const key = JSON.stringify([timeRange, app.accountId, app.name, userRole, userId]);
    if (key !== this.lastKey) {
      this.lastKey = key;
      this.load(timeRange);
    }
  }

  componentWillUnmount() {
    this.requestId = -1;
    this.gone = true;
  }

  /**
   * Discover browser apps with data in the selected time window. Nothing is
   * auto-selected; an already chosen app is kept.
   */
  async loadApps(timeRange, accountId = this.state.accountId) {
    const id = ++this.appsRequestId;
    try {
      const found = await fetchApps(timeRange, accountId);
      if (this.gone || id !== this.appsRequestId) return;
      const { app } = this.state;
      // Keep the selected app in the dropdown even if it is quiet in this window.
      const apps =
        app && !found.some((a) => a.name === app.name)
          ? [...found, { ...app, count: 0 }].sort((x, y) =>
              x.name.toLowerCase().localeCompare(y.name.toLowerCase())
            )
          : found;
      let lastUsed = null;
      try {
        lastUsed = window.localStorage.getItem(`uj.app.${accountId}`);
      } catch (e) {
        lastUsed = null;
      }
      this.setState({ apps, lastUsed, loading: app ? this.state.loading : false });
      // Coming back from a session (or a reload) the page is rebuilt: reopen the application that was chosen
      // instead of the application picker. Only once, and only for the account it was chosen in.
      if (!app && !this.restored && this.props.urlAppName && accountId === this.state.accountId) {
        this.restored = true;
        if (apps.some((a) => a.name === this.props.urlAppName)) {
          this.selectApp(this.props.urlAppName, apps);
          return;
        }
      }
      if (app) {
        this.loadRoles(app, timeRange);
        this.loadNavSupport(app);
      }
    } catch (e) {
      if (!this.gone && id === this.appsRequestId) {
        this.setState({ error: e.message, loading: false, apps: this.state.apps || [] });
      }
    }
  }

  async loadNavSupport(app) {
    try {
      const hasNavLog = await fetchHasNavLog(app);
      const cur = this.state.app;
      if (!this.gone && cur && cur.name === app.name && cur.accountId === app.accountId) {
        this.setState({ hasNavLog });
      }
    } catch (e) {
      // keep the default chart
    }
  }

  async loadRoles(app, timeRange) {
    try {
      const roles = await fetchRoles(app, timeRange);
      if (!this.gone) this.setState({ roles });
    } catch (e) {
      if (!this.gone) this.setState({ roles: [] });
    }
  }

  selectApp = (name, list = this.state.apps) => {
    const app = list.find((a) => a.name === name);
    if (!app) return;
    this.restored = true;
    // kept in the page address, so closing a session lands back on this application's overview
    try {
      nerdlet.setUrlState({ appName: name, accountId: app.accountId });
    } catch (e) {
      // not running inside the platform
    }
    try {
      window.localStorage.setItem(`uj.app.${app.accountId}`, name);
    } catch (e) {
      // storage unavailable: selection just won't persist
    }
    this.setState({
      app,
      focus: null,
      focusSessions: null,
      roles: [],
      sessions: [],
      cases: [],
      userRole: 'ALL',
      userId: '',
      caseId: '',
      page: 0,
      loading: true,
      error: null,
    });
    this.setState({ hasNavLog: null });
    this.loadRoles(app, this.props.timeRange);
    this.loadNavSupport(app);
  };

  /** Another account was chosen: forget the app and sessions, and list that account's apps. */
  selectAccount = (id) => {
    const accountId = Number(id);
    if (!accountId || accountId === this.state.accountId) return;
    try {
      window.localStorage.setItem('uj.account', String(accountId));
    } catch (e) {
      // storage unavailable: the choice just won't persist
    }
    // anything still loading for the old account must not land on the new one
    this.requestId += 1;
    this.appsRequestId += 1;
    this.activeGen = (this.activeGen || 0) + 1; // stop working out active time for the old account
    this.lastKey = null;
    this.restored = true;
    try {
      nerdlet.setUrlState({ appName: null, accountId });
    } catch (e) {
      // not running inside the platform
    }
    this.setState({
      accountId,
      focus: null,
      focusSessions: null,
      apps: null,
      app: null,
      hasNavLog: null,
      roles: [],
      sessions: [],
      cases: [],
      userRole: 'ALL',
      userId: '',
      caseId: '',
      page: 0,
      loading: true,
      error: null,
    });
    this.loadApps(this.props.timeRange, accountId);
  };

  load = async (timeRange) => {
    const id = ++this.requestId;
    const { app, userRole, userId } = this.state;
    this.setState({ loading: true, error: null });
    try {
      // case figures are extra: if their query fails the sessions still show
      const [sessions, cases] = await Promise.all([
        fetchSessions({ app, timeRange, userRole, userId }),
        fetchCases({ app, timeRange, userRole, userId }).catch(() => null),
      ]);
      if (id === this.requestId) {
        this.setState({ sessions, cases: cases || [], casesFailed: !cases, loading: false, page: 0 });
        this.computeActive(sessions, app);
      }
    } catch (e) {
      if (id === this.requestId) {
        this.setState({ error: e.message, loading: false });
      }
    }
  };

  openSession = (item) => {
    navigation.openStackedNerdlet({
      id: 'session-detail',
      urlState: {
        appName: this.state.app.name,
        appGuid: this.state.app.guid,
        accountId: this.state.app.accountId,
        session: item.session,
        startedAt: item.startedAt,
        endedAt: item.endedAt,
      },
    });
  };

  setSort = (key) => {
    this.setState((s) => ({
      sortKey: key,
      sortDir: s.sortKey === key && s.sortDir === 'desc' ? 'asc' : 'desc',
      page: 0,
    }));
  };

  /** A row of a ranked chart was clicked (or cleared): list only the sessions that hit it. */
  pickFocus = async (kind, value) => {
    if (!kind || value == null) {
      this.focusGen = (this.focusGen || 0) + 1;
      if (this.state.focus) this.setState({ focus: null, focusSessions: null, focusLoading: false });
      return;
    }
    const gen = (this.focusGen = (this.focusGen || 0) + 1);
    this.setState({ focus: { kind, value }, focusSessions: null, focusLoading: true, page: 0 });
    try {
      const ids = await fetchSessionsHitting({
        app: this.state.app,
        timeRange: this.props.timeRange,
        kind,
        value,
        byPage: this.state.hasNavLog === false,
      });
      if (!this.gone && gen === this.focusGen) this.setState({ focusSessions: ids, focusLoading: false });
    } catch (e) {
      if (!this.gone && gen === this.focusGen) this.setState({ focus: null, focusSessions: null, focusLoading: false });
    }
  };

  renderFocus() {
    const { focus, focusSessions, focusLoading } = this.state;
    if (!focus) return null;
    return (
      <div className="uj-focus">
        <span>
          {focus.kind === 'error' ? 'Sessions with the error' : 'Sessions that opened'}{' '}
          <b title={focus.value}>{focus.value.length > 90 ? `${focus.value.slice(0, 90)}…` : focus.value}</b>
          {focusLoading ? ' · loading…' : focusSessions ? ` · ${focusSessions.size.toLocaleString()} found` : ''}
        </span>
        <button type="button" className="uj-btn" onClick={() => this.pickFocus(null)}>
          Clear
        </button>
      </div>
    );
  }

  filtered() {
    const { sessions, minDuration, onlyErrors, caseId, focusSessions } = this.state;
    const needle = caseId.trim().toLowerCase();
    return sessions.filter(
      (s) =>
        s.durationMs >= minDuration * 1000 &&
        (!onlyErrors || s.errors > 0) &&
        (!focusSessions || focusSessions.has(s.session)) &&
        (!needle || s.caseId.toLowerCase().includes(needle))
    );
  }

  /**
   * Work out the idle (and so the active) time of the sessions listed, in small batches that run a few at a
   * time. The list is already on screen; each row switches from its total to its active time as its batch
   * lands. Only the newest ACTIVE_CAP sessions are done, so a very long list does not mean hundreds of queries.
   */
  computeActive = async (sessions, app) => {
    const gen = (this.activeGen = (this.activeGen || 0) + 1);
    const targets = [...sessions].sort((a, b) => b.startedAt - a.startedAt).slice(0, ACTIVE_CAP);
    const batches = [];
    for (let i = 0; i < targets.length; i += ACTIVE_BATCH) batches.push(targets.slice(i, i + ACTIVE_BATCH));
    this.setState({ idleBy: {}, activeDone: 0, activeTotal: targets.length });
    let next = 0;
    const worker = async () => {
      while (next < batches.length && gen === this.activeGen && !this.gone) {
        const batch = batches[next++];
        try {
          // eslint-disable-next-line no-await-in-loop
          const res = await fetchIdleTimes(app, batch, this.props.timeRange);
          if (gen === this.activeGen && !this.gone) {
            this.setState((s) => ({ idleBy: { ...s.idleBy, ...res }, activeDone: s.activeDone + batch.length }));
          }
        } catch (e) {
          if (gen === this.activeGen && !this.gone) this.setState((s) => ({ activeDone: s.activeDone + batch.length }));
        }
      }
    };
    await Promise.all(Array.from({ length: ACTIVE_PARALLEL }, worker));
  };

  /** Active time of a session: its total less the idle stretches, or the total while that is not known yet. */
  activeOf(item) {
    const idle = this.state.idleBy[item.session];
    return idle == null ? item.durationMs : Math.max(0, item.durationMs - idle);
  }

  sorted(rows) {
    const { sortKey, sortDir } = this.state;
    const dir = sortDir === 'asc' ? 1 : -1;
    const val = (r) => (sortKey === 'screens' ? r.navs : sortKey === 'durationMs' ? this.activeOf(r) : r[sortKey]);
    return [...rows].sort((a, b) => {
      const x = val(a);
      const y = val(b);
      if (x === y) return 0;
      if (typeof x === 'string') return x.localeCompare(y) * dir;
      return (x > y ? 1 : -1) * dir;
    });
  }

  renderKpis(rows) {
    const users = new Set(rows.map((r) => r.userId).filter((u) => u !== '—'));
    const now = Date.now();
    const active = rows.filter((r) => now - r.endedAt < ACTIVE_WINDOW_MS).length;
    const withErrors = rows.filter((r) => r.errors > 0).length;
    const withReal = rows.filter((r) => r.realErrors > 0).length;
    const totalErrors = rows.reduce((n, r) => n + r.errors, 0);
    const realErrors = rows.reduce((n, r) => n + r.realErrors, 0);
    const maskedPct = totalErrors
      ? Math.round(((totalErrors - realErrors) / totalErrors) * 100)
      : 0;
    const pct = (n) => (rows.length ? Math.round((n / rows.length) * 100) : 0);

    return (
      <div className="uj-kpis">
        <Kpi label="Sessions" value={rows.length.toLocaleString()} />
        <Kpi label="Active now" value={active} tone={active ? 'good' : undefined} />
        <Kpi label="Users" value={users.size} />
        <Kpi
          label="Sessions with errors"
          value={withErrors}
          sub={`${pct(withErrors)}% of sessions`}
          tone={withErrors ? 'warn' : undefined}
        />
        <Kpi
          label="Sessions with real errors"
          value={withReal}
          sub={`${pct(withReal)}% of sessions`}
          tone={withReal ? 'warn' : undefined}
        />
        <Kpi
          label="Total errors"
          value={totalErrors.toLocaleString()}
          sub={`${maskedPct}% masked cross-origin`}
        />
        <Kpi
          label="Median duration"
          value={formatDuration(median(rows.map((r) => r.durationMs)))}
        />
      </div>
    );
  }

  /** Executive billboard: the four case numbers that matter, large. */
  renderCaseKpis() {
    const { cases, casesFailed } = this.state;
    if (casesFailed) {
      return <div className="uj-banner">Case figures could not be loaded.</div>;
    }
    if (!cases.length) return null;
    const worked = cases.length;
    const created = cases.filter((c) => c.created);
    const n = (v) => v.toLocaleString();
    // Every case signed in the range, and how many of those were also created in it. The rest were
    // created before the range (for example yesterday's case signed today).
    const signed = cases.filter((c) => c.completed);
    const newSigned = created.filter((c) => c.completed);
    const earlierSigned = signed.length - newSigned.length;
    const open = created.length - newSigned.length;
    const pct = created.length ? Math.round((newSigned.length / created.length) * 100) : 0;
    const withReal = cases.filter((c) => c.realErrors > 0).length;
    // a signature stamped just before its case's handoff (clock order) counts as instant rather than being dropped,
    // so the number of cases behind the median is always the number of new cases signed
    const toSign = newSigned.map((c) => Math.max(0, c.signedAt - c.createdAt));
    const fastest = toSign.reduce((m, d) => Math.min(m, d), Infinity);
    const slowest = toSign.reduce((m, d) => Math.max(m, d), 0);

    return (
      <div className="uj-billboard">
        <Billboard
          label="Cases created"
          value={n(created.length)}
          hint="New applications started in this period: a case that was first started here and given its case number, not one that was only opened. Signed means signed within this period; a case signed just after it ends shows as not yet signed."
          note="new applications started"
          parts={
            created.length
              ? [
                  { n: newSigned.length, text: `signed (${pct}%)`, kind: 'good' },
                  { n: open, text: 'not yet signed', kind: 'idle' },
                ]
              : null
          }
          sub={created.length ? null : `${n(worked)} cases worked on, none started in this period`}
        />
        <Billboard
          label="Cases signed"
          value={n(signed.length)}
          tone="good"
          hint="Every case signed in this period, whenever it was started. New: started in this period. Earlier: started before it (for example yesterday's case signed today)."
          note="all applications signed"
          parts={[
            { n: newSigned.length, text: 'started this period', kind: 'good' },
            { n: earlierSigned, text: 'started earlier', kind: 'earlier' },
          ]}
        />
        <Billboard
          label="Median time to sign"
          value={toSign.length ? formatTight(median(toSign)) : '—'}
          hint="Typical time from a case being started to its signature, for new cases signed in this period. Half were faster, half slower."
          note={toSign.length ? `start to signature, across ${n(toSign.length)} new case${toSign.length === 1 ? '' : 's'}` : 'start to signature'}
          facts={
            toSign.length
              ? [
                  { n: formatTight(fastest), text: 'fastest' },
                  { n: formatTight(slowest), text: 'slowest' },
                ]
              : null
          }
          sub={toSign.length ? null : 'no new case signed yet'}
        />
        <Billboard
          label="Cases with real errors"
          value={n(withReal)}
          tone={withReal ? 'bad' : undefined}
          hint="Cases worked on in this period (new or earlier) in which at least one real browser error occurred. Masked cross-origin 'Script error.' entries are not counted."
          note={`of ${n(worked)} cases worked on (${Math.round((withReal / worked) * 100)}%)`}
          parts={[
            { n: withReal, text: 'had errors', kind: 'bad' },
            { n: worked - withReal, text: 'no errors', kind: 'idle' },
          ]}
        />
      </div>
    );
  }

  /** "Account: [Production] [Non-production]"; nothing when only one account is configured. */
  renderAccounts() {
    if (ACCOUNT_LIST.length < 2) return null;
    const { accountId } = this.state;
    return (
      <div className="uj-accounts" role="group" aria-label="Account">
        <span className="uj-accounts__label">Account</span>
        {ACCOUNT_LIST.map((a) => (
          <button
            key={a.id}
            type="button"
            className={`uj-seg${a.id === accountId ? ' uj-seg--on' : ''}`}
            aria-pressed={a.id === accountId}
            onClick={() => this.selectAccount(a.id)}
          >
            {a.name}
          </button>
        ))}
      </div>
    );
  }

  renderPicker() {
    const { apps, lastUsed } = this.state;
    return (
      <div className="uj-page">
        <div className="uj-picker">
          <h2 className="uj-picker__title">
            {ACCOUNT_LIST.length > 1 ? 'Select an account and an application' : 'Select an application'}
          </h2>
          <div className="uj-picker__sub">
            Choose a browser application to explore its user journeys. Only
            apps with data in the selected time range are listed, and nothing
            else is loaded until you pick one.
          </div>
          {this.renderAccounts()}
          <div className="uj-picker__grid">
            {apps.map((a) => (
              <button
                key={a.name}
                type="button"
                className="uj-appcard"
                onClick={() => this.selectApp(a.name)}
              >
                <span className="uj-appcard__name">{a.name}</span>
                <span className="uj-appcard__meta">
                  {a.count.toLocaleString()} page events in the selected time range
                </span>
                {a.name === lastUsed && <span className="uj-appcard__tag">Last used</span>}
              </button>
            ))}
          </div>
        </div>
      </div>
    );
  }

  renderCharts(timeRange) {
    const since = sinceClause(timeRange);
    return (
      <div className="uj-charts">
        {chartsFor(this.state.app.name, this.state.hasNavLog).map(({ title, Chart, query, ranked }) =>
          ranked ? (
            <RankedCard
              key={title}
              title={title}
              hint="· click one to list its sessions"
              app={this.state.app}
              query={query}
              since={since}
              picked={this.state.focus && this.state.focus.kind === ranked ? this.state.focus.value : null}
              onPick={(v) => this.pickFocus(v == null ? null : ranked, v)}
              format={ranked === 'screen' ? formatSeconds : undefined}
            />
          ) : (
            <div className="uj-card" key={title}>
              <div className="uj-card__title">{title}</div>
              <div className="uj-card__body">
                <Chart accountIds={[this.state.app.accountId]} query={`${query} ${since}`} fullWidth />
              </div>
            </div>
          )
        )}
      </div>
    );
  }

  renderFilters() {
    const { apps, app, roles, userRole, userId, caseId, minDuration, onlyErrors, accountId } = this.state;
    return (
      <div className="uj-filters">
        {ACCOUNT_LIST.length > 1 && (
          <Select label="Account" value={accountId} onChange={(_, v) => this.selectAccount(v)}>
            {ACCOUNT_LIST.map((a) => (
              <SelectItem key={a.id} value={a.id}>
                {a.name}
              </SelectItem>
            ))}
          </Select>
        )}
        <Select
          label={`Application (${apps.length})`}
          value={app.name}
          onChange={(_, v) => this.selectApp(v)}
        >
          {apps.map((a) => (
            <SelectItem key={a.name} value={a.name}>
              {a.name}
            </SelectItem>
          ))}
        </Select>
        <Select
          label="User type"
          value={userRole}
          onChange={(_, v) => this.setState({ userRole: v })}
        >
          {['ALL', ...roles].map((r) => (
            <SelectItem key={r} value={r}>
              {r === 'ALL' ? 'All' : r}
            </SelectItem>
          ))}
        </Select>
        <TextField
          label="User ID contains"
          placeholder="e.g. jsmith"
          value={userId}
          onChange={(e) => this.setState({ userId: e.target.value })}
        />
        <TextField
          label="Case ID contains"
          placeholder="e.g. UPX000000001"
          value={caseId}
          onChange={(e) => this.setState({ caseId: e.target.value, page: 0 })}
        />
        <Select
          label="Duration"
          value={minDuration}
          onChange={(_, v) => this.setState({ minDuration: v, page: 0 })}
        >
          {MIN_DURATIONS.map((d) => (
            <SelectItem key={d.value} value={d.value}>
              {d.label}
            </SelectItem>
          ))}
        </Select>
        <label className="uj-check">
          <input
            type="checkbox"
            checked={onlyErrors}
            onChange={(e) =>
              this.setState({ onlyErrors: e.target.checked, page: 0 })
            }
          />
          Only sessions with errors
        </label>
      </div>
    );
  }

  renderRow(item, now) {
    const active = now - item.endedAt < ACTIVE_WINDOW_MS;
    return (
      <tr
        key={item.session}
        className="uj-row"
        tabIndex={0}
        onClick={() => this.openSession(item)}
        onKeyDown={(e) => e.key === 'Enter' && this.openSession(item)}
      >
        <td className="uj-sticky">
          <div className="uj-user">{item.userId}</div>
        </td>
        <td>
          {item.userRole ? (
            <span
              className={`uj-chip ${roleClass(item.userRole)}`}
              title={item.roleFromOtherSession ? 'This session sent no user type; taken from another session by the same user' : undefined}
            >
              {item.userRole}
              {item.roleFromOtherSession ? '*' : ''}
            </span>
          ) : (
            <span className="uj-muted" title="This session sent no user type on any event">—</span>
          )}
        </td>
        <td>
          {(() => {
            const idle = this.state.idleBy[item.session];
            const hasIdle = idle != null && idle > 0;
            const tight = (ms) => formatCompact(ms).replace(/ ([hms])/g, '$1'); // "1h 20m"
            return (
              <>
                <div className="uj-facts">
                  <b title={formatDuration(this.activeOf(item))}>{formatCompact(this.activeOf(item))}</b>
                  <span className="uj-muted uj-small">Screens:{item.navs.toLocaleString()}</span>
                </div>
                {hasIdle && (
                  <div
                    className="uj-facts uj-muted uj-small"
                    title={`${formatDuration(item.durationMs)} in all, ${formatDuration(idle)} of it with no new screen for over 5 minutes`}
                  >
                    <span>Total:{tight(item.durationMs)}</span>
                    <span>Idle:{tight(idle)}</span>
                  </div>
                )}
                {active && (
                  <div className="uj-active">
                    <span className="uj-dot uj-dot--live" />
                    Active session
                  </div>
                )}
              </>
            );
          })()}
        </td>
        <td>{formatStart(item.startedAt)}</td>
        <td>
          <DeviceIcons device={item.device} browser={item.browser} os={item.os} />
        </td>
        <td>
          <WhatHappened item={item} />
        </td>
      </tr>
    );
  }

  renderTable(rows) {
    const { sortKey, sortDir, page } = this.state;
    const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
    const cur = Math.min(page, pages - 1);
    const slice = rows.slice(cur * PAGE_SIZE, (cur + 1) * PAGE_SIZE);
    const now = Date.now();
    return (
      <div className="uj-card uj-tablecard">
        <div className="uj-tablewrap">
          <table className="uj-table">
            <thead>
              <tr>
                {COLUMNS.map((c) => (
                  <th
                    key={c.key}
                    style={{ width: c.width }}
                    title={c.hint}
                    className={`${c.align === 'right' ? 'uj-right' : ''}${c.key === 'userId' ? ' uj-sticky' : ''}`}
                    {...clickable(() => this.setSort(c.key))}
                  >
                    {c.key === 'realErrors' ? (
                      // the headings of the small table inside each row, on the same columns
                      <span className="uj-cases uj-cases--head">
                        <span>
                          {c.label}
                          <span className="uj-sort">{sortKey === c.key ? (sortDir === 'asc' ? ' ▲' : ' ▼') : ''}</span>
                        </span>
                        <span>Status</span>
                        <span>Last seen on</span>
                        <span className="uj-slots">
                          {PROBLEM_SLOTS.map((x) => (
                            <span key={x.kind} className="uj-slot">{x.label}</span>
                          ))}
                        </span>
                      </span>
                    ) : (
                      <>
                        {c.label}
                        <span className="uj-sort">
                          {sortKey === c.key ? (sortDir === 'asc' ? ' ▲' : ' ▼') : ''}
                        </span>
                      </>
                    )}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>{slice.map((item) => this.renderRow(item, now))}</tbody>
          </table>
        </div>
        <div className="uj-pager">
          <span className="uj-muted">
            {rows.length.toLocaleString()} sessions · page {cur + 1} of {pages}
            {this.state.activeDone < this.state.activeTotal &&
              ` · working out active time ${Math.round((this.state.activeDone / this.state.activeTotal) * 100)}%`}
            {this.state.sessions.length > ACTIVE_CAP && ` · active time shown for the newest ${ACTIVE_CAP}`}
          </span>
          <span>
            <button
              type="button"
              className="uj-btn"
              disabled={cur === 0}
              onClick={() => this.setState({ page: cur - 1 })}
            >
              Previous
            </button>
            <button
              type="button"
              className="uj-btn"
              disabled={cur >= pages - 1}
              onClick={() => this.setState({ page: cur + 1 })}
            >
              Next
            </button>
          </span>
        </div>
      </div>
    );
  }

  renderBody() {
    const { loading, error } = this.state;
    if (error) {
      return <div className="uj-message uj-message--error">{error}</div>;
    }
    if (loading) return <Spinner />;
    const rows = this.filtered();
    return (
      <>
        {this.state.sessions.length >= SESSION_LIMIT && (
          <div className="uj-banner">
            New Relic returns at most about {SESSION_LIMIT.toLocaleString()} sessions for one query,
            so this list and the numbers above it may be incomplete. Narrow the time range or filter
            by user type or user id to see the rest.
          </div>
        )}
        {this.renderKpis(rows)}
        {rows.length ? (
          this.renderTable(this.sorted(rows))
        ) : (
          <div className="uj-message">No sessions match these filters.</div>
        )}
      </>
    );
  }

  render() {
    return this.renderContent(this.props.timeRange);
  }

  renderContent(timeRange) {
    const { apps, app, error } = this.state;
    if (!ACCOUNT_LIST.length) {
      return (
        <div className="uj-page uj-message uj-message--error">
          No New Relic account is configured. Open <code>src/lib/config.js</code>, set{' '}
          <code>ACCOUNTS</code> to the account(s) that hold your browser data, and run the app
          again.
        </div>
      );
    }
    // A failed lookup leaves an empty list, so show the real error rather than "no applications".
    if (error && !(apps && apps.length)) {
      return (
        <div className="uj-page">
          <div className="uj-message uj-message--error">{error}</div>
          {this.renderAccounts()}
        </div>
      );
    }
    if (!apps) return <Spinner />;
    if (!apps.length) {
      return (
        <div className="uj-page">
          <div className="uj-message">
            {APP_NAME_FILTER
              ? `No browser applications matching "${APP_NAME_FILTER}" had data in the selected time `
              : 'No browser applications had data in the selected time '}
            range
            {ACCOUNT_LIST.length > 1 ? ` in ${accountName(this.state.accountId)}` : ''}. Widen the time
            picker to look further back{ACCOUNT_LIST.length > 1 ? ', or choose another account' : ''}.
          </div>
          {this.renderAccounts()}
        </div>
      );
    }
    if (!app) return this.renderPicker();
    return (
      <div className="uj-page">
        <div className="uj-heading">
          <div className="uj-subtitle">
            {ACCOUNT_LIST.length > 1 ? `${accountName(app.accountId)} · ` : ''}
            {app.name} · {formatRange(this.props.timeRange)} · click a session to open its journey
          </div>
        </div>
        {!this.state.loading && !this.state.error && this.renderCaseKpis()}
        {this.renderCharts(timeRange)}
        {this.renderFilters()}
        {this.renderFocus()}
        {this.renderBody()}
      </div>
    );
  }
}

export default function HomeWithTimeRange() {
  return (
    <ThemeScope>
    <PlatformStateContext.Consumer>
      {({ timeRange }) => (
        <NerdletStateContext.Consumer>
          {(urlState) => (
            <HomeNerdlet
              timeRange={timeRange}
              urlAppName={(urlState && urlState.appName) || ''}
              urlAccountId={urlState && urlState.accountId}
            />
          )}
        </NerdletStateContext.Consumer>
      )}
    </PlatformStateContext.Consumer>
    </ThemeScope>
  );
}
