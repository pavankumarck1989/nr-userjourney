import { humanize } from './journey';


const plural = (n, one, many) => `${n.toLocaleString()} ${n === 1 ? one : many || `${one}s`}`;

/** What went wrong as chips: [{ kind, text }], only the kinds that happened. */
function problemChips(p) {
  // worst first: dead and rage clicks, then errors and failed requests, then slow screens
  const chips = [];
  if (p.deadClicks > 0) chips.push({ kind: 'dead', text: plural(p.deadClicks, 'dead click') });
  if (p.rageClicks > 0) chips.push({ kind: 'rage', text: plural(p.rageClicks, 'rage click') });
  if (p.realErrors > 0) chips.push({ kind: 'err', text: plural(p.realErrors, 'error') });
  if (p.failedRequests > 0) chips.push({ kind: 'fail', text: plural(p.failedRequests, 'failed request') });
  if (p.slowLoads > 0) chips.push({ kind: 'slow', text: plural(p.slowLoads, 'slow screen') });
  return chips;
}

/** The same numbers by kind, for the fixed Problems columns: { dead, rage, err, fail, slow }. */
const problemCounts = (p) => ({
  dead: p.deadClicks || 0,
  rage: p.rageClicks || 0,
  err: p.realErrors || 0,
  fail: p.failedRequests || 0,
  slow: p.slowLoads || 0,
});

const chipsText = (chips) => chips.map((c) => c.text).join(', ');

const score = (p) => p.realErrors * 3 + p.failedRequests * 2 + p.slowLoads + (p.deadClicks || 0) * 3 + (p.rageClicks || 0) * 3;

/**
 * A plain-language account of one session for the Overview table, built only from the numbers the
 * table already has: { lead, tone, chips, lines: [string], rows, last }.
 *  - lead / tone: the outcome word ("Signed", "Partly signed", "Not signed", "In progress", "Healthy", ...)
 *  - lines: what happened, one line for the session, plus one per case when it worked on several
 *  - last: where the user was last seen, when the session did not end in a signature
 */
export function describeSession(item) {
  const cases = item.cases || [];
  const signedCount = cases.filter((c) => c.signed).length;
  const hasCases = cases.length > 0;
  const chips = problemChips(item);
  const problems = chipsText(chips);
  const trouble = item.realErrors > 0 || item.deadClicks > 0 || item.rageClicks > 0;

  // The state is that of the case(s), as last known anywhere, not of this session: a case signed in
  // another session is signed here too.
  let lead;
  let tone;
  if (hasCases && signedCount === cases.length) {
    lead = 'Signed'; // always green, whatever else went wrong on the way
    tone = 'good';
  } else if (signedCount > 0) {
    lead = 'Partly signed';
    tone = 'warn';
  } else if (hasCases) {
    lead = 'Not signed';
    tone = trouble ? 'bad' : 'warn';
  } else if (trouble) {
    lead = 'No case yet';
    tone = 'bad';
  } else {
    lead = problems ? 'Minor issues' : 'Healthy';
    tone = problems ? 'warn' : 'good';
  }

  const lines = [];
  let rows = [];
  if (cases.length > 0) {
    // one row per case, even when there is only one, so every row reads the same: in the order they happened: number, status, what went wrong in it
    rows = cases.map((c) => {
      const rc = problemChips(c);
      const troubled = c.realErrors > 0 || c.failedRequests > 0 || c.deadClicks > 0 || c.rageClicks > 0;
      return {
        id: c.caseId || 'No number yet',
        status: c.signed ? 'Signed' : 'Not signed',
        tone: c.signed ? 'good' : troubled ? 'bad' : 'warn',
        chips: rc,
        counts: problemCounts(c),
        score: score(c),
        last: c.lastScreen ? `Last seen on ${humanize(c.lastScreen)}` : '',
      };
    });
  }
  // one case: where the user was last seen is told under the line; several cases each carry their own
  const last = rows.length === 0 && tone !== 'good' && item.lastScreen ? `Last seen on ${humanize(item.lastScreen)}` : '';
  return { lead, tone, chips, counts: problemCounts(item), lines, rows, last };
}
