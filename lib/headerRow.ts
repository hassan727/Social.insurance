/**
 * Where the real header row is (2026-12-23).
 *
 * A payroll file exported from the company system is not a bare table: the first
 * rows carry the month's figures («عدد ايام الشهر» 31 …) or merged group headings
 * («الاستحقاقات» / «الاستقطاعات»), and the real header — «رقم الاداء الجديد»,
 * «اسم الموظف», «اجمالى عدد ايام عمل الموظف» — sits on row 2, 5 or 6. Taking the
 * first non-empty row as the header read those files wrong, and so did scoring
 * rows by width: an employee row has more filled cells than the header above it,
 * so it always won.
 *
 * The rule here is the one that holds for every file seen so far: the header is
 * the first row in the first 15 that (a) is made of words, not numbers — a data
 * row is mostly numbers and dates — and (b) names the person: it carries an
 * identifier column (code, name, national id). When no row qualifies, the widest
 * text row wins, and failing that the widest row, so an unfamiliar file behaves
 * as it did before.
 */

const HEADER_KEYWORDS = [
  'كود', 'code', 'اسم', 'name', 'قومي', 'قومى', 'national', 'وظيفة', 'job',
  'تاريخ', 'date', 'تأمين', 'مرتب', 'salary', 'إدارة', 'ادارة', 'منطقة', 'منطقه', 'حالة', 'حاله',
];

/** A row that names the person is a header row, not a row of data. */
const IDENTIFIER_WORDS = [
  'رقم الاداء', 'كود', 'code', 'اسم الموظف', 'الاسم', 'national', 'قومي', 'قومى',
  'employee id', 'emp code', 'employee code',
];

/** Arabic spelling varies across exports (أ/إ/آ, ة/ه, ى/ي) and some headers are
 *  padded with tatweel («الاســــتحـــــقـــات»), so compare on one spelling. */
function normalize(text: string): string {
  return text
    .replace(/\u0640/g, '')
    .trim()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

/** A number, an amount or a date — what an employee row is mostly made of. */
function isNumericCell(text: string): boolean {
  if (!/\d/.test(text)) return false;
  return /^[\d\s.,\-\/:٪%]+$/.test(text);
}

export function findHeaderRowIndex(rows: unknown[][], maxScan = 15): number {
  let widestTextRow = -1;
  let widestTextScore = -1;
  let widestRow = 0;
  let widestScore = -1;

  const limit = Math.min(maxScan, rows.length);
  for (let r = 0; r < limit; r++) {
    const cells = (rows[r] || []).map((c) => normalize(String(c ?? '')));
    const nonEmpty = cells.filter(Boolean);
    if (nonEmpty.length < 2) continue;

    const numbers = nonEmpty.filter(isNumericCell).length;
    const keywords = nonEmpty.filter((cell) => HEADER_KEYWORDS.some((kw) => cell.includes(kw))).length;
    const score = keywords * 3 + nonEmpty.length;

    if (score > widestScore) {
      widestScore = score;
      widestRow = r;
    }
    // Mostly numbers: an employee row, never the header.
    if (numbers / nonEmpty.length > 0.2) continue;
    if (nonEmpty.some((cell) => IDENTIFIER_WORDS.some((w) => cell.includes(w)))) return r;
    if (score > widestTextScore) {
      widestTextScore = score;
      widestTextRow = r;
    }
  }

  if (widestTextRow >= 0) return widestTextRow;
  return widestRow;
}
