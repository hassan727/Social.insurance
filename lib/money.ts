/** Money for the screen: a number in ج.م, or «—» when the value is not a number. */
const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';

export function formatEgp(value: unknown): string {
  if (value === null || value === undefined) return '—';
  let s = String(value).trim();
  if (!s || s === '—') return '—';
  s = s.replace(/[٠-٩]/g, (d) => String(AR_DIGITS.indexOf(d))).replace(/[,\s]/g, '');
  const n = Number(s);
  if (!Number.isFinite(n)) return '—';
  return `${n.toLocaleString('en-US')} ج.م`;
}
