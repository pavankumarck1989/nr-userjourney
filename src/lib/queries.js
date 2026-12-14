import { APP_NAME_FILTER, MASKED_ERROR_MESSAGE, SESSION_EVENT_TYPES } from './config';
import { esc, runIn, runNrql, sinceClause } from './nrql';

/**
 * One row per browser session, with user, device, case and error counts.
 * Filters that NRQL can express are pushed down; the duration filter is
 * applied client-side because NRQL has no HAVING clause.
 */
export async function fetchSessions({ app, timeRange, userRole, userId }) {
  const where = [`appName = '${esc(app.name)}'`, 'session IS NOT NULL'];
  if (userRole && userRole !== 'ALL') {
    where.push(`userRole = '${esc(userRole)}'`);
  }
  if (userId) {
    where.push(`\`enduser.id\` LIKE '%${esc(String(userId).slice(0, 100))}%'`);
  }

  const nrql = `
    SELECT
      min(timestamp) AS startedAt,
      max(timestamp) AS endedAt,
      latest(\`enduser.id\`) AS userId,
      latest(userRole) AS userRole,
      latest(deviceType) AS device,
      latest(userAgentName) AS browser,
      latest(userAgentOS) AS os,
      filter(latest(caseId), WHERE caseId IS NOT NULL AND caseId != '') AS caseId,
      filter(latest(caseGUID), WHERE caseGUID IS NOT NULL AND caseGUID != '') AS caseGUID,
      filter(count(*), WHERE eventType() = 'JavaScriptError') AS errors,
      filter(count(*), WHERE eventType() = 'JavaScriptError' AND errorMessage != '${esc(MASKED_ERROR_MESSAGE)}') AS realErrors,
      filter(count(*), WHERE eventType() = 'AjaxRequest' AND (httpResponseCode >= 400 OR httpResponseCode = 0)) AS failedRequests,
      filter(count(*), WHERE actionName = 'navigationLog' AND transitionDurationMs >= 2000) AS slowLoads,
      filter(count(*), WHERE actionName = 'signatureCompleted') AS signed,
      filter(latest(currentScreen), WHERE actionName = 'navigationLog' AND currentScreen IS NOT NULL) AS lastScreen,
      filter(count(*), WHERE actionName = 'navigationLog') AS navs,
      filter(count(*), WHERE actionName = 'upxScreenArrival') AS arrivals,
      filter(count(*), WHERE eventType() = 'BrowserInteraction') AS interactions
    FROM ${SESSION_EVENT_TYPES.join(', ')}
    WHERE ${where.join(' AND ')}
    FACET session
    LIMIT MAX
    ${sinceClause(timeRange)}
  `;

  const rows = await runIn(app, nrql);
  const sessions = rows.map((r) => ({
    session: r.session,
    startedAt: r.startedAt,
    endedAt: r.endedAt,
    durationMs: Math.max(0, (r.endedAt || 0) - (r.startedAt || 0)),
    userId: r.userId || '—',
    userRole: r.userRole || '',
    roleFromOtherSession: false,
    device: r.device || '',
    browser: r.browser || '',
    os: r.os || '',
    caseId: r.caseId || '',
    caseGUID: r.caseGUID || '',
    cases: [], // every case the session worked on: [{ caseGUID, caseId }], oldest first
    // 'known' = a case number; 'pending' = on a case that has no number yet; 'none' = no case at all
    caseState: 'none',
    errors: r.errors || 0,
    realErrors: r.realErrors || 0,
    failedRequests: r.failedRequests || 0,
    slowLoads: r.slowLoads || 0,
    signed: r.signed || 0,
    lastScreen: r.lastScreen || '',
    rageClicks: 0,
    deadClicks: 0,
    errorClicks: 0,
    // screens: navigationLog events when the app sends them, otherwise page loads and route changes
    navs: Math.max(r.navs || 0, r.arrivals || 0) || r.interactions || 0,
  }));
  fillUserTypes(sessions);
  await Promise.all([fillUserTypesFromHistory(app, sessions), fillSessionCases(app, sessions, timeRange)]);
  await Promise.all([fillClickCounts(app, sessions, timeRange), fillCaseNumbers(app, sessions), fillCaseStates(app, sessions)]);
  return sessions;
}

