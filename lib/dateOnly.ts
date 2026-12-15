/**
 * One rule for a calendar day (Hassan, 2026-12-15).
 *
 * A date in a sheet is a day, not an instant: «تاريخ استلام العمل» = 2018-08-01
 * means that day, and it must be stored and printed as 2018-08-01.
 *
 * The bug this replaces: every import path read a Date cell with
 * `value.toISOString().split('T')[0]`. toISOString converts to UTC first, and
 * Cairo is east of Greenwich, so a cell holding 2018-08-01 came back as
 * 2018-07-31 — one day short, silently, in every imported date. The master row
 * kept that shifted value forever (uploads never overwrite master fields).
 *
 * So: never toISOString on a calendar day. A Date is read as the day it falls on
 * in the sheets' own timezone, an Excel serial is read as a plain day number, and
 * text is read as the day it spells. Nothing depends on the server's timezone.
 */

/** The sheets are Egyptian; a day is decided in Cairo, whatever the server runs in. */
export const SHEET_TIME_ZONE = 'Africa/Cairo';

const dayInZone = new Intl.DateTimeFormat('en-CA', {
  timeZone: SHEET_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const pad = (n: number) => String(n).padStart(2, '0');
const iso = (y: number, m: number, d: number) => `${String(y).padStart(4, '0')}-${pad(m)}-${pad(d)}`;

/** A real calendar day, or null for 2018-02-31 and friends. */
function realDay(y: number, m: number, d: number): string | null {
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return null;
  if (y < 1900 || y > 2200 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const probe = new Date(Date.UTC(y, m - 1, d));
  if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== m - 1 || probe.getUTCDate() !== d) return null;
  return iso(y, m, d);
}

/** An Excel day number (1899-12-30 is day 0) as yyyy-mm-dd. Timezone-free. */
export function fromExcelSerial(serial: number): string | null {
  if (!Number.isFinite(serial)) return null;
  const days = Math.floor(serial);
  if (days <= 0 || days > 2958465) return null; // 9999-12-31
  const d = new Date(Date.UTC(1899, 11, 30) + days * 86400000);
  return realDay(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

/** The calendar day a Date falls on in Cairo — never the UTC day. */
export function fromDateObject(value: Date): string | null {
  if (Number.isNaN(value.getTime())) return null;
  const parts = dayInZone.formatToParts(value);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const y = get('year');
  const m = get('month');
  const d = get('day');
  if (!y || !m || !d) return null;
  return iso(y, m, d);
}

/**
 * The one function every import path calls.
 * Accepts a Date, an Excel serial, or the text shapes these files use
 * (2018-08-01 · 01/08/2018 · 1-8-2018 · 2018-08-01T00:00:00Z).
 */
export function dateOnly(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) return fromDateObject(value);
  if (typeof value === 'number') return fromExcelSerial(value);

  const text = String(value).trim();
  if (!text) return null;

  // A leading yyyy-mm-dd wins even when a time follows: the day is already stated.
  let m = text.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s].*)?$/);
  if (m) return realDay(Number(m[1]), Number(m[2]), Number(m[3]));

  // d/m/y or m/d/y: the value itself says which way round when a number is above 12.
  m = text.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    const y = Number(m[3]);
    if (b > 12 && a <= 12) return realDay(y, a, b); // d/m/y
    if (a > 12 && b <= 12) return realDay(y, b, a); // m/d/y
    return realDay(y, b, a); // the sheets' own order: day first
  }

  // A long form date ("Wed Aug 01 2018…"): read it, then take its Cairo day.
  const parsed = new Date(text);
  return Number.isNaN(parsed.getTime()) ? null : fromDateObject(parsed);
}

/** Today's date in Cairo, as yyyy-mm-dd. offsetDays moves it by whole days. */
export function todayInSheets(offsetDays = 0): string {
  const at = offsetDays ? new Date(Date.now() + offsetDays * 86400000) : new Date();
  return fromDateObject(at) ?? '';
}
