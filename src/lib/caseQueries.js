import { esc, runIn, sinceClause } from './nrql';
import { MASKED_ERROR_MESSAGE, SESSION_EVENT_TYPES } from './config';

const NAV_ACTIONS = [
  'navigationLog',
  'navigationLogSkipped',
  'upxScreenArrival',
  'screenViewCompleted',
  'upxBrowserRouteStarted',
  'upxBrowserRouteArrived',
  'upxBrowserRouteSuperseded',
  'upxBrowserRouteExpired',
  'upxBrowserRequestCompleted',
  'signatureCompleted',
  'docusignExperienceStarted',
  'docusignUrlAvailable',
  'docusignSdkInitialized',
  'docusignReady',
  'docusignSessionEnded',
  'docusignIntegrationError',
];

const FIELDS = [
  // identification
  'timestamp', 'actionName', 'scriptRelease', 'instrumentationVersion',
  'caseGUID', 'caseId', 'policyId', 'goCode', 'agentCode', 'userRole', 'session',
  // screen navigation
  'previousScreen', 'currentScreen', 'moduleName', 'moduleId', 'previousModuleName',
  'previousModuleId', 'navigationId', 'screenTransitionId', 'arrivalSource',
  // recorded navigation timing
  'transitionDurationMs', 'screenLoadDurationMs', 'timeToLoadScreen',
  'screenArrivalLatencyMs', 'navStartTimestamp', 'navEndTimestamp', 'screenReadySignal',
  'screenReadyConfirmed', 'timingValid', 'timingInvalidReason',
  // time spent on screen
  'screenViewId', 'screenDurationMs', 'screenForegroundDurationMs', 'screenViewEndReason',
  // browser routing
  'routeId', 'routeTrigger', 'routeConfidence', 'sourceScreen', 'routeArrivalDurationMs',
  'routeTimingValid', 'routeTimingInvalidReason', 'routeArrivalBoundary', 'routeAgeMs',
  'replacementTrigger', 'routeExpiryReason',
  // API and Unqork module performance
  'requestId', 'requestModuleId', 'requestModuleName', 'moduleList', 'requestPurpose',
  'requestCategory', 'requestHost', 'requestPath', 'requestMethod', 'requestStartTimestamp',
  'requestEndTimestamp', 'browserRequestDurationMs', 'requestStatusCode', 'requestOutcome',
  'requestStartScreen', 'requestEndScreen',
  // DocuSign
  'provider', 'signingExperienceId', 'sdkInitializationMs', 'sdkToReadyMs', 'mountToReadyMs',
  'signingExperienceDurationMs', 'signatureCompletionDurationMs', 'docusignSessionEndType',
  'backendConfirmed',
  // diagnostics and browser context
  'metadataReady', 'skipReason', 'hasReplay', 'hasTrace', 'deviceType', 'userAgentName',
  'userAgentOS', 'pageUrl',
];

const LOOKUP_JOIN = `
  LEFT JOIN (
    FROM lookup(UPX_Module_Name_Lookup)
    SELECT moduleId AS lookupModuleId, moduleName AS requestModuleName, moduleList
    LIMIT MAX
  ) ON requestModuleId = lookupModuleId`;

/** [from, to] in ms for a platform time-picker value. */
function rangeBounds(timeRange) {
  const now = Date.now();
  if (timeRange && timeRange.begin_time && timeRange.end_time) {
    return { from: timeRange.begin_time, to: timeRange.end_time };
  }
  if (timeRange && timeRange.duration) return { from: now - timeRange.duration, to: now };
  return { from: now - 24 * 60 * 60 * 1000, to: now };
}

/**
 * Navigation / routing / request / DocuSign events for the CASE this session
 * belongs to (the same filter the customer's dashboard uses: caseGUID + app
 * entity) over the time picker's range. The caseGUID is looked up from the
 * session first; if the session has none, we fall back to the session itself.
 * All navigationLog rows are returned; `whyFiltered` marks the ones that are
 * not clean, validly-timed screen transitions.
 */