// A new case is created when the application moves on from this screen (where it is first started under a
// temporary ID) and receives its real caseGUID. Cases first seen anywhere else were opened, not created.
const NEW_CASE_FROM_SCREEN = 'applicationTypeAndParties';
// A creation is the case's first real-GUID event, so it must come this soon after the case's first event.
const NEW_CASE_GRACE_MS = 2 * 60 * 1000;
const NEW_CASE_LOOKBACK_MS = 8 * 24 * 60 * 60 * 1000; // data is kept for 8 days
const NEW_CASE_CHUNK = 100;

/**
 * The first event ever stored (up to 8 days back) for each of these cases, as { caseGUID: timestamp }.
 * The case list only sees events inside the time range, so a case that began before it would look as if
 * it started at the range's edge. Returns null if the lookup fails.
 */
async function fetchFirstEvents(app, guids) {
  const first = {};
  try {
    for (let i = 0; i < guids.length; i += NEW_CASE_CHUNK) {
      const ids = guids.slice(i, i + NEW_CASE_CHUNK).map((g) => `'${esc(g)}'`).join(', ');
      // eslint-disable-next-line no-await-in-loop
      const rows = await runIn(app, `
        SELECT min(timestamp) AS first FROM ${SESSION_EVENT_TYPES.join(', ')}
        WHERE appName = '${esc(app.name)}' AND caseGUID IN (${ids})
        FACET caseGUID LIMIT MAX SINCE 8 days ago`);
      rows.forEach((r) => {
        const g = Array.isArray(r.facet) ? r.facet[0] : r.caseGUID || r.facet;
        if (g && r.first) first[g] = r.first;
      });
    }
  } catch (e) {
    return null;
  }
  return first;
}

/**
 * One row per case (caseGUID) in the time range: when it started and ended, its real errors, whether it
 * was completed, and whether it was created in the range.
 *
 * Completed: the case has a `signatureCompleted` event in the range.
 * Created: the case went through the new-case handoff (`NEW_CASE_FROM_SCREEN` to another screen), and that
 * handoff came within `NEW_CASE_GRACE_MS` of the case's very first event. That first event is looked up over
 * everything stored (8 days), not just the range, so a case begun earlier that someone merely reopens and
 * passes through that screen is not counted. If that lookup fails, the first event inside the range is used.
 *
 * Temporary cases (caseGUID starting with TEMPID, logged before a case number exists) are left out, so
 * each real case is counted once.
 */
export async function fetchCases({ app, timeRange, userRole, userId }) {
  const where = [`appName = '${esc(app.name)}'`, "caseGUID IS NOT NULL AND caseGUID != '' AND caseGUID NOT LIKE 'TEMPID%'"];
  if (userRole && userRole !== 'ALL') where.push(`userRole = '${esc(userRole)}'`);
  if (userId) where.push(`\`enduser.id\` LIKE '%${esc(String(userId).slice(0, 100))}%'`);

  const rows = await runIn(app, `
    SELECT
      min(timestamp) AS startedAt,
      max(timestamp) AS endedAt,
      filter(min(timestamp), WHERE actionName = 'signatureCompleted') AS signedAt,
      filter(min(timestamp), WHERE actionName = 'navigationLog' AND previousScreen = '${esc(NEW_CASE_FROM_SCREEN)}'
        AND currentScreen != '${esc(NEW_CASE_FROM_SCREEN)}') AS createdAt,
      filter(count(*), WHERE eventType() = 'JavaScriptError' AND errorMessage != '${esc(MASKED_ERROR_MESSAGE)}') AS realErrors
    FROM ${SESSION_EVENT_TYPES.join(', ')}
    WHERE ${where.join(' AND ')}
    FACET caseGUID
    LIMIT MAX
    ${sinceClause(timeRange)}
  `);
  // Only the cases that passed through the handoff close to the edge of what the range shows need the
  // full-history check; the rest are either clearly not created or clearly created inside the range.
  const near = (r) => r.createdAt && r.createdAt - r.startedAt <= NEW_CASE_GRACE_MS;
  const candidates = rows.filter(near).map((r) => (Array.isArray(r.facet) ? r.facet[0] : r.caseGUID || r.facet));
  const firstEver = candidates.length ? await fetchFirstEvents(app, candidates) : {};
  return rows.map((r) => {
    const guid = Array.isArray(r.facet) ? r.facet[0] : r.caseGUID || r.facet;
    const began = (firstEver && firstEver[guid]) || r.startedAt;
    return {
      startedAt: r.startedAt,
      endedAt: r.endedAt,
      signedAt: r.signedAt || null,
      completed: Boolean(r.signedAt),
      createdAt: r.createdAt || null,
      created: Boolean(near(r)) && r.createdAt - Math.min(began, r.startedAt) <= NEW_CASE_GRACE_MS,
      realErrors: r.realErrors || 0,
    };
  });
}

