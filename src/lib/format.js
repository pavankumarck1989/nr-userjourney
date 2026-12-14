export function formatDuration(ms) {
  if (!ms || ms < 1000) return '< 1 s';
  const total = Math.round(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const parts = [];
  if (h) parts.push(`${h} h`);
  if (m) parts.push(`${m} m`);
  if (s || !parts.length) parts.push(`${s} s`);
  return parts.join(' ');
}

/** A short length for a table cell: "3 h 51 m" (no seconds once it is an hour or more), "8 m 12 s", "40 s". */
export function formatCompact(ms) {
  if (!ms || ms < 1000) return '< 1 s';
  const total = Math.round(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h) return m ? `${h} h ${m} m` : `${h} h`;
  if (m) return s ? `${m} m ${s} s` : `${m} m`;
  return `${s} s`;
}

export function formatStart(ts) {
  if (!ts) return '';
  return new Date(ts).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function median(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** mm:ss or h:mm:ss offset from a duration in ms. */
export function formatOffset(ms) {
  const total = Math.max(0, Math.round((ms || 0) / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

export function formatClock(ts) {
  if (!ts) return '';
  return new Date(ts).toLocaleTimeString(undefined, {
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function formatLoad(ms) {
  if (ms == null || Number.isNaN(Number(ms))) return '—';
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms)} ms`;
}

export function formatBytes(n) {
  if (n == null || Number.isNaN(Number(n))) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/** "Dec 1, 2026, 21:24:44.247" — millisecond precision like NR's log view. */
export function formatPrecise(ts) {
  if (!ts) return '';
  return new Date(ts).toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    fractionalSecondDigits: 3,
    hour12: false,
  });
}

/** "Dec 3, 10:47:12 AM" — compact date and time for tables. */
export function formatStamp(ts) {
  if (!ts) return '';
  return new Date(ts).toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
  });
}

/** A length without spaces inside the units, for the billboard: "38m 56s", "2h 5m", "45s". */
export function formatTight(ms) {
  return formatDuration(ms).replace(/ (?=[hms]\b)/g, '');
}

/**
 * The period the time picker covers, as text: "Dec 11, 12:14 pm – Dec 14, 12:14 pm" (the year is added
 * when it is not the current one). Handles an absolute range, a relative one ("Since 3 days ago") and
 * the default of one day.
 */
export function formatRange(timeRange) {
  const now = Date.now();
  let from = now - 24 * 60 * 60 * 1000;
  let to = now;
  if (timeRange && timeRange.begin_time && timeRange.end_time) {
    from = timeRange.begin_time;
    to = timeRange.end_time;
  } else if (timeRange && timeRange.duration) {
    from = now - timeRange.duration;
  }
  const year = new Date(now).getFullYear();
  const text = (t) => {
    const d = new Date(t);
    return d.toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      ...(d.getFullYear() === year ? {} : { year: 'numeric' }),
      hour: 'numeric',
      minute: '2-digit',
    });
  };
  return `${text(from)} – ${text(to)}`;
}
