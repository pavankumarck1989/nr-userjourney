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
      filter(count(*), WHERE eventType() = 'JavaScriptError') AS errors,
      filter(count(*), WHERE eventType() = 'JavaScriptError' AND errorMessage != '${esc(MASKED_ERROR_MESSAGE)}') AS realErrors,
      filter(count(*), WHERE actionName = 'navigationLog') AS navs,
      filter(count(*), WHERE eventType() = 'BrowserInteraction') AS interactions
    FROM ${SESSION_EVENT_TYPES.join(', ')}
    WHERE ${where.join(' AND ')}
    FACET session
    LIMIT MAX
    ${sinceClause(timeRange)}
  `;

  const rows = await runIn(app, nrql);
  return rows.map((r) => ({
    session: r.session,
    startedAt: r.startedAt,
    endedAt: r.endedAt,
    durationMs: Math.max(0, (r.endedAt || 0) - (r.startedAt || 0)),
    userId: r.userId || '—',
    userRole: r.userRole || '—',
    device: r.device || '',
    browser: r.browser || '',
    os: r.os || '',
    caseId: r.caseId || '',
    errors: r.errors || 0,
    realErrors: r.realErrors || 0,
    // screens: navigationLog events when the app sends them, otherwise page loads and route changes
    navs: r.navs || r.interactions || 0,
  }));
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