/**
 * Some sessions carry no user type on any event. When the same user has a type in another session
 * listed here, use it (marked, so the page can say where it came from); otherwise leave it empty.
 */
function fillUserTypes(sessions) {
  const roleOf = {};
  sessions.forEach((s) => {
    if (s.userRole && s.userId !== '—') roleOf[s.userId] = s.userRole;
  });
  sessions.forEach((s) => {
    if (!s.userRole && roleOf[s.userId]) {
      s.userRole = roleOf[s.userId];
      s.roleFromOtherSession = true;
    }
  });
}

// Data is kept for 8 days, so that is as far back as a case can be looked up.
/**
 * Sessions that still have no user type after looking at the other sessions listed: ask for the same user's
 * type on any of their events in everything that is stored (8 days), whatever the filters or time range of the
 * list. Marked like the other borrowed types (shown with a *), because it comes from a different session.
 */
async function fillUserTypesFromHistory(app, sessions) {
  const missing = [...new Set(sessions.filter((s) => !s.userRole && s.userId && s.userId !== '—').map((s) => s.userId))];
  if (!missing.length) return;
  const roleOf = {};
  try {
    for (let i = 0; i < missing.length; i += 100) {
      const ids = missing.slice(i, i + 100).map((u) => `'${esc(String(u).slice(0, 100))}'`).join(', ');
      // eslint-disable-next-line no-await-in-loop
      const rows = await runIn(app, `
        SELECT latest(userRole) AS role FROM ${SESSION_EVENT_TYPES.join(', ')}
        WHERE appName = '${esc(app.name)}' AND \`enduser.id\` IN (${ids}) AND userRole IS NOT NULL AND userRole != ''
        FACET \`enduser.id\` LIMIT MAX SINCE 8 days ago`);
      rows.forEach((r) => {
        const id = Array.isArray(r.facet) ? r.facet[0] : r.facet || r['enduser.id'];
        if (id && r.role) roleOf[id] = r.role;
      });
    }
  } catch (e) {
    return; // the types just stay empty
  }
  sessions.forEach((s) => {
    if (!s.userRole && roleOf[s.userId]) {
      s.userRole = roleOf[s.userId];
      s.roleFromOtherSession = true;
    }
  });
}

const CASE_LOOKBACK = '8 days ago';
const GUID_CHUNK = 100;

/**
 * Every case each session worked on, not just the last one, with what happened in each: real errors,
 * failed requests, slow loads and whether it was signed. A temporary ID is folded into the real case
 * that follows it (the same case, before its number existed). If this lookup fails the list falls back
 * to the single case read with the sessions.
 */
