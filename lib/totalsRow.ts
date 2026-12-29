/**
 * A totals line is not a person.
 *
 * Hassan's rule: the totals row at the end of a payroll sheet exists to check the
 * numbers of the sheet — it must never be read as an employee and never sent to
 * review as a bad national id.
 *
 * Recognising it by the label alone is not enough: a totals line usually carries
 * "الإجمالي" in the NAME column, so the code and name cells are not both empty and
 * the old check (`!rawCode && !rawName && rowValues[0] === 'الإجمالي'`) let it
 * through. This looks at every cell of the row instead, after removing the tatweel
 * and diacritics a sheet's label often carries and a trailing colon or full stop.
 */
const TOTALS_WORDS = /^(الإجمالى|الاجمالى|الإجمالي|الاجمالي|إجمالى|إجمالي|اجمالى|اجمالي|total|grand total)$/i;

export function normalizeTotalsCell(value: unknown): string {
  return String(value ?? '')
    .replace(/[\u0640\u064B-\u0652]/g, '') // tatweel + diacritics
    .replace(/[:.،]+$/g, '')
    .trim();
}

/** True when any cell of the row is a totals label. */
export function isTotalsRow(cells: readonly unknown[]): boolean {
  return cells.some((cell) => TOTALS_WORDS.test(normalizeTotalsCell(cell)));
}
