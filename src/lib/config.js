// Central configuration. These are the only values you normally need to change
// when pointing the Nerdpack at a different New Relic account or application.

// REQUIRED: the New Relic account(s) that hold your browser data, as { id, name } pairs.
// Every query runs against the account chosen on the landing page. With ONE account the account
// picker is hidden; with several, people choose an account first and then one of its applications.
// The signed-in user needs access to every account listed. `name` is only a label.
export const ACCOUNTS = [
  { id: 0, name: 'Production' },
  // { id: 0, name: 'Non-production' },
];

/** The accounts that are really set (an id of 0 is the "not configured yet" placeholder). */
export const ACCOUNT_LIST = ACCOUNTS.filter((a) => a.id);

/** Label for an account id; falls back to the id itself. */
export const accountName = (id) => {
  const found = ACCOUNT_LIST.find((a) => a.id === Number(id));
  return found ? found.name : `Account ${id}`;
};

// Only browser applications whose name contains this text are offered
// (case-insensitive). Leave empty to list every browser app in the account.
export const APP_NAME_FILTER = 'UPX Unqork';

// A session counts as "active" if its last event is newer than this.
export const ACTIVE_WINDOW_MS = 5 * 60 * 1000;

// Event types that make up a user session.
export const SESSION_EVENT_TYPES = [
  'PageView',
  'BrowserInteraction',
  'AjaxRequest',
  'JavaScriptError',
  'PageAction',
];

// Browser-masked cross-origin error (no stack / detail available).
export const MASKED_ERROR_MESSAGE = 'Script error.';