async function fillSessionCases(app, sessions, timeRange) {
  sessions.forEach((s) => {
    s.cases = s.caseGUID
      ? [{ caseGUID: s.caseGUID, guids: [s.caseGUID], caseId: s.caseId, signed: s.signed > 0, lastScreen: s.lastScreen, realErrors: s.realErrors, failedRequests: s.failedRequests, slowLoads: s.slowLoads }]
      : [];
  });
  try {
    const rows = await runIn(app, `
      SELECT min(timestamp) AS first,
        filter(latest(caseId), WHERE caseId IS NOT NULL AND caseId != '') AS caseId,
        filter(count(*), WHERE actionName = 'signatureCompleted') AS signed,
        filter(count(*), WHERE eventType() = 'JavaScriptError' AND errorMessage != '${esc(MASKED_ERROR_MESSAGE)}') AS realErrors,
        filter(count(*), WHERE eventType() = 'AjaxRequest' AND (httpResponseCode >= 400 OR httpResponseCode = 0)) AS failedRequests,
        filter(count(*), WHERE actionName = 'navigationLog' AND transitionDurationMs >= 2000) AS slowLoads,
        filter(latest(currentScreen), WHERE actionName IN ('navigationLog', 'upxScreenArrival') AND currentScreen IS NOT NULL) AS lastScreen
      FROM PageAction, JavaScriptError, AjaxRequest
      WHERE appName = '${esc(app.name)}' AND session IS NOT NULL AND caseGUID IS NOT NULL AND caseGUID != ''
      FACET session, caseGUID
      LIMIT MAX
      ${sinceClause(timeRange)}`);
    const by = {};
    rows.forEach((r) => {
      const f = Array.isArray(r.facet) ? r.facet : [r.session, r.caseGUID];
      if (!f[0] || !f[1]) return;
      (by[f[0]] = by[f[0]] || []).push({
        caseGUID: f[1],
        guids: [f[1]],
        caseId: r.caseId || '',
        first: r.first,
        signed: (r.signed || 0) > 0,
        realErrors: r.realErrors || 0,
        failedRequests: r.failedRequests || 0,
        slowLoads: r.slowLoads || 0,
        lastScreen: r.lastScreen || '',
      });
    });
    sessions.forEach((s) => {
      const list = by[s.session];
      if (!list) return;
      list.sort((x, y) => x.first - y.first);
      const hasReal = list.some((c) => !/^TEMPID/i.test(c.caseGUID));
      if (!hasReal) {
        s.cases = list;
        return;
      }
      // fold each temporary ID into the real case that comes after it
      const out = [];
      let carry = null;
      list.forEach((c) => {
        if (/^TEMPID/i.test(c.caseGUID)) {
          carry = carry || { realErrors: 0, failedRequests: 0, slowLoads: 0, signed: false, lastScreen: '', guids: [] };
          carry.guids.push(c.caseGUID);
          carry.realErrors += c.realErrors;
          carry.failedRequests += c.failedRequests;
          carry.slowLoads += c.slowLoads;
          carry.signed = carry.signed || c.signed;
          carry.lastScreen = c.lastScreen || carry.lastScreen;
          return;
        }
        const merged = { ...c };
        if (carry) {
          merged.realErrors += carry.realErrors;
          merged.failedRequests += carry.failedRequests;
          merged.slowLoads += carry.slowLoads;
          merged.signed = merged.signed || carry.signed;
          merged.lastScreen = merged.lastScreen || carry.lastScreen || '';
          merged.guids = [...merged.guids, ...carry.guids];
          carry = null;
        }
        out.push(merged);
      });
      s.cases = out;
    });
  } catch (e) {
    // keep the single case read with the session list
  }
}

/**
 * Whether each case has been signed, wherever that happened: a case is often worked in several sessions,
 * and the one on this row may not be the one that signed it. Looks back over everything that is stored (8 days).
 */
async function fillCaseStates(app, sessions) {
  const guids = [...new Set(sessions.flatMap((s) => s.cases).map((c) => c.caseGUID))];
  const signed = {};
  try {
    for (let i = 0; i < guids.length; i += GUID_CHUNK) {
      const chunk = guids.slice(i, i + GUID_CHUNK).map((g) => `'${esc(g)}'`).join(', ');
      // eslint-disable-next-line no-await-in-loop
      const rows = await runIn(app, `
        SELECT filter(count(*), WHERE actionName = 'signatureCompleted') AS signed FROM PageAction
        WHERE appName = '${esc(app.name)}' AND caseGUID IN (${chunk})
        FACET caseGUID LIMIT MAX SINCE ${CASE_LOOKBACK}`);
      rows.forEach((r) => {
        const g = Array.isArray(r.facet) ? r.facet[0] : r.caseGUID || r.facet;
        if (g && (r.signed || 0) > 0) signed[g] = true;
      });
    }
  } catch (e) {
    return; // keep what this session itself showed
  }
  sessions.forEach((s) => {
    s.cases.forEach((c) => {
      if (signed[c.caseGUID]) c.signed = true;
    });
  });
}

/**
 * Rage, dead and error clicks per session and case. Selective, so it stays light; a failure just leaves
 * zeros. Each session gets the totals, and each of its cases gets the clicks logged under it (a temporary
 * ID counts for the real case it was folded into).
 */
