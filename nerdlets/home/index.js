import React from 'react';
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

import { fetchApps, fetchCases, fetchHasNavLog, fetchRoles, fetchSessions } from '../../src/lib/queries';
import { formatDuration, formatStart, median } from '../../src/lib/format';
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
    Chart: BarChart,
    query: `SELECT count(*) FROM JavaScriptError WHERE ${APP} AND errorMessage != ${MASKED} FACET errorMessage LIMIT 8`,
  },
  // applications that send no screen names: show the slowest page loads / route changes instead
  hasNavLog === false
    ? {
        title: 'Slowest pages (p75 load, ms)',
        Chart: BarChart,
        query: `SELECT percentile(duration, 75) * 1000 AS 'p75 ms' FROM BrowserInteraction WHERE ${APP} AND duration > 0 FACET browserInteractionName LIMIT 8`,
      }
    : {
        title: 'Slowest screens (p75 load, ms)',
        Chart: BarChart,
        query: `SELECT percentile(timeToLoadScreen, 75) AS 'p75 ms' FROM PageAction WHERE ${APP} AND timeToLoadScreen > 0 FACET currentScreen LIMIT 8`,
      },
  ];
};

const COLUMNS = [
  { key: 'userId', label: 'User ID', width: '15%' },
  { key: 'userRole', label: 'User type', width: '11%' },
  { key: 'caseId', label: 'Case', width: '11%' },
  { key: 'durationMs', label: 'Duration', width: '11%' },
  { key: 'startedAt', label: 'Started at', width: '11%' },
  { key: 'screens', label: 'Screens', width: '6%', align: 'right', hint: 'Screens the app reports (navigationLog or screen arrivals, whichever is higher); for apps that report none, page loads and route changes' },
  { key: 'device', label: 'Device', width: '8%' },
  { key: 'browser', label: 'Browser / OS', width: '10%' },
  { key: 'realErrors', label: 'Errors', width: '14%', hint: 'Real errors (the ones that can be diagnosed). Masked cross-origin "Script error." entries are listed under them and do not colour the row.' },
];

const DEVICE_ICON = { Desktop: '🖥', Mobile: '📱', Tablet: '📱' };

function Kpi({ label, value, sub, tone }) {
  return (
    <div className={`uj-kpi ${tone ? `uj-kpi--${tone}` : ''}`}>
      <div className="uj-kpi__value">{value}</div>
      <div className="uj-kpi__label">{label}</div>
      {sub && <div className="uj-kpi__sub">{sub}</div>}
    </div>
  );
}

function Billboard({ label, value, sub, tone }) {
  return (
    <div className={`uj-billboard__tile ${tone ? `uj-billboard__tile--${tone}` : ''}`}>
      <div className="uj-billboard__label">{label}</div>
      <div className="uj-billboard__value">{value}</div>
      {sub && <div className="uj-billboard__sub">{sub}</div>}
    </div>
  );
}

const roleClass = (role) => (roleKind(role) ? `uj-chip--${roleKind(role)}` : '');

