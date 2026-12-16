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
