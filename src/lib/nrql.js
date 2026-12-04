import { NerdGraphQuery } from 'nr1';

const NRQL_GQL = `
  query ($id: Int!, $nrql: Nrql!) {
    actor {
      account(id: $id) {
        nrql(query: $nrql, timeout: 120) {
          results
        }
      }
    }
  }
`;

/** Run an NRQL query and return the flat `results` array. */
export async function runNrql(nrql, accountId) {
  if (!accountId) {
    throw new Error('No New Relic account is configured. Set ACCOUNTS in src/lib/config.js.');
  }
  const { data, error } = await NerdGraphQuery.query({
    query: NRQL_GQL,
    variables: { id: accountId, nrql },
  });
  if (error) {
    throw new Error(error.message || 'NerdGraph query failed');
  }
  const results = data?.actor?.account?.nrql?.results;
  return results || [];
}

/** Escape a value for use inside a single-quoted NRQL string. */
export function esc(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

/** Convert the platform time range into an NRQL SINCE/UNTIL clause. */
export function sinceClause(timeRange) {
  if (timeRange?.begin_time && timeRange?.end_time) {
    return `SINCE ${Math.floor(timeRange.begin_time / 1000)} UNTIL ${Math.floor(
      timeRange.end_time / 1000
    )}`;
  }
  if (timeRange?.duration) {
    const minutes = Math.max(1, Math.round(timeRange.duration / 60000));
    return `SINCE ${minutes} minutes ago`;
  }
  return 'SINCE 1 day ago';
}

/** Run a query in the account the application belongs to (every app carries its `accountId`). */
export function runIn(app, nrql) {
  return runNrql(nrql, app && app.accountId);
}