async function fillClickCounts(app, sessions, timeRange) {
  sessions.forEach((s) => {
    s.rageClicks = 0;
    s.deadClicks = 0;
    s.errorClicks = 0;
  });
  let rows;
  try {
    rows = await runIn(app, `
      SELECT filter(count(*), WHERE rageClick = true) AS rage,
        filter(count(*), WHERE deadClick = true) AS dead,
        filter(count(*), WHERE errorClick = true) AS err
      FROM UserAction
      WHERE appName = '${esc(app.name)}' AND session IS NOT NULL AND (rageClick = true OR deadClick = true OR errorClick = true)
      FACET session, caseGUID LIMIT MAX
      ${sinceClause(timeRange)}`);
  } catch (e) {
    return; // the summary just leaves clicks out
  }
  const by = {};
  rows.forEach((r) => {
    const f = Array.isArray(r.facet) ? r.facet : [r.session, r.caseGUID];
    if (!f[0]) return;
    (by[f[0]] = by[f[0]] || []).push({ guid: f[1] || '', rage: r.rage || 0, dead: r.dead || 0, err: r.err || 0 });
  });
  sessions.forEach((s) => {
    const list = by[s.session] || [];
    list.forEach((x) => {
      s.rageClicks += x.rage;
      s.deadClicks += x.dead;
      s.errorClicks += x.err;
    });
    s.cases.forEach((c) => {
      c.rageClicks = 0;
      c.deadClicks = 0;
      list.filter((x) => (c.guids || [c.caseGUID]).includes(x.guid)).forEach((x) => {
        c.rageClicks += x.rage;
        c.deadClicks += x.dead;
      });
    });
  });
}

/**
 * Client sessions (and early agent events) often carry the case's caseGUID but not its number. Look
 * the number up from any event with the same caseGUID. A temporary id, or a GUID that never got a
 * number, is marked 'pending' instead of leaving the cell looking like there is no case.
 */
async function fillCaseNumbers(app, sessions) {
  const guids = [
    ...new Set(
      sessions.flatMap((s) => s.cases).filter((c) => !c.caseId && !/^TEMPID/i.test(c.caseGUID)).map((c) => c.caseGUID)
    ),
  ];
  const found = {};
  if (guids.length) {
    try {
      for (let i = 0; i < guids.length; i += GUID_CHUNK) {
        const chunk = guids.slice(i, i + GUID_CHUNK).map((g) => `'${esc(g)}'`).join(', ');
        // eslint-disable-next-line no-await-in-loop
        const rows = await runIn(app, `
          SELECT latest(caseId) AS caseId FROM PageAction
          WHERE caseGUID IN (${chunk}) AND caseId IS NOT NULL AND caseId != ''
          FACET caseGUID LIMIT MAX SINCE ${CASE_LOOKBACK}`);
        rows.forEach((r) => {
          const g = Array.isArray(r.facet) ? r.facet[0] : r.caseGUID || r.facet;
          if (g && r.caseId) found[g] = r.caseId;
        });
      }
    } catch (e) {
      // the list still works; those cases just stay marked as having no number yet
    }
  }
  sessions.forEach((s) => {
    s.cases.forEach((c) => {
      if (!c.caseId && found[c.caseGUID]) c.caseId = found[c.caseGUID];
    });
    const numbers = s.cases.map((c) => c.caseId).filter(Boolean);
    s.caseId = numbers.join(', ');
    s.caseState = numbers.length ? 'known' : s.cases.length ? 'pending' : 'none';
  });
}

/** Browser applications with data in the time range (with entity GUIDs), A–Z. */
export async function fetchApps(timeRange, accountId) {
  const rows = await runNrql(`
    SELECT count(*) FROM PageView, BrowserInteraction
    FACET appName, entityGuid LIMIT MAX ${sinceClause(timeRange)}`, accountId);
  const byName = {};
  rows.forEach((r) => {
    const [name, guid] = Array.isArray(r.facet) ? r.facet : [r.appName, r.entityGuid];
    if (!name) return;
    if (APP_NAME_FILTER && !name.toLowerCase().includes(APP_NAME_FILTER.toLowerCase())) return;
    const cur = byName[name] || { name, guid: guid || '', count: 0, accountId };
    cur.count += r.count;
    if (!cur.guid && guid) cur.guid = guid;
    byName[name] = cur;
  });
  return Object.values(byName).sort((a, b) =>
    a.name.toLowerCase().localeCompare(b.name.toLowerCase())
  );
}

