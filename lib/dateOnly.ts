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
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return fromDateObject(value);
  if (typeof value === 'number') return fromExcelSerial(value);

  // Text is stored as it is written (Hassan, 2026-12-15: «التاريخ يتنقل زي ما هو،
  // كأنه نص. متعدلش في التواريخ»). No parsing, no reordering, no format change:
  // «01/08/2018» stays «01/08/2018» and «2018-08-01» stays «2018-08-01».
  const text = String(value).trim();
  return text === '' ? null : text;
}

/** Today's date in Cairo, as yyyy-mm-dd. offsetDays moves it by whole days. */
export function todayInSheets(offsetDays = 0): string {
  const at = offsetDays ? new Date(Date.now() + offsetDays * 86400000) : new Date();
  return fromDateObject(at) ?? '';
}