// Colour by REAL errors only: masked cross-origin errors cannot be diagnosed, so a session with
// thousands of them and no real error should not look as alarming as one with real errors.
function errorLevel(real) {
  if (real >= 20) return 'high';
  if (real >= 5) return 'mid';
  if (real > 0) return 'low';
  return 'none';
}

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
    this.lastKey = null;
    this.restored = true;
    try {
      nerdlet.setUrlState({ appName: null, accountId });
    } catch (e) {
      // not running inside the platform
    }
    this.setState({
      accountId,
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

  filtered() {
    const { sessions, minDuration, onlyErrors, caseId } = this.state;
    const needle = caseId.trim().toLowerCase();
    return sessions.filter(
      (s) =>
        s.durationMs >= minDuration * 1000 &&
        (!onlyErrors || s.errors > 0) &&
        (!needle || s.caseId.toLowerCase().includes(needle))
    );
  }

  sorted(rows) {
    const { sortKey, sortDir } = this.state;
    const dir = sortDir === 'asc' ? 1 : -1;
    const val = (r) => (sortKey === 'screens' ? r.navs : r[sortKey]);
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
    const done = cases.filter((c) => c.completed);
    const open = cases.length - done.length;
    const pct = (n) => Math.round((n / cases.length) * 100);
    const withReal = cases.filter((c) => c.realErrors > 0).length;
    const toSign = done.map((c) => c.signedAt - c.startedAt).filter((d) => d >= 0);
    const first = Math.min(...cases.map((c) => c.startedAt));
    const last = Math.max(...cases.map((c) => c.endedAt));

    return (
      <div className="uj-billboard">
        <Billboard
          label="Cases created"
          value={cases.length.toLocaleString()}
          sub={`${open.toLocaleString()} in progress · ${formatStart(first)} – ${formatStart(last)}`}
        />
        <Billboard
          label="Cases completed"
          value={done.length.toLocaleString()}
          sub={`${pct(done.length)}% signed`}
          tone="good"
        />
        <Billboard
          label="Median time to sign"
          value={toSign.length ? formatDuration(median(toSign)) : '—'}
          sub="case start to signature"
        />
        <Billboard
          label="Cases with real errors"
          value={withReal.toLocaleString()}
          sub={`${pct(withReal)}% of cases`}
          tone={withReal ? 'bad' : undefined}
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
        {chartsFor(this.state.app.name, this.state.hasNavLog).map(({ title, Chart, query }) => (
          <div className="uj-card" key={title}>
            <div className="uj-card__title">{title}</div>
            <div className="uj-card__body">
              <Chart accountIds={[this.state.app.accountId]} query={`${query} ${since}`} fullWidth />
            </div>
          </div>
        ))}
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
    const level = errorLevel(item.realErrors);
    const masked = item.errors - item.realErrors;
    return (
      <tr
        key={item.session}
        className="uj-row"
        tabIndex={0}
        onClick={() => this.openSession(item)}
        onKeyDown={(e) => e.key === 'Enter' && this.openSession(item)}
      >
        <td>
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
          {item.caseId ? (
            <span className="uj-case">{item.caseId}</span>
          ) : item.caseState === 'pending' ? (
            <span className="uj-muted" title="This session worked on a case that had no case number yet">no number yet</span>
          ) : (
            <span className="uj-muted" title="No case on any event of this session">—</span>
          )}
        </td>
        <td>
          <div>{formatDuration(item.durationMs)}</div>
          {active ? (
            <div className="uj-active">
              <span className="uj-dot uj-dot--live" />
              Active session
            </div>
          ) : (
            <div className="uj-muted uj-small">
              <span className="uj-dot" />
              Ended
            </div>
          )}
        </td>
        <td>{formatStart(item.startedAt)}</td>
        <td className="uj-right">{item.navs}</td>
        <td>
          <span className="uj-device">{DEVICE_ICON[item.device] || ''}</span>{' '}
          {item.device}
        </td>
        <td>
          <div>{item.browser}</div>
          <div className="uj-muted uj-small">{item.os}</div>
        </td>
        <td className={`uj-errcell uj-errcell--${level}`}>
          <div className="uj-errcell__total">{item.realErrors.toLocaleString()}</div>
          <div className="uj-errcell__sub">
            {item.realErrors === 1 ? 'real error' : 'real errors'}
            {masked > 0 ? ` · ${masked.toLocaleString()} masked` : ''}
          </div>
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
                    className={c.align === 'right' ? 'uj-right' : ''}
                    {...clickable(() => this.setSort(c.key))}
                  >
                    {c.label}
                    <span className="uj-sort">
                      {sortKey === c.key ? (sortDir === 'asc' ? ' ▲' : ' ▼') : ''}
                    </span>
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
            {app.name} · click a session to open its journey
          </div>
        </div>
        {!this.state.loading && !this.state.error && this.renderCaseKpis()}
        {this.renderCharts(timeRange)}
        {this.renderFilters()}
        {this.renderBody()}
      </div>
    );
  }
}

export default function HomeWithTimeRange() {
  return (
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
  );
}
