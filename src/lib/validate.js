import { ACCOUNT_LIST } from './config';

// The session page is opened from a link, so its parameters are untrusted input.
// Values are also escaped before they reach any query (see nrql.js `esc`); this
// is a second layer that rejects anything that does not look like what we put in.

const SESSION_ID = /^[A-Za-z0-9_.:-]{1,128}$/;
const ENTITY_GUID = /^[A-Za-z0-9+/=_-]{8,256}$/;
const MIN_EPOCH_MS = Date.UTC(2000, 0, 1);

export const isSessionId = (v) => typeof v === 'string' && SESSION_ID.test(v);

export const isEntityGuid = (v) => typeof v === 'string' && ENTITY_GUID.test(v);

/** App names are free text (spaces are normal); just bound the length and reject control characters. */
export const isAppName = (v) =>
  typeof v === 'string' && v.length > 0 && v.length <= 200 && !/[\u0000-\u001f]/.test(v);

/** A sane epoch-millisecond timestamp, or undefined. */
export function toEpochMs(v) {
  const n = Number(v);
  return Number.isFinite(n) && n >= MIN_EPOCH_MS && n <= Date.now() + 24 * 60 * 60 * 1000
    ? n
    : undefined;
}

/** An account id that is one of the configured accounts (a link can not point at any other). */
export const isAccountId = (v) => ACCOUNT_LIST.some((a) => a.id === Number(v));
