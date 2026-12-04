const WORD = (w) => w.charAt(0).toUpperCase() + w.slice(1);

/**
 * A readable screen name from a page URL or a grouped browser-interaction name, for
 * applications that do not send their own screen names. Host, query string, ids and
 * wildcards are dropped; the last two meaningful parts are kept.
 *   "host:443/app/application-foundation#/display/*"  ->  "Application Foundation › Display"
 */
export function screenFromUrl(url) {
  if (!url) return '';
  const path = String(url)
    .replace(/^[a-z]+:\/\//i, '') // protocol
    .replace(/^[^/#?]+/, '') // host and :port
    .split('?')[0];
  const parts = path
    .split(/[/#]+/)
    .filter(Boolean)
    .filter((p) => p !== '*' && !/^\d+$/.test(p) && !/^[0-9a-f]{12,}$/i.test(p) && !/^[0-9a-f]{8}-[0-9a-f-]{20,}$/i.test(p));
  if (!parts.length) return 'Home';
  return parts
    .slice(-2)
    .map((p) => p.split(/[-_]+/).filter(Boolean).map(WORD).join(' '))
    .join(' › ');
}
