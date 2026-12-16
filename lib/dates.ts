/**
 * One date format on every screen: DD/MM/YYYY. Pure, so client components can
 * use it — the reconciliation module (server-only) imports it from here.
 */
const pad2 = (v: string | number) => String(v).padStart(2, '0');

/** Any date the sources carry, as yyyy-mm-dd: 2026-09-22, 22-09-2026, 22/9/2026, or an Excel serial. */
/** A calendar date only when the day really exists in that month; never a rolled-over one. */
function realIso(y: number, m: number, d: number): string | null {
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return null;
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${pad2(m)}-${pad2(d)}`;
}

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
    if (mi >= 0) return realIso(Number(printed[3]), mi + 1, Number(printed[2]));
  }
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  if (m) return realIso(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/.exec(s);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    // The sheets hold both DD/MM/YYYY and M/D/YYYY. A first number above 12
    // cannot be a month and a second above 12 cannot be a day, so the value
    // itself says which way round it is; nothing is guessed.
    if (b > 12 && a <= 12) return realIso(Number(m[3]), a, b);
    return realIso(Number(m[3]), b, a);
  }
  const n = Number(s);
  // An Excel day number is PARSED here, not displayed: this is the internal reading
  // that lets a rule compare dates. What a screen prints comes from the sheet's own
  // text (raw_data), never from this value (Hassan, 2026-12-16).
  if (Number.isFinite(n) && n > 20000 && n < 60000) {
    return new Date(Date.UTC(1899, 11, 30) + n * 86400000).toISOString().slice(0, 10);
  }
  return null;
}

/** DD/MM/YYYY; '—' when the value is not a date. */
/**
 * The stored text, shown exactly as it is (Hassan, 2026-12-15: «التاريخ يتنقل زي ما هو،
 * كأنه نص»). No reformatting, no day/month swap, no parsing: whatever the cell says is
 * what the screen says.
 */
export function dmy(v: unknown): string {
  const text = String(v ?? '').trim();
  return text === '' ? '—' : text;
}

/** DD/MM/YYYY, or '' so a caller can hide the line entirely. */
export function dmyOrEmpty(v: unknown): string {
  const s = dmy(v);
  return s === '—' ? '' : s;
}
