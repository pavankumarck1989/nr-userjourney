import { formatDuration, formatLoad } from './format';
import { humanize, isFailedAjax } from './journey';
import { whyFiltered } from './caseQueries';
import { makeLoggedCheck } from './arrivals';
import { ACCOUNT_LIST, accountName } from './config';

const ms = (v) => (v == null || v === '' ? null : Number(v));
const nameOf = (v) => humanize(String(v || '')) || '—';

const isFailedReq = (r) =>
  (r.requestStatusCode != null && Number(r.requestStatusCode) >= 400) ||
  /fail|error|timeout/i.test(String(r.requestOutcome || ''));

/** Roll the case's events up into per-screen, per-module and per-session numbers. */
export function aggregate(rows, session) {
  const screens = {};
  const order = [];
  const modules = {};
  const sessions = {};
  const transitions = [];
  const arrivals = []; // every screen arrival, valid transition or not (a new session starts with no previous screen)
  const t = { requests: 0, failed: 0, docusign: 0, docusignErrors: 0 };
  // a upxScreenArrival adds a screen only when no navigationLog covers it (see arrivals.js)
  const hasNavLog = makeLoggedCheck(rows.filter((r) => r.actionName === 'navigationLog'));
  const q = { skipped: 0, untimedArrivals: 0 };

  const screen = (name) => {
    if (!name) return null;
    if (!screens[name]) {
      screens[name] = {
        screen: name,
        visits: 0,
        sumMs: 0,
        maxMs: 0,
        onScreenMs: 0,
        onScreenN: 0,
        reqs: 0,
        reqFailed: 0,
        reqMaxMs: 0,
        seen: 0, // arrivals known only from upxScreenArrival: no usable load time
        mineTs: null,
      };
      order.push(name);
    }
    return screens[name];
  };

  rows.forEach((r) => {
    const sess = (sessions[r.session] = sessions[r.session] || {
      session: r.session,
      first: r.timestamp,
      last: r.timestamp,
      events: 0,
      transitions: 0,
      sumMs: 0,
    });
    sess.events += 1;
    sess.first = Math.min(sess.first, r.timestamp);
    sess.last = Math.max(sess.last, r.timestamp);

    if (r.actionName === 'navigationLog') {
      if (r.currentScreen && r.timestamp) {
        arrivals.push({ ts: r.timestamp, session: r.session, screen: r.currentScreen, tab: r.currentTab || '' });
      }
      // A screen reached with no previous screen (a new session, a reload, a return to the case) is
      // still a real arrival with its own load time, so it counts; same-screen repeats and bad timings do not.
      const firstArrival =
        r.currentScreen && !r.previousScreen && r.timingValid === true && ms(r.transitionDurationMs) != null;
      if (!firstArrival && whyFiltered(r)) return;
      const s = screen(r.currentScreen);
      const d = ms(r.transitionDurationMs) || 0;
      s.visits += 1;
      s.sumMs += d;
      s.maxMs = Math.max(s.maxMs, d);
      if (r.session === session && s.mineTs == null) s.mineTs = r.timestamp;
      sess.transitions += 1;
      sess.sumMs += d;
      transitions.push({
        from: r.previousScreen,
        to: r.currentScreen,
        ms: d,
        ts: r.timestamp,
        session: r.session,
      });
    } else if (r.actionName === 'navigationLogSkipped') {
      q.skipped += 1;
    } else if (r.actionName === 'upxScreenArrival') {
      if (r.currentScreen && r.timestamp && !hasNavLog(r)) {
        arrivals.push({ ts: r.timestamp, session: r.session, screen: r.currentScreen, tab: '' });
        const s = screen(r.currentScreen);
        s.seen += 1;
        if (r.session === session && s.mineTs == null) s.mineTs = r.timestamp;
        q.untimedArrivals += 1;
      }
    } else if (r.actionName === 'screenViewCompleted') {
      const s = screen(r.currentScreen);
      const d = ms(r.screenDurationMs);
      if (s && d != null) {
        s.onScreenMs += d;
        s.onScreenN += 1;
      }
    } else if (r.actionName === 'upxBrowserRequestCompleted') {
      t.requests += 1;
      const failed = isFailedReq(r);
      if (failed) t.failed += 1;
      const d = ms(r.browserRequestDurationMs) || 0;
      const s = screen(r.requestEndScreen || r.requestStartScreen || r.currentScreen);
      if (s) {
        s.reqs += 1;
        if (failed) s.reqFailed += 1;
        s.reqMaxMs = Math.max(s.reqMaxMs, d);
      }
      const key = r.requestModuleName || r.requestModuleId || r.requestPath || 'unknown';
      const m = (modules[key] = modules[key] || { module: key, count: 0, sumMs: 0, maxMs: 0, failed: 0 });
      m.count += 1;
      m.sumMs += d;
      m.maxMs = Math.max(m.maxMs, d);
      if (failed) m.failed += 1;
    } else if (r.actionName === 'docusignIntegrationError') {
      t.docusign += 1;
      t.docusignErrors += 1;
    } else if (r.actionName && (r.actionName.startsWith('docusign') || r.actionName === 'signatureCompleted')) {
      t.docusign += 1;
    }
  });

  const total = transitions.reduce((n, x) => n + x.ms, 0);
  return {
    screens: order.map((n) => screens[n]),
    modules: Object.values(modules).sort((a, b) => b.maxMs - a.maxMs),
    sessions: Object.values(sessions).sort((a, b) => a.first - b.first),
    path: collapseArrivals(arrivals),
    transitions,
    slowest: [...transitions].sort((a, b) => b.ms - a.ms).slice(0, 5),
    totalMs: total,
    avgMs: transitions.length ? total / transitions.length : null,
    ...t,
    ...q,
  };
}