/** User types (userRole values) that exist for an application in the time range. */
export async function fetchRoles(app, timeRange) {
  const rows = await runIn(app, `
    SELECT count(*) FROM PageView, BrowserInteraction
    WHERE appName = '${esc(app.name)}' AND userRole IS NOT NULL
    FACET userRole LIMIT 20 ${sinceClause(timeRange)}`);
  return rows.map((r) => r.userRole || r.facet).filter(Boolean).sort();
}

const navLogCache = new Map();

/**
 * Does this application send navigationLog events (screen names and load times)? Looks back 30
 * days, not at the time picker, so a short range can never flip an application that does send
 * them onto the page-load chart. Remembered per application.
 */
export function fetchHasNavLog(app) {
  const key = `${app.accountId}:${app.name}`;
  if (!navLogCache.has(key)) {
    const p = runIn(app, `
      SELECT count(*) FROM PageAction
      WHERE appName = '${esc(app.name)}' AND actionName = 'navigationLog' SINCE 30 days ago`).then(
      (rows) => Boolean(rows[0] && rows[0].count > 0),
      (e) => {
        navLogCache.delete(key); // do not remember a failure
        throw e;
      }
    );
    navLogCache.set(key, p);
  }
  return navLogCache.get(key);
}

/**
 * The ids of the sessions that hit one error message or one screen in the time range, so a click on
 * the Overview charts can narrow the list. `kind` is 'error' or 'screen'; `byPage` is for applications
 * that send no screen names (the chart then lists page loads and route changes).
 */
export async function fetchSessionsHitting({ app, timeRange, kind, value, byPage }) {
  const v = esc(value);
  const from =
    kind === 'error'
      ? `JavaScriptError WHERE errorMessage = '${v}'`
      : byPage
      ? `BrowserInteraction WHERE browserInteractionName = '${v}'`
      : `PageAction WHERE actionName = 'navigationLog' AND currentScreen = '${v}'`;
  const rows = await runIn(app, `
    SELECT uniques(session, 5000) AS ids FROM ${from} AND appName = '${esc(app.name)}' AND session IS NOT NULL
    ${sinceClause(timeRange)}`);
  const ids = rows[0] && (rows[0].ids || rows[0]['uniques.session']);
  return new Set(Array.isArray(ids) ? ids : []);
}

const IDLE_GAP_MS = 5 * 60 * 1000; // the same rule as the session page: a stretch with no new screen for 5 minutes is idle

/**
 * How long each of these sessions was idle, by the session page's rule: the session is cut into stretches
 * at each screen change, and every stretch longer than 5 minutes counts as idle. `batch` is
 * [{ session, startedAt, endedAt }]; returns { [session]: idleMs }. A session that sends no screen changes
 * is left out (its time is shown whole).
 */
export async function fetchIdleTimes(app, batch, timeRange) {
  const ids = batch.map((b) => `'${esc(b.session)}'`).join(', ');
  const from = Math.floor((Math.min(...batch.map((b) => b.startedAt)) - 2 * 60 * 1000) / 1000);
  const to = Math.ceil((Math.max(...batch.map((b) => b.endedAt)) + 2 * 60 * 1000) / 1000);
  const rows = await runIn(app, `
    SELECT session, timestamp FROM PageAction
    WHERE appName = '${esc(app.name)}' AND session IN (${ids}) AND actionName IN ('navigationLog', 'upxScreenArrival')
    ORDER BY timestamp ASC LIMIT MAX SINCE ${from} UNTIL ${to}`);
  const by = {};
  rows.forEach((r) => {
    if (r.session && r.timestamp) (by[r.session] = by[r.session] || []).push(r.timestamp);
  });
  const out = {};
  batch.forEach((b) => {
    const times = by[b.session];
    if (!times || !times.length) return;
    // stretch boundaries: session start, each screen change, session end
    const marks = [b.startedAt, ...times.filter((t) => t > b.startedAt && t < b.endedAt), b.endedAt];
    let idle = 0;
    for (let i = 1; i < marks.length; i++) {
      const d = marks[i] - marks[i - 1];
      if (d > IDLE_GAP_MS) idle += d;
    }
    out[b.session] = idle;
  });
  return out;
}
