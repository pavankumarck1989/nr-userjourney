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
      latest(caseId) AS caseId,
      latest(caseGUID) AS caseGUID,
      filter(count(*), WHERE eventType() = 'JavaScriptError') AS errors,
      filter(count(*), WHERE eventType() = 'JavaScriptError' AND errorMessage != '${esc(MASKED_ERROR_MESSAGE)}') AS realErrors,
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
    // 'known' = a case number; 'pending' = on a case that has no number yet; 'none' = no case at all
    caseState: 'none',
    errors: r.errors || 0,
    realErrors: r.realErrors || 0,
    // screens: navigationLog events when the app sends them, otherwise page loads and route changes
    navs: Math.max(r.navs || 0, r.arrivals || 0) || r.interactions || 0,
  }));
  fillUserTypes(sessions);
  await fillCaseNumbers(app, sessions);
  return sessions;
}

/**
 * One row per case (caseGUID) in the time range: when it started and ended, its real errors, and
 * whether it was completed. A case counts as completed once it has a `signatureCompleted` event
 * (the user signed the application). Temporary cases (caseGUID starting with TEMPID, logged before
 * a case number exists) are left out, so each real case is counted once.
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
      filter(count(*), WHERE eventType() = 'JavaScriptError' AND errorMessage != '${esc(MASKED_ERROR_MESSAGE)}') AS realErrors
    FROM ${SESSION_EVENT_TYPES.join(', ')}
    WHERE ${where.join(' AND ')}
    FACET caseGUID
    LIMIT MAX
    ${sinceClause(timeRange)}
  `);
  return rows.map((r) => ({
    startedAt: r.startedAt,
    endedAt: r.endedAt,
    signedAt: r.signedAt || null,
    completed: Boolean(r.signedAt),
    realErrors: r.realErrors || 0,
  }));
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

const CASE_LOOKBACK = '30 days ago';
const GUID_CHUNK = 100;

/**
 * Client sessions (and early agent events) often carry the case's caseGUID but not its number. Look
 * the number up from any event with the same caseGUID. A temporary id, or a GUID that never got a
 * number, is marked 'pending' instead of leaving the cell looking like there is no case.
 */
async function fillCaseNumbers(app, sessions) {
  sessions.forEach((s) => {
    s.caseState = s.caseId ? 'known' : s.caseGUID ? 'pending' : 'none';
  });
  const guids = [
    ...new Set(sessions.filter((s) => !s.caseId && s.caseGUID && !/^TEMPID/i.test(s.caseGUID)).map((s) => s.caseGUID)),
  ];
  if (!guids.length) return;
  const found = {};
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
    return; // the list still works; those rows just stay marked as having no number yet
  }
  sessions.forEach((s) => {
    if (!s.caseId && found[s.caseGUID]) {
      s.caseId = found[s.caseGUID];
      s.caseState = 'known';
    }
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