/** Arrivals in time order; a repeat of the same screen in the same session (a tab change or a duplicate log) is one step. */
function collapseArrivals(list) {
  const out = [];
  [...list]
    .sort((x, y) => x.ts - y.ts)
    .forEach((x) => {
      const last = out[out.length - 1];
      if (last && last.session === x.session && last.screen === x.screen) return;
      out.push(x);
    });
  return out;
}

/**
 * Did the case keep switching between the same two screens at the end without moving on?
 * Counts the trailing arrivals that only ever touch the last two screens.
 */
export function findStall(path) {
  if (path.length < 6) return null;
  const last = path[path.length - 1].screen;
  const other = [...path].reverse().find((p) => p.screen !== last);
  if (!other) return null;
  const pair = new Set([last, other.screen]);
  let i = path.length;
  while (i > 0 && pair.has(path[i - 1].screen)) i -= 1;
  const tail = path.slice(i);
  const sessions = new Set(tail.map((p) => p.session));
  if (tail.length < 6 || sessions.size < 2) return null;
  return {
    screens: [last, other.screen],
    arrivals: tail.length,
    sessions: sessions.size,
    first: tail[0],
    spanMs: tail[tail.length - 1].ts - tail[0].ts,
  };
}

/** Colour a load time against the screen's own normal range (neutral if unknown). */
export function toneVs(value, base) {
  if (value == null || !base) return 'none';
  if (value > base.p95) return 'bad';
  if (value > base.p75) return 'warn';
  return 'good';
}

const SEVERITY_ORDER = { bad: 0, warn: 1, info: 2 };
const SLOW_FLOOR_MS = 2000; // never call something slow that users would not notice

export function sortFindings(list) {
  return [...list].sort(
    (x, y) => SEVERITY_ORDER[x.severity] - SEVERITY_ORDER[y.severity] || y.rank - x.rank
  );
}

// `target` is the exact event a finding is about, as { type, item, list, idx } in the shape the
// detail panel opens (type: error, action or ajax; `list`/`idx` let Previous / Next walk similar
// events). Findings about a whole step have no target.
const finding = (severity, title, detail, ts, session, rank = 0, target = null) => ({
  severity,
  title,
  detail,
  ts,
  session,
  rank,
  target,
});

/**
 * Screens that loaded slower than their own normal range. `transitions` is a
 * list of { to, ms, ts, session }; only the worst load per screen is reported.
 */
function slowFindings(transitions, baseline) {
  const worst = {};
  transitions.forEach((x) => {
    const base = baseline && baseline[x.to];
    if (!base || x.ms <= base.p95 || x.ms < SLOW_FLOOR_MS) return;
    const w = (worst[x.to] = worst[x.to] || { count: 0, top: x });
    w.count += 1;
    if (x.ms > w.top.ms) w.top = x;
  });
  return Object.keys(worst).map((screen) => {
    const { count, top } = worst[screen];
    const base = baseline[screen];
    return finding(
      top.ms > 2 * base.p95 ? 'bad' : 'warn',
      `${nameOf(screen)} took ${formatLoad(top.ms)} to load`,
      `Normal is ${formatLoad(base.p50)}; the slowest 5% of loads are ${formatLoad(base.p95)} or more` +
        (count > 1 ? ` · ${count} slow loads` : ''),
      top.ts,
      top.session,
      top.ms / Math.max(1, base.p50)
    );
  });
}

