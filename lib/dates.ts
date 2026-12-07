/**
 * One date format on every screen: DD/MM/YYYY. Pure, so client components can
 * use it — the reconciliation module (server-only) imports it from here.
 */
const pad2 = (v: string | number) => String(v).padStart(2, '0');

/** Any date the sources carry, as yyyy-mm-dd: 2026-09-22, 22-09-2026, 22/9/2026, or an Excel serial. */
export function parseAnyDate(v: unknown): string | null {
  // A real Date (an xlsx cell, a driver value) is a date, not a string to parse.
  if (v instanceof Date && !Number.isNaN(v.getTime())) {
    return `${v.getFullYear()}-${pad2(v.getMonth() + 1)}-${pad2(v.getDate())}`;
  }
  const s = String(v ?? '').trim();
  if (!s || s === '—') return null;
  // Date.toString(): "Mon Apr 01 2024 00:00:00 GMT+0100 (British Summer Time)"
  const printed = /^[A-Za-z]{3}\s+([A-Za-z]{3})\s+(\d{1,2})\s+(\d{4})/.exec(s);
  if (printed) {
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const mi = months.indexOf(printed[1]);
    if (mi >= 0) return `${printed[3]}-${pad2(mi + 1)}-${pad2(printed[2])}`;
  }
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  if (m) return `${m[1]}-${pad2(m[2])}-${pad2(m[3])}`;
  m = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/.exec(s);
  if (m) return `${m[3]}-${pad2(m[2])}-${pad2(m[1])}`;
  const n = Number(s);
  if (Number.isFinite(n) && n > 20000 && n < 60000) {
    return new Date(Date.UTC(1899, 11, 30) + n * 86400000).toISOString().slice(0, 10);
  }
  return null;
}

/** DD/MM/YYYY; '—' when the value is not a date. */
export function dmy(v: unknown): string {
  const iso = parseAnyDate(v);
  if (!iso) return '—';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

/** DD/MM/YYYY, or '' so a caller can hide the line entirely. */
export function dmyOrEmpty(v: unknown): string {
  const s = dmy(v);
  return s === '—' ? '' : s;
}