export async function fetchCaseEvents({ app, session, window, timeRange, caseGUID: pinnedGUID }) {
  const guid = app && app.guid ? esc(app.guid) : '';
  const entity = guid ? `AND entityGuid = '${guid}'` : '';
  const sessionWindow = `SINCE ${Math.floor(window.fromMs / 1000)} UNTIL ${Math.ceil(window.toMs / 1000)}`;

  // `pinnedGUID` is the case picked in the session's case filter; without one, the session's latest case.
  const caseRows = await runIn(app, pinnedGUID
    ? `
    SELECT latest(caseGUID) AS caseGUID, latest(caseId) AS caseId
    FROM PageAction
    WHERE caseGUID = '${esc(pinnedGUID)}' AND caseId IS NOT NULL AND caseId != '' ${entity}
    ${sessionWindow}`
    : `
    SELECT latest(caseGUID) AS caseGUID, latest(caseId) AS caseId
    FROM PageAction
    WHERE session = '${esc(session)}' AND caseGUID IS NOT NULL AND caseGUID != '' ${entity}
    ${sessionWindow}`);
  const caseGUID = pinnedGUID || (caseRows[0] && caseRows[0].caseGUID) || '';
  const caseId = (caseRows[0] && caseRows[0].caseId) || '';

  const scope = caseGUID
    ? `caseGUID = '${esc(caseGUID)}'`
    : `session = '${esc(session)}'`;
  const range = caseGUID && timeRange ? sinceClause(timeRange) : sessionWindow;
  const bounds =
    caseGUID && timeRange ? rangeBounds(timeRange) : { from: window.fromMs, to: window.toMs };
  const actions = NAV_ACTIONS.map((a) => `'${a}'`).join(', ');

  const build = (join) => `
    FROM PageAction ${join}
    SELECT ${FIELDS.map((f) => (f === 'timestamp' ? f : `\`${f}\``)).join(', ')},
      transitionDurationMs / 1000 AS 'Recorded Transition Seconds'
    WHERE ${scope} ${entity}
      AND actionName IN (${actions})
    ORDER BY timestamp ASC
    LIMIT MAX
    ${range}`;

  try {
    return { rows: await runIn(app, build(LOOKUP_JOIN)), lookup: true, caseGUID, caseId, bounds };
  } catch (e) {
    // The module-name lookup may not exist in every account; retry without it.
    return { rows: await runIn(app, build('')), lookup: false, caseGUID, caseId, bounds };
  }
}

/**
 * Why a navigationLog row is not a clean screen transition, or '' if it is one.
 * (First screen, tab-only change, or a transition whose timing could not be measured.)
 */
export function whyFiltered(r) {
  if (r.actionName !== 'navigationLog') return '';
  if (!r.currentScreen) return 'no current screen';
  if (!r.previousScreen) return 'first screen (no previous screen)';
  if (r.previousScreen === r.currentScreen) return 'same screen (tab change)';
  if (!r.navigationId) return 'no navigationId';
  if (r.timingValid !== true) return `invalid timing${r.timingInvalidReason ? `: ${r.timingInvalidReason}` : ''}`;
  if (r.transitionDurationMs == null) return 'no transition duration';
  return '';
}

const MIN_BASELINE_SAMPLES = 10;

/**
 * What "normal" looks like: p50/p75/p95 recorded transition time per screen for
 * this app over the last 7 days. Screens with too few samples get no baseline.
 */
async function loadBaseline(app) {
  const where =
    app && app.guid ? `entityGuid = '${esc(app.guid)}'` : `appName = '${esc(app.name)}'`;
  const rows = await runIn(app, `
    SELECT count(*), percentile(transitionDurationMs, 50, 75, 95)
    FROM PageAction
    WHERE ${where} AND actionName = 'navigationLog'
      AND timingValid IS TRUE AND transitionDurationMs IS NOT NULL
      AND previousScreen != currentScreen
    FACET currentScreen LIMIT 100 SINCE 7 days ago`);
  const out = {};
  rows.forEach((r) => {
    const p = r['percentile.transitionDurationMs'] || {};
    if (!r.currentScreen || r.count < MIN_BASELINE_SAMPLES || p['50'] == null) return;
    out[r.currentScreen] = { count: r.count, p50: p['50'], p75: p['75'], p95: p['95'] };
  });
  return out;
}

const BASELINE_TTL_MS = 10 * 60 * 1000;
const baselineCache = new Map();

/**
 * Normal load times per screen. The same numbers serve every session of an app,
 * so they are fetched once and reused for 10 minutes while people click around.
 */
export function fetchBaseline({ app }) {
  const key = `${(app && app.accountId) || ''}:${(app && (app.guid || app.name)) || ''}`;
  const hit = baselineCache.get(key);
  if (hit && Date.now() - hit.at < BASELINE_TTL_MS) return hit.promise;
  const promise = loadBaseline(app).catch((e) => {
    baselineCache.delete(key); // do not cache failures
    throw e;
  });
  baselineCache.set(key, { at: Date.now(), promise });
  return promise;
}

/** A screen load this slow (ms) is counted as a slow load in the case picker. */
const SLOW_LOAD_MS = 2000;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Who, when and how many errors for each session of a case. The navigation events only say
 * where a session went, so one extra query looks the sessions up (they are already known from
 * the events). Returns { [sessionId]: { startedAt, endedAt, userId, userRole, realErrors, maskedErrors } }.
 * `startedAt` / `endedAt` are the session's real start and end, which is what the session page needs to open it.
 */
export async function fetchCaseSessions({ app, sessions, fromMs, toMs }) {
  const ids = [...new Set(sessions)].filter(Boolean).slice(0, 50);
  if (!ids.length) return {};
  const masked = `'${esc(MASKED_ERROR_MESSAGE)}'`;
  const rows = await runIn(app, `
    SELECT min(timestamp) AS startedAt, max(timestamp) AS endedAt,
      latest(\`enduser.id\`) AS userId, latest(userRole) AS userRole,
      filter(count(*), WHERE eventType() = 'JavaScriptError' AND errorMessage != ${masked}) AS realErrors,
      filter(count(*), WHERE eventType() = 'JavaScriptError' AND errorMessage = ${masked}) AS maskedErrors
    FROM ${SESSION_EVENT_TYPES.join(', ')}
    WHERE appName = '${esc(app.name)}' AND session IN (${ids.map((i) => `'${esc(i)}'`).join(', ')})
    FACET session LIMIT MAX
    SINCE ${Math.floor((fromMs - DAY_MS) / 1000)} UNTIL ${Math.ceil((toMs + DAY_MS) / 1000)}`);
  const out = {};
  rows.forEach((r) => {
    const id = Array.isArray(r.facet) ? r.facet[0] : r.session || r.facet;
    if (id) out[id] = { startedAt: r.startedAt, endedAt: r.endedAt, userId: r.userId || '', userRole: r.userRole || '', realErrors: r.realErrors || 0, maskedErrors: r.maskedErrors || 0 };
  });
  return out;
}