/** Things worth a look in THIS session (from the journey we already loaded). */
export function sessionFindings({ journey, baseline, session }) {
  if (!journey) return [];
  const out = [];
  const plural = (n, word, many) => `${n} ${n === 1 ? word : many || `${word}s`}`;

  // real screen changes only (not tab changes), as in the baseline
  const transitions = journey.visits
    .filter((v) => v.loadMs != null && v.from && v.from.screen !== v.screen)
    .map((v) => ({ to: v.screen, ms: v.loadMs, ts: v.t, session }));
  out.push(...slowFindings(transitions, baseline));

  if (journey.realErrorCount > 0) {
    const g = journey.errorGroups[0];
    // the first occurrence of the most common error (errors are in time order)
    const firstErr = g ? journey.errors.find((e) => e.errorMessage === g.message) : null;
    out.push(
      finding(
        'bad',
        `${plural(journey.realErrorCount, 'real JavaScript error')}`,
        g ? `Most common: ${String(g.message).slice(0, 110)} (×${g.count})` : '',
        firstErr ? firstErr.timestamp : g ? g.first : null,
        session,
        journey.realErrorCount,
        firstErr
          ? { type: 'error', item: firstErr, list: journey.errors, idx: journey.errors.indexOf(firstErr) }
          : null
      )
    );
  }
  [
    ['rageClicks', 'rageClick', 'rage click', 'The user clicked repeatedly, which usually means something did not respond.'],
    ['deadClicks', 'deadClick', 'dead click', 'Clicks that did nothing: the user clicked and the page did not respond.', undefined, 'bad'],
    ['errorClicks', 'errorClick', 'click that led to an error', 'A click followed by a JavaScript error.', 'clicks that led to errors'],
  ].forEach(([count, flag, label, why, many, severity = 'warn']) => {
    if (journey[count] > 0) {
      const same = journey.actions.filter((x) => x[flag]); // Next steps to the next click of this kind
      const act = same[0];
      out.push(
        finding(
          severity,
          plural(journey[count], label, many),
          why,
          act ? act.timestamp : null,
          session,
          journey[count],
          act ? { type: 'action', item: act, list: same, idx: 0 } : null
        )
      );
    }
  });
  if (journey.ajaxFailed > 0) {
    const failedCalls = journey.ajax
      .filter((x) => isFailedAjax(x.httpResponseCode))
      .map((a) => ({ a, v: journey.visits[journey.visitIndexAt(a.timestamp)] }));
    const f = failedCalls.length ? failedCalls[0].a : null;
    out.push(
      finding(
        'warn',
        plural(journey.ajaxFailed, 'failed AJAX call'),
        f
          ? `First: ${f.httpMethod || ''} ${String(f.groupedRequestUrl || f.requestUrl || '').slice(0, 80)} (HTTP ${f.httpResponseCode})`
          : '',
        f ? f.timestamp : null,
        session,
        journey.ajaxFailed,
        f ? { type: 'ajax', item: failedCalls[0], list: failedCalls, idx: 0 } : null
      )
    );
  }
  // Moving between the tabs of one screen is not a repeat visit; count arrivals from another screen.
  const arrivals = {};
  journey.visits.forEach((v) => {
    if (!v.from || v.from.screen !== v.screen) arrivals[v.screen] = (arrivals[v.screen] || 0) + 1;
  });
  journey.screenRows
    .filter((s) => (arrivals[s.screen] || 0) >= 5)
    .forEach((s) =>
      out.push(
        finding(
          'warn',
          `${nameOf(s.screen)} was opened ${arrivals[s.screen]} times`,
          'The user may be stuck, retrying, or going back and forth between screens.',
          s.firstT,
          session,
          arrivals[s.screen]
        )
      )
    );
  const idle = journey.visits.filter((v) => v.idle).sort((x, y) => y.realDur - x.realDur)[0];
  if (idle) {
    out.push(
      finding(
        'info',
        idle.screen === 'sessionStart'
          ? `Page left open for ${formatDuration(idle.realDur)} before it was used`
          : `Idle for ${formatDuration(idle.realDur)} on ${nameOf(idle.screen)}`,
        idle.screen === 'sessionStart'
          ? 'The page was loaded and then nothing happened until the user came back. Not a problem in itself.'
          : 'No activity during this gap.',
        idle.t,
        session,
        idle.realDur
      )
    );
  }
  if (journey.maskedTotal > 0) {
    out.push(
      finding(
        'info',
        `${journey.maskedTotal.toLocaleString()} masked JavaScript errors`,
        'Cross-origin "Script error." — the browser hides the message and stack, so these cannot be diagnosed.',
        null,
        null,
        0
      )
    );
  }
  if (!baseline) {
    out.push(finding('info', 'No baseline available', 'Could not load the normal range, so slow loads are not flagged.', null, null, 0));
  }
  return sortFindings(out);
}

