/**
 * Excel keeps a long number it cannot display as a number: the cell shows
 * «2.91E+13» while its stored value is the rounded 29103300000000. Reading the
 * stored value would hand the reader fourteen digits that Excel invented, and
 * the reader would accept them because they look complete.
 *
 * So before a sheet is turned into rows, every numeric cell that the sheet
 * itself displays in scientific form is replaced by the text the sheet shows.
 * The reader then sees «2.91E+13», counts six significant digits, and refuses it
 * with SCIENTIFIC_PRECISION_LOSS — the row goes to review instead of a person
 * being created with an invented id. No other cell is touched: money, dates and
 * ordinary numbers keep their values.
 */
export interface LossySheet {
  [address: string]: unknown;
}

export function exposeLossyNumbers(worksheet: LossySheet | null | undefined): number {
  if (!worksheet) return 0;
  let changed = 0;
  for (const address of Object.keys(worksheet)) {
    if (address.startsWith('!')) continue;
    const cell = worksheet[address] as { t?: string; v?: unknown; w?: string } | null;
    if (!cell || cell.t !== 'n' || typeof cell.v !== 'number') continue;
    const shown = typeof cell.w === 'string' ? cell.w : '';
    if (!/[eE][+-]?\d+/.test(shown)) continue;
    if (Math.abs(cell.v) < 1e11) continue;
    cell.t = 's';
    cell.v = shown.trim();
    changed++;
  }
  return changed;
}
