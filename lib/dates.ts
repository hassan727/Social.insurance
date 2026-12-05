import { parseAnyDate } from './employeeReconciliation';

/** One date format on every screen: DD/MM/YYYY. '—' when the value is not a date. */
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