/** Things worth a look across the rest of the CASE (other sessions, requests, DocuSign). */
export function caseFindings({ a, baseline, session }) {
  const out = slowFindings(
    a.transitions.filter((x) => x.session !== session),
    baseline
  );
  a.modules
    .filter((m) => m.failed > 0)
    .forEach((m) =>
      out.push(
        finding(
          'bad',
          `${m.failed} failed request${m.failed === 1 ? '' : 's'} to ${m.module}`,
          `${m.count} call${m.count === 1 ? '' : 's'} in total, slowest ${formatLoad(m.maxMs)}`,
          null,
          null,
          m.failed
        )
      )
    );
  if (a.docusignErrors > 0) {
    out.push(
      finding('bad', `${a.docusignErrors} DocuSign integration error${a.docusignErrors === 1 ? '' : 's'}`, 'See the docusign* rows in All events.', null, null, 99)
    );
  }
  if (a.skipped > 0 || a.untimedArrivals > 0) {
    out.push(
      finding(
        'warn',
        `Screen timing is incomplete for this case${a.skipped ? `: ${a.skipped} screen log${a.skipped === 1 ? ' was' : 's were'} skipped` : ''}`,
        `${a.skipped ? 'The app skipped navigationLog events (usually missingDestinationMetadata), so those screens have no load time. ' : ''}${a.untimedArrivals ? `${a.untimedArrivals} screen arrival${a.untimedArrivals === 1 ? ' is' : 's are'} shown from upxScreenArrival events without a load time. ` : ''}Load times and slow-screen checks only cover screens that logged valid timing, so "nothing unusual" here is not a clean bill of health.`,
        null,
        null,
        0
      )
    );
  }
  const stall = findStall(a.path || []);
  if (stall) {
    out.push(
      finding(
        'warn',
        `The case kept switching between ${nameOf(stall.screens[1])} and ${nameOf(stall.screens[0])} without moving on`,
        `${stall.arrivals} visits across ${stall.sessions} sessions over ${formatDuration(stall.spanMs)}; it ended on ${nameOf(stall.screens[0])}.`,
        stall.first.ts,
        stall.first.session,
        50
      )
    );
  }
  if (!a.requests) {
    out.push(
      finding(
        'info',
        'Only screen load times are available for this case',
        'This version of the app reports how long each screen took to appear, but not the individual Unqork module / API calls or DocuSign steps behind it. So a slow screen can be seen here, but not which backend call made it slow.',
        null,
        null,
        0
      )
    );
  }
  return sortFindings(out);
}

const LABEL = { bad: 'HIGH', warn: 'MEDIUM', info: 'NOTE' };

/** Plain-text hand-off for a ticket or chat message. */
export function summaryText({ app, caseId, caseGUID, session, meta, journey, a, findings, url, casesShown }) {
  const caseNo = caseId || (meta && meta.caseId) || '';
  const guid = caseGUID || (meta && meta.caseGUID) || '';
  const fmt = (ts) => (ts ? new Date(ts).toLocaleString() : '—');
  const lines = [];
  lines.push(`App: ${(app && app.name) || '—'}`);
  if (app && app.accountId && ACCOUNT_LIST.length > 1) {
    lines.push(`Account: ${accountName(app.accountId)} (${app.accountId})`);
  }
  lines.push(`Case: ${caseNo || '—'}${guid ? ` (${guid})` : ''}`);
  if (casesShown && casesShown.length) {
    lines.push(`Only these cases of the session are covered below: ${casesShown.join(', ')}`);
  }
  lines.push(
    `Session: ${session} · User: ${(meta && meta.userId) || '—'}${meta && meta.userRole ? ` (${meta.userRole})` : ''}`
  );
  if (journey) {
    lines.push(
      `Session time: ${fmt(journey.startedAt)} → ${fmt(journey.endedAt)} (${formatDuration(journey.endedAt - journey.startedAt)})`
    );
  }
  if (a) {
    lines.push(
      `Case totals: ${a.sessions.length} session${a.sessions.length === 1 ? '' : 's'} · ${a.transitions.length} screen loads · total load ${formatDuration(a.totalMs)}${
        a.avgMs == null ? '' : ` · average ${formatLoad(a.avgMs)}`
      }`
    );
  }
  lines.push('');
  if (findings.length) {
    lines.push('What stands out:');
    findings.forEach((f, i) => {
      lines.push(`${i + 1}. [${LABEL[f.severity]}] ${f.title}${f.detail ? ` — ${f.detail}` : ''}`);
    });
  } else {
    lines.push('Nothing stood out in the telemetry.');
  }
  lines.push('');
  lines.push(`Link: ${url}`);
  return lines.join('\n');
}
