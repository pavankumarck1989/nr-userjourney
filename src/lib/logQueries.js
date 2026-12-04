import { esc, runIn } from './nrql';

export const PAGE_SIZE = 500;

const LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace'];

/**
 * A log's severity as a safe word for a CSS class name. The level comes from the data, so only
 * the usual names are allowed through; anything else becomes "other".
 */
export function levelKey(level) {
  const l = String(level || '').toLowerCase();
  const k = l === 'warning' ? 'warn' : l;
  return LEVELS.includes(k) ? k : 'other';
}

/** Identity of a log line. Not every log has a messageId, so fall back to time + text. */
export const logKey = (l) => l.messageId || `${l.timestamp}|${String(l.message || '').slice(0, 120)}`;

/**
 * Add one fetched page to the logs already shown, without duplicates. A full page of
 * logs we already have means more than a page of logs share one millisecond, so the
 * next page must start after it (`stuck`) or paging would never move on.
 */
export function mergeLogPage(shown, rows, pageSize = PAGE_SIZE) {
  const seen = new Set(shown.map(logKey));
  const fresh = rows.filter((r) => !seen.has(logKey(r)));
  return {
    logs: shown.concat(fresh),
    done: rows.length < pageSize,
    stuck: fresh.length === 0 && rows.length >= pageSize,
  };
}

/** Same match NR's own session Logs tab uses: this app + this session / page traces. */
function logMatch({ app, session, traceIds }) {
  const g = esc((app && app.guid) || '');
  const ids = (Array.isArray(traceIds) ? traceIds : [])
    .filter(Boolean)
    .map((i) => `'${esc(i)}'`)
    .join(', ');
  const entity = g
    ? `(\`entity.guid\` = '${g}' OR \`entity.guids\` LIKE '%${g}%') AND `
    : '';
  return `${entity}(\`session\` = '${esc(session)}'${ids ? ` OR \`ptid\` IN (${ids})` : ''})`;
}

function windowClause({ fromMs, toMs }) {
  return `SINCE ${Math.floor(fromMs / 1000)} UNTIL ${Math.ceil(toMs / 1000)}`;
}

/** Log counts per level for the session. */
export async function fetchLogCounts({ app, session, traceIds, window }) {
  const rows = await runIn(app, `
    SELECT count(*) FROM Log
    WHERE ${logMatch({ app, session, traceIds })}
    FACET level LIMIT 10 ${windowClause(window)}`);
  const counts = { ERROR: 0, WARN: 0, INFO: 0, OTHER: 0 };
  rows.forEach((r) => {
    const lvl = String(r.level || '').toUpperCase();
    if (lvl in counts) counts[lvl] += r.count;
    else counts.OTHER += r.count;
  });
  return counts;
}

const LEVEL_WHERE = {
  ALL: '',
  ERROR: "AND level = 'ERROR'",
  WARN: "AND level = 'WARN'",
  'WARN+ERROR': "AND level IN ('WARN', 'ERROR')",
  INFO: "AND level = 'INFO'",
};

/**
 * One page of logs in time order. `afterTs` is inclusive; callers de-dupe by
 * messageId because many logs share the same millisecond.
 */
export async function fetchLogs({ app, session, traceIds, window, level, text, afterTs }) {
  const search = text ? `AND message LIKE '%${esc(String(text).slice(0, 200))}%'` : '';
  return runIn(app, `
    SELECT timestamp, level, message, messageId, ptid, pageUrl, caseId
    FROM Log
    WHERE ${logMatch({ app, session, traceIds })}
      ${LEVEL_WHERE[level] || ''} ${search}
      AND timestamp >= ${Math.floor(afterTs || window.fromMs)}
    ORDER BY timestamp ASC
    LIMIT ${PAGE_SIZE} ${windowClause(window)}`);
}

/**
 * Logs around a moment: up to 12 warn/error lines plus per-level counts,
 * so the side panel can show context without dumping thousands of INFO logs.
 */
export async function fetchLogsAround({ app, session, traceIds, window, ts, spanMs = 2000 }) {
  const range = `AND timestamp >= ${Math.floor(ts - spanMs)} AND timestamp <= ${Math.ceil(ts + spanMs)}`;
  const [rows, counts] = await Promise.all([
    runIn(app, `
      SELECT timestamp, level, message, messageId, ptid, pageUrl, caseId
      FROM Log
      WHERE ${logMatch({ app, session, traceIds })} AND level IN ('WARN', 'ERROR') ${range}
      ORDER BY timestamp ASC LIMIT 12 ${windowClause(window)}`),
    runIn(app, `
      SELECT count(*) FROM Log
      WHERE ${logMatch({ app, session, traceIds })} ${range}
      FACET level LIMIT 10 ${windowClause(window)}`),
  ]);
  const byLevel = {};
  counts.forEach((c) => {
    byLevel[String(c.level || 'OTHER').toUpperCase()] = c.count;
  });
  return { rows, byLevel };
}

/** The complete log event (every attribute) for the side panel. */
export async function fetchLogFull({ app, session, traceIds, window, messageId }) {
  const rows = await runIn(app, `
    SELECT * FROM Log
    WHERE ${logMatch({ app, session, traceIds })} AND messageId = '${esc(messageId)}'
    LIMIT 1 ${windowClause(window)}`);
  return rows[0] || null;
}

/** Logs that fall inside one step's time span, plus per-level counts for it. */
export async function fetchStepLogs({ app, session, traceIds, window, fromMs, toMs, level }) {
  const range = `AND timestamp >= ${Math.floor(fromMs)} AND timestamp < ${Math.ceil(toMs)}`;
  const match = logMatch({ app, session, traceIds });
  const [rows, counts] = await Promise.all([
    runIn(app, `
      SELECT timestamp, level, message, messageId, ptid, pageUrl, caseId
      FROM Log
      WHERE ${match} ${LEVEL_WHERE[level] || ''} ${range}
      ORDER BY timestamp ASC LIMIT 200 ${windowClause(window)}`),
    runIn(app, `
      SELECT count(*) FROM Log WHERE ${match} ${range}
      FACET level LIMIT 10 ${windowClause(window)}`),
  ]);
  const byLevel = { ERROR: 0, WARN: 0, INFO: 0, OTHER: 0 };
  counts.forEach((c) => {
    const l = String(c.level || '').toUpperCase();
    if (l in byLevel) byLevel[l] += c.count;
    else byLevel.OTHER += c.count;
  });
  return { rows, byLevel };
}
