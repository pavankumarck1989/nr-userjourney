// Applications log a screen change twice: a navigationLog (with its load time) and a
// upxScreenArrival. Sometimes the navigationLog is skipped (for example, missingDestinationMetadata).
// These helpers find the arrivals that have no navigationLog of their own, so a screen is never
// lost and never counted twice. Used by the session journey and by the Case view.

/** How close (ms) a navigationLog must be to an arrival, for the same screen, to count as its twin. */
export const NAV_MATCH_MS = 10000;

/**
 * Returns `isLogged(arrival)`: true when a navigationLog for the same screen (and session, when the
 * rows carry one) sits within NAV_MATCH_MS of the arrival.
 */
export function makeLoggedCheck(navLogRows) {
  const key = (r) => `${r.session || ''}|${r.currentScreen}`;
  const at = {};
  navLogRows.forEach((r) => {
    if (r.currentScreen) (at[key(r)] = at[key(r)] || []).push(r.timestamp);
  });
  return (arrival) => (at[key(arrival)] || []).some((t) => Math.abs(t - arrival.timestamp) <= NAV_MATCH_MS);
}
