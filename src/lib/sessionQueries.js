import { MASKED_ERROR_MESSAGE, SESSION_EVENT_TYPES } from './config';
import { esc, runIn } from './nrql';
import { screenFromUrl } from './screens';

const PAD_MS = 2 * 60 * 1000;
const FALLBACK_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Fetch everything needed to replay one session as a screen-flow journey.
 * `startedAt` / `endedAt` (ms) narrow the query window; without them we look
 * back 7 days.
 */
export async function fetchSessionDetail({ app, session, startedAt, endedAt }) {
  const hasWindow = Boolean(startedAt && endedAt);
  const fromMs = hasWindow ? startedAt - PAD_MS : Date.now() - FALLBACK_WINDOW_MS;
  const toMs = hasWindow ? endedAt + PAD_MS : Date.now();
  const since = `SINCE ${Math.floor(fromMs / 1000)} UNTIL ${Math.ceil(toMs / 1000)}`;

  // Keep the masked-error timeseries under NRQL's bucket limit.
  const bucketSec = Math.max(10, Math.ceil((toMs - fromMs) / 1000 / 300));

  const base = `appName = '${esc(app.name)}' AND session = '${esc(session)}'`;
  const events = SESSION_EVENT_TYPES.join(', ');
  const masked = `'${esc(MASKED_ERROR_MESSAGE)}'`;

  const [navRows, errors, maskedRaw, ajax, actions, meta] = await Promise.all([
    runIn(app, `
      SELECT timestamp, currentScreen, currentTab, currentTabModuleName,
        moduleName, upxJourney, navigationTrigger, timeToLoadScreen
      FROM PageAction
      WHERE ${base} AND actionName = 'navigationLog'
      ORDER BY timestamp ASC LIMIT MAX ${since}`),
    runIn(app, `
      SELECT timestamp, errorMessage, errorClass, stackHash, stackTrace, pageUrl
      FROM JavaScriptError
      WHERE ${base} AND errorMessage != ${masked}
      ORDER BY timestamp ASC LIMIT MAX ${since}`),
    runIn(app, `
      SELECT timestamp FROM JavaScriptError
      WHERE ${base} AND errorMessage = ${masked}
      ORDER BY timestamp ASC LIMIT MAX ${since}`),
    runIn(app, `
      SELECT timestamp, httpMethod, groupedRequestUrl, requestUrl,
        httpResponseCode, responseBodySize, requestBodySize,
        \`ajaxRequest.id\`, \`trace.id\`
      FROM AjaxRequest
      WHERE ${base}
      ORDER BY timestamp ASC LIMIT MAX ${since}`),
    runIn(app, `
      SELECT timestamp, action, actionCount, actionDuration, target, targetTag,
        targetType, targetId, targetClass, nearestTag, nearestId, nearestType,
        rageClick, deadClick, errorClick
      FROM UserAction
      WHERE ${base}
      ORDER BY timestamp ASC LIMIT MAX ${since}`),
    runIn(app, `
      SELECT min(timestamp) AS startedAt, max(timestamp) AS endedAt,
        latest(\`enduser.id\`) AS userId, latest(userRole) AS userRole,
        latest(caseId) AS caseId, latest(caseGUID) AS caseGUID, latest(deviceType) AS device,
        latest(userAgentName) AS browser, latest(userAgentOS) AS os,
        latest(city) AS city, latest(countryCode) AS country,
        uniques(sessionTraceId, 50) AS traceIds
      FROM ${events}
      WHERE ${base} ${since}`),
  ]);

  // Not every application sends navigationLog events. Without them, build the steps from what the
  // browser agent records: page loads and route changes, and failing that, page views.
  let navs = navRows;
  let navSource = 'navigationLog';
  if (!navs.length) {
    const interactions = await runIn(app, `
      SELECT timestamp, browserInteractionName, targetUrl, category, trigger, duration
      FROM BrowserInteraction
      WHERE ${base}
      ORDER BY timestamp ASC LIMIT MAX ${since}`);
    if (interactions.length) {
      navSource = 'browserInteraction';
      navs = interactions.map((r) => ({
        timestamp: r.timestamp,
        currentScreen: screenFromUrl(r.browserInteractionName || r.targetUrl) || 'Page',
        currentTab: '',
        navigationTrigger: r.trigger || r.category || 'page load',
        timeToLoadScreen: r.duration == null ? null : Math.round(r.duration * 1000),
      }));
    } else {
      const views = await runIn(app, `
        SELECT timestamp, pageUrl, duration
        FROM PageView
        WHERE ${base}
        ORDER BY timestamp ASC LIMIT MAX ${since}`);
      navSource = views.length ? 'pageView' : 'none';
      navs = views.map((r) => ({
        timestamp: r.timestamp,
        currentScreen: screenFromUrl(r.pageUrl) || 'Page',
        currentTab: '',
        navigationTrigger: 'page load',
        timeToLoadScreen: r.duration == null ? null : Math.round(r.duration * 1000),
      }));
    }
  }

  // Exact timestamps when they all fit in one query; otherwise (rare, huge
  // sessions) fall back to time buckets so the timeline stays responsive.
  let maskedSeries;
  if (maskedRaw.length < 2000) {
    maskedSeries = maskedRaw.map((r) => ({ ts: r.timestamp, count: 1 }));
  } else {
    const buckets = await runIn(app, `
      SELECT count(*) FROM JavaScriptError
      WHERE ${base} AND errorMessage = ${masked}
      TIMESERIES ${bucketSec} seconds ${since}`);
    maskedSeries = buckets
      .filter((b) => b.count > 0)
      .map((b) => ({ ts: b.beginTimeSeconds * 1000, count: b.count }));
  }

  return {
    navs,
    navSource,
    errors,
    maskedSeries,
    ajax,
    actions,
    meta: meta[0] || {},
    window: { fromMs, toMs },
    truncated: {
      actions: actions.length >= 2000,
      errors: errors.length >= 2000,
      ajax: ajax.length >= 2000,
      navs: navs.length >= 2000,
    },
  };
}
