/**
 * One date format on every screen: DD/MM/YYYY. Pure, so client components can
 * use it — the reconciliation module (server-only) imports it from here.
 */
const pad2 = (v: string) => String(v).padStart(2, '0');

/** Any date the sources carry, as yyyy-mm-dd: 2026-09-22, 22-09-2026, 22/9/2026, or an Excel serial. */
export function parseAnyDate(v: unknown): string | null {
  const s = String(v ?? '').trim();
  if (!s || s === '—') return null;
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
