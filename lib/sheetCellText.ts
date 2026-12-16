/**
 * The sheet's own text for the cells that hold a real date.
 *
 * A date cell is read as a calendar day so the database and every rule can
 * compare it (lib/dateOnly.ts). That read throws away the way the sheet writes it:
 * a cell the file shows as «12/3/2026» becomes 2026-12-03. Hassan, 2026-12-16: a
 * date that comes from a sheet is shown exactly as the sheet writes it, so the
 * import keeps both — the day in its column, the text in raw_data.
 *
 * Pure: the caller passes the row as the raw read gave it (Date objects) and the
 * same row as the file's text, which is what `sheet_to_json(..., { raw: false })`
 * returns for the same sheet.
 */
export function dateCellTextByHeader(
  rawRow: readonly unknown[],
  textRow: readonly unknown[],
  headers: readonly string[]
): Record<string, string> {
  const out: Record<string, string> = {};
  for (let c = 0; c < headers.length; c++) {
    const header = String(headers[c] ?? '').trim();
    if (!header) continue;
    if (!(rawRow[c] instanceof Date)) continue;
    const shown = textRow[c] === null || textRow[c] === undefined ? '' : String(textRow[c]).trim();
    if (shown) out[header] = shown;
  }
  return out;
}

/**
 * The sheet's own text of one date cell, from a row the import kept: raw_data
 * carries the text under the sheet's own header. Null when it is not there, so the
 * caller can fall back to the stored value as it is.
 */
export function sheetDateTextOf(
  row: { raw_data?: unknown } | null | undefined,
  headers: readonly string[]
): string | null {
  const raw = (row?.raw_data ?? null) as Record<string, unknown> | null;
  if (!raw) return null;
  for (const h of headers) {
    const v = raw[h];
    if (v === null || v === undefined) continue;
    const t = String(v).trim();
    if (t) return t;
  }
  return null;
}

/**
 * Which number the sheet puts first in a date cell: «12/3/2026» is the third of
 * December under m/d/yyyy and the twelfth of March under d/m/yyyy, and only the
 * cell's own number format says which (Hassan, 2026-12-16). A format that starts
 * with the year (yyyy-mm-dd) is unambiguous and gets no label, and anything that
 * names only one of the day and the month says nothing about the order.
 */
export type DateOrder = 'mdy' | 'dmy';

export function dateOrderOfFormat(format: string | null | undefined): DateOrder | null {
  const f = String(format ?? '')
    .toLowerCase()
    .replace(/\[[^\]]*\]/g, '')
    .replace(/"[^"]*"/g, '');
  const y = f.search(/y/);
  const m = f.search(/m/);
  const d = f.search(/d/);
  if (m < 0 || d < 0) return null;
  const first = [y >= 0 ? { k: 'y', i: y } : null, { k: 'm', i: m }, { k: 'd', i: d }]
    .filter((x): x is { k: string; i: number } => x !== null)
    .sort((a, b) => a.i - b.i)[0];
  if (first.k === 'y') return null; // year first: nothing to disambiguate
  return m < d ? 'mdy' : 'dmy';
}

/** The order label a screen prints under a date: the sheet's own order, or none. */
export function dateOrderLabel(order: DateOrder | null | undefined): string | null {
  if (order === 'mdy') return 'شهر / يوم / سنة';
  if (order === 'dmy') return 'يوم / شهر / سنة';
  return null;
}

/**
 * The order of every date cell of one row, keyed by the sheet's own header.
 * `formats[c]` is the number format the workbook holds for that cell (`cell.z`).
 */
export function dateCellOrderByHeader(
  rawRow: readonly unknown[],
  formats: readonly (string | null | undefined)[],
  headers: readonly string[]
): Record<string, DateOrder> {
  const out: Record<string, DateOrder> = {};
  for (let c = 0; c < headers.length; c++) {
    const header = String(headers[c] ?? '').trim();
    if (!header) continue;
    if (!(rawRow[c] instanceof Date)) continue;
    const order = dateOrderOfFormat(formats[c] ?? null);
    if (order) out[header] = order;
  }
  return out;
}

/** The saved order of one date cell, from the row the import kept. */
export function sheetDateOrderOf(
  row: { raw_data?: unknown } | null | undefined,
  headers: readonly string[]
): DateOrder | null {
  const raw = (row?.raw_data ?? null) as Record<string, unknown> | null;
  const map = (raw?.__date_order ?? null) as Record<string, unknown> | null;
  if (!map) return null;
  for (const h of headers) {
    const v = map[h];
    if (v === 'mdy' || v === 'dmy') return v;
  }
  return null;
}
