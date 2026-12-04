// Turns raw session telemetry into a playable screen-flow journey.

const IDLE_MS = 5 * 60 * 1000; // gaps longer than this are "idle"
const IDLE_VIRTUAL_MS = 4000; // idle gaps play back in this long
const MIN_VISIT_VIRTUAL_MS = 900; // so very short visits stay visible
const IDLE_LEAD_MS = 1000; // first second of an idle visit plays 1:1 (real activity)

export function humanize(s) {
  if (!s) return '';
  return s
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/^./, (c) => c.toUpperCase());
}

export function shortModule(name) {
  return (name || '').replace(/^UPX( Application)?\s*-\s*/i, '');
}

export function loadTone(ms) {
  if (ms == null) return 'none';
  if (ms >= 5000) return 'bad';
  if (ms >= 2000) return 'warn';
  return 'good';
}

export function actionLabel(a) {
  const id = a.nearestId || a.targetId;
  if (id) return id;
  const cls = (a.targetClass || '').split(' ')[0];
  return cls || a.targetTag || a.nearestTag || '(unknown element)';
}

/** The problem flags on a user action, as [{ kind, label }] (kind: rage, dead or errclick). */
export function actionIssues(a) {
  const out = [];
  if (a.rageClick) out.push({ kind: 'rage', label: 'rage click' });
  if (a.deadClick) out.push({ kind: 'dead', label: 'dead click' });
  if (a.errorClick) out.push({ kind: 'errclick', label: 'error click' });
  return out;
}

/** The most serious problem on one action (rage, then error click, then dead), or ''. */
export function issueKind(a) {
  if (a.rageClick) return 'rage';
  if (a.errorClick) return 'errclick';
  if (a.deadClick) return 'dead';
  return '';
}

/** How many rage / dead / error clicks a list of actions holds (`total` counts each action once). */
export function clickIssueCounts(actions) {
  const c = { rage: 0, dead: 0, errclick: 0, total: 0 };
  actions.forEach((a) => {
    if (a.rageClick) c.rage += 1;
    if (a.deadClick) c.dead += 1;
    if (a.errorClick) c.errclick += 1;
    if (a.rageClick || a.deadClick || a.errorClick) c.total += 1;
  });
  return c;
}

/** The most serious kind present in a set of counts, or ''. */
export function worstKind(c) {
  if (c.rage) return 'rage';
  if (c.errclick) return 'errclick';
  if (c.dead) return 'dead';
  return '';
}

/** Request path without host; long Unqork ids are shortened. */
export function ajaxLabel(a) {
  const raw = a.requestUrl || a.groupedRequestUrl || '';
  const path = raw.replace(/^[^/]*/, '') || raw;
  return path.replace(/[0-9a-f]{24}/g, (id) => `${id.slice(0, 8)}…`);
}

export function isFailedAjax(code) {
  return code == null || code === 0 || code >= 400;
}

function visitIndexAt(visits, ts) {
  let idx = 0;
  for (let i = 0; i < visits.length; i++) {
    if (visits[i].t <= ts) idx = i;
    else break;
  }
  return idx;
}