/**
 * Every case this session touched, from the session's own events: [{ caseId, caseGUID, events, first, last,
 * temp }]. A session often works on several cases in a row, or on a temporary ID before the real case
 * number exists (caseGUID starting with TEMPID), so the Case view can say what it is not showing.
 */
export async function fetchSessionCases({ app, session, window }) {
  const rows = await runIn(app, `
    SELECT count(*) AS events, min(timestamp) AS first, max(timestamp) AS last
    FROM PageAction
    WHERE appName = '${esc(app.name)}' AND session = '${esc(session)}' AND caseGUID IS NOT NULL AND caseGUID != ''
    FACET caseGUID, caseId LIMIT 50
    SINCE ${Math.floor(window.fromMs / 1000)} UNTIL ${Math.ceil(window.toMs / 1000)}`);
  // What went wrong in each case, so the picker can say which ones are worth opening. Every event type
  // carries caseGUID. A failure here only drops the badges; the list still works.
  const masked = `'${esc(MASKED_ERROR_MESSAGE)}'`;
  const problems = {};
  try {
    const pr = await runIn(app, `
      SELECT
        filter(count(*), WHERE eventType() = 'JavaScriptError' AND errorMessage != ${masked}) AS errors,
        filter(count(*), WHERE eventType() = 'AjaxRequest' AND (httpResponseCode >= 400 OR httpResponseCode = 0)) AS failedRequests,
        filter(count(*), WHERE eventType() = 'PageAction' AND actionName = 'navigationLog' AND transitionDurationMs >= ${SLOW_LOAD_MS}) AS slowLoads,
        filter(latest(currentScreen), WHERE actionName IN ('navigationLog', 'upxScreenArrival') AND currentScreen IS NOT NULL) AS lastScreen
      FROM PageAction, JavaScriptError, AjaxRequest
      WHERE appName = '${esc(app.name)}' AND session = '${esc(session)}' AND caseGUID IS NOT NULL AND caseGUID != ''
      FACET caseGUID LIMIT 50
      SINCE ${Math.floor(window.fromMs / 1000)} UNTIL ${Math.ceil(window.toMs / 1000)}`);
    pr.forEach((r) => {
      const g = Array.isArray(r.facet) ? r.facet[0] : r.caseGUID || r.facet;
      if (g) problems[g] = { errors: r.errors || 0, failedRequests: r.failedRequests || 0, slowLoads: r.slowLoads || 0, deadClicks: 0, rageClicks: 0, lastScreen: r.lastScreen || '' };
    });
  } catch (e) {
    // no badges
  }
  // Dead and rage clicks per case, so a case with them reads as troubled here the same as on the Overview.
  try {
    const cr = await runIn(app, `
      SELECT filter(count(*), WHERE rageClick = true) AS rage, filter(count(*), WHERE deadClick = true) AS dead
      FROM UserAction
      WHERE appName = '${esc(app.name)}' AND session = '${esc(session)}' AND caseGUID IS NOT NULL AND caseGUID != ''
        AND (rageClick = true OR deadClick = true)
      FACET caseGUID LIMIT 50
      SINCE ${Math.floor(window.fromMs / 1000)} UNTIL ${Math.ceil(window.toMs / 1000)}`);
    cr.forEach((r) => {
      const g = Array.isArray(r.facet) ? r.facet[0] : r.caseGUID || r.facet;
      if (!g) return;
      problems[g] = problems[g] || { errors: 0, failedRequests: 0, slowLoads: 0, lastScreen: '' };
      problems[g].rageClicks = r.rage || 0;
      problems[g].deadClicks = r.dead || 0;
    });
  } catch (e) {
    // no click badges
  }
  // Whether each case has been signed, in this session or any other (everything stored: 8 days).
  const signed = {};
  try {
    const guids = [...new Set(rows.map((r) => (Array.isArray(r.facet) ? r.facet[0] : r.caseGUID)).filter(Boolean))];
    if (guids.length) {
      const sr = await runIn(app, `
        SELECT filter(count(*), WHERE actionName = 'signatureCompleted') AS signed FROM PageAction
        WHERE appName = '${esc(app.name)}' AND caseGUID IN (${guids.map((g) => `'${esc(g)}'`).join(', ')})
        FACET caseGUID LIMIT MAX SINCE 8 days ago`);
      sr.forEach((r) => {
        const g = Array.isArray(r.facet) ? r.facet[0] : r.caseGUID || r.facet;
        if (g && (r.signed || 0) > 0) signed[g] = true;
      });
    }
  } catch (e) {
    // no status
  }
  // The same case can come back more than once: its first events are logged with the caseGUID but
  // before the case number is known (an empty caseId). Merge by caseGUID so a case is listed once.
  const byGuid = {};
  rows.forEach((r) => {
    const f = Array.isArray(r.facet) ? r.facet : [r.caseGUID, r.caseId];
    const caseGUID = f[0] || '';
    if (!caseGUID) return;
    const c = (byGuid[caseGUID] = byGuid[caseGUID] || {
      caseGUID,
      caseId: '',
      events: 0,
      first: Infinity,
      last: 0,
      temp: /^TEMPID/i.test(caseGUID),
      problems: problems[caseGUID] || null,
      signed: Boolean(signed[caseGUID]),
      lastScreen: (problems[caseGUID] && problems[caseGUID].lastScreen) || '',
    });
    c.caseId = c.caseId || f[1] || '';
    c.events += r.events || 0;
    c.first = Math.min(c.first, r.first);
    c.last = Math.max(c.last, r.last);
  });
  const sorted = Object.values(byGuid).sort((a, b) => a.first - b.first);
  sorted.forEach((c) => {
    c.guids = [c.caseGUID];
  });
  return mergeTempCases(sorted);
}

/** A temporary ID this close before a real case number is taken as the start of that same case. */
const TEMP_JOIN_GAP_MS = 5 * 60 * 1000;

/**
 * An application starts a case under a temporary ID (sometimes several in a row) and gets the real case number a
 * little later in the same flow, so the temporary IDs that directly precede a real case are folded into it: one entry covering
 * both, with `guids` listing every caseGUID it stands for (the real one first) and `startedAsTemp` set.
 * A temporary ID with no real case after it stays on its own.
 */
function mergeTempCases(sorted) {
  const out = [];
  let pending = []; // temporary IDs in a row, waiting to see whether a real case follows
  const flush = () => {
    out.push(...pending);
    pending = [];
  };
  sorted.forEach((c) => {
    const gapFromLast = pending.length ? c.first - pending[pending.length - 1].last : 0;
    if (pending.length && gapFromLast > TEMP_JOIN_GAP_MS) flush(); // too far apart to be the same flow
    if (c.temp) {
      pending.push(c);
      return;
    }
    if (!pending.length) {
      out.push(c);
      return;
    }
    // one or several temporary IDs in a row, then the real case: they are all that one case
    const temps = pending;
    pending = [];
    out.push({
      ...c,
      guids: [c.caseGUID, ...temps.flatMap((t) => t.guids)],
      events: c.events + temps.reduce((n, t) => n + t.events, 0),
      first: Math.min(c.first, ...temps.map((t) => t.first)),
      last: Math.max(c.last, ...temps.map((t) => t.last)),
      startedAsTemp: true,
      signed: c.signed || temps.some((t) => t.signed),
      lastScreen: c.lastScreen || temps.map((t) => t.lastScreen).filter(Boolean).pop() || '',
      problems: temps.reduce((acc, t) => addProblems(t.problems, acc), c.problems),
    });
  });
  flush();
  return out;
}

function addProblems(a, b) {
  if (!a || !b) return a || b || null;
  return {
    errors: a.errors + b.errors,
    failedRequests: a.failedRequests + b.failedRequests,
    slowLoads: a.slowLoads + b.slowLoads,
    deadClicks: (a.deadClicks || 0) + (b.deadClicks || 0),
    rageClicks: (a.rageClicks || 0) + (b.rageClicks || 0),
  };
}