export function buildJourney({ navs, errors, maskedSeries, ajax, actions = [], meta }) {
  // 1) navigationLog rows -> visits (merge duplicate re-logs of same screen/tab)
  const visits = [];
  navs.forEach((n) => {
    if (!n.currentScreen) return;
    const prev = visits[visits.length - 1];
    const redundant =
      prev &&
      prev.screen === n.currentScreen &&
      prev.tab === (n.currentTab || '') &&
      (!n.navigationTrigger || n.timeToLoadScreen == null);
    if (redundant) return;
    visits.push({
      t: n.timestamp,
      screen: n.currentScreen,
      tab: n.currentTab || '',
      tabModule: n.currentTabModuleName || '',
      module: n.moduleName || '',
      journey: n.upxJourney || '',
      loadMs: n.timeToLoadScreen == null ? null : n.timeToLoadScreen,
      errors: [],
      masked: 0,
      maskedEvents: [],
      ajax: [],
      actions: [],
    });
  });

  // Page load / sign-in activity that happens before the first navigationLog.
  const firstEventTs = Math.min(
    meta.startedAt || Infinity,
    ...ajax.map((a) => a.timestamp),
    ...actions.map((a) => a.timestamp),
    ...errors.map((e) => e.timestamp)
  );
  // No screen data at all: show the whole session as ONE step, so errors, AJAX calls and user
  // actions still have somewhere to land (otherwise their tables would be empty).
  if (!visits.length && Number.isFinite(firstEventTs) && (errors.length || ajax.length || actions.length || maskedSeries.length)) {
    visits.push({
      t: firstEventTs,
      screen: 'session',
      tab: '',
      tabModule: '',
      module: 'Whole session (this application sends no screen data)',
      journey: '',
      loadMs: null,
      errors: [],
      masked: 0,
      maskedEvents: [],
      ajax: [],
      actions: [],
    });
  }
  if (visits.length && Number.isFinite(firstEventTs) && visits[0].t - firstEventTs > 1000) {
    visits.unshift({
      t: firstEventTs,
      screen: 'sessionStart',
      tab: '',
      tabModule: '',
      module: 'Page load and sign-in (before the first screen was logged)',
      journey: '',
      loadMs: null,
      errors: [],
      masked: 0,
      maskedEvents: [],
      ajax: [],
      actions: [],
    });
  }

  const lastEventTs = Math.max(
    meta.endedAt || 0,
    ...ajax.map((a) => a.timestamp),
    ...errors.map((e) => e.timestamp),
    visits.length ? visits[visits.length - 1].t : 0
  );

  // 2) visit end, repeat counters, idle flags, virtual timeline
  const seen = {};
  let vCursor = 0;
  visits.forEach((v, i) => {
    v.index = i;
    v.end = i + 1 < visits.length ? visits[i + 1].t : Math.max(lastEventTs, v.t + 1000);
    v.realDur = Math.max(0, v.end - v.t);
    const key = `${v.screen}|${v.tab}`;
    seen[key] = (seen[key] || 0) + 1;
    v.nth = seen[key];
    v.idle = v.realDur > IDLE_MS;
    v.vDur = v.idle ? IDLE_VIRTUAL_MS : Math.max(MIN_VISIT_VIRTUAL_MS, v.realDur);
    v.vStart = vCursor;
    vCursor += v.vDur;
    v.from = i > 0 ? visits[i - 1] : null;
  });
  const totalVirtual = vCursor;

  // 3) attach errors, masked errors and AJAX calls to the visit they happened in
  if (visits.length) {
    errors.forEach((e) => {
      visits[visitIndexAt(visits, e.timestamp)].errors.push(e);
    });
    maskedSeries.forEach((b) => {
      const mv = visits[visitIndexAt(visits, b.ts)];
      mv.masked += b.count;
      mv.maskedEvents.push(b);
    });
    ajax.forEach((a) => {
      visits[visitIndexAt(visits, a.timestamp)].ajax.push(a);
    });
    actions.forEach((a) => {
      visits[visitIndexAt(visits, a.timestamp)].actions.push(a);
    });
  }

  // 4) map a real timestamp <-> virtual playback position
  function toVirtual(ts) {
    if (!visits.length) return 0;
    const v = visits[visitIndexAt(visits, ts)];
    const rel = Math.max(0, ts - v.t);
    if (!v.idle) return v.vStart + Math.min(rel, v.vDur);
    if (rel <= IDLE_LEAD_MS) return v.vStart + rel;
    const frac = Math.min(1, (rel - IDLE_LEAD_MS) / Math.max(1, v.realDur - IDLE_LEAD_MS));
    return v.vStart + IDLE_LEAD_MS + frac * (v.vDur - IDLE_LEAD_MS);
  }

  function toReal(pos) {
    if (!visits.length) return 0;
    let v = visits[0];
    for (let i = 0; i < visits.length; i++) {
      if (visits[i].vStart <= pos) v = visits[i];
      else break;
    }
    const into = Math.min(Math.max(0, pos - v.vStart), v.vDur);
    if (!v.idle) return v.t + Math.min(into, v.realDur);
    if (into <= IDLE_LEAD_MS) return v.t + into;
    const frac = (into - IDLE_LEAD_MS) / Math.max(1, v.vDur - IDLE_LEAD_MS);
    return v.t + IDLE_LEAD_MS + frac * (v.realDur - IDLE_LEAD_MS);
  }

  // 5) summary
  const idleMs = visits.filter((v) => v.idle).reduce((n, v) => n + v.realDur, 0);
  const startedAt = meta.startedAt || (visits[0] && visits[0].t) || 0;
  const endedAt = meta.endedAt || lastEventTs;
  const screens = {};
  visits.forEach((v) => {
    const s = (screens[v.screen] = screens[v.screen] || {
      screen: v.screen,
      firstIndex: v.index,
      firstT: v.t,
      visits: 0,
      timeMs: 0,
      loads: [],
      errors: 0,
      masked: 0,
    });
    s.visits += 1;
    s.timeMs += v.idle ? 0 : v.realDur;
    if (v.loadMs != null) s.loads.push(v.loadMs);
    s.errors += v.errors.length;
    s.masked += v.masked;
  });
  const screenRows = Object.values(screens).map((s) => ({
    ...s,
    avgLoad: s.loads.length
      ? s.loads.reduce((a, b) => a + b, 0) / s.loads.length
      : null,
    maxLoad: s.loads.length ? Math.max(...s.loads) : null,
  }));

  // group real errors by hash + message
  const groups = {};
  errors.forEach((e) => {
    const k = `${e.stackHash}|${e.errorMessage}`;
    const g = (groups[k] = groups[k] || {
      key: k,
      message: e.errorMessage,
      errorClass: e.errorClass,
      stackTrace: e.stackTrace || '',
      count: 0,
      first: e.timestamp,
      last: e.timestamp,
      screens: new Set(),
    });
    g.count += 1;
    g.last = e.timestamp;
    if (!g.stackTrace && e.stackTrace) g.stackTrace = e.stackTrace;
    if (visits.length) g.screens.add(visits[visitIndexAt(visits, e.timestamp)].screen);
  });
  // Same message arrives with different hashes; fold those together for display.
  const merged = {};
  Object.values(groups).forEach((g) => {
    const m = (merged[g.message] = merged[g.message] || {
      ...g,
      screens: new Set(),
      count: 0,
    });
    m.count += g.count;
    m.first = Math.min(m.first, g.first);
    m.last = Math.max(m.last, g.last);
    if (!m.stackTrace && g.stackTrace) m.stackTrace = g.stackTrace;
    g.screens.forEach((s) => m.screens.add(s));
  });
  const errorGroups = Object.values(merged)
    .map((g) => ({ ...g, screens: [...g.screens] }))
    .sort((a, b) => b.count - a.count);

  const maskedTotal = maskedSeries.reduce((n, b) => n + b.count, 0);

  return {
    visits,
    totalVirtual,
    toVirtual,
    toReal,
    startedAt,
    endedAt,
    idleMs,
    activeMs: Math.max(0, endedAt - startedAt - idleMs),
    screenRows,
    errorGroups,
    realErrorCount: errors.length,
    maskedTotal,
    actions,
    actionCount: actions.length,
    rageClicks: actions.filter((a) => a.rageClick).length,
    deadClicks: actions.filter((a) => a.deadClick).length,
    errorClicks: actions.filter((a) => a.errorClick).length,
    errors,
    ajax,
    /** The user action that most recently preceded `ts` (within windowMs). */
    actionBefore: (ts, windowMs = 3000) => {
      let found = null;
      for (let i = 0; i < actions.length; i++) {
        if (actions[i].timestamp <= ts) found = actions[i];
        else break;
      }
      return found && ts - found.timestamp <= windowMs ? found : null;
    },
    ajaxCount: ajax.length,
    ajaxFailed: ajax.filter((a) => isFailedAjax(a.httpResponseCode)).length,
    loops: visits.filter((v) => v.nth > 1).length,
    visitIndexAt: (ts) => visitIndexAt(visits, ts),
  };
}

/** When a selected event happened (ms), whatever its kind; the AJAX selection wraps the call as { a, v }. */
export function selectionTime(sel) {
  if (!sel || !sel.item) return null;
  const e = sel.type === 'ajax' ? sel.item.a : sel.item;
  return (e && e.timestamp) || null;
}
