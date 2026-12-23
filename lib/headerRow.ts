/**
 * Where the real header row is (2026-12-23).
 *
 * A payroll workbook exported from the company system is not a bare table: the
 * first rows carry the month's figures («عدد ايام الشهر» 31 …) or merged group
 * headings («الاستحقاقات» / «الاستقطاعات»), and the real header — «رقم الاداء
 * الجديد», «اسم الموظف», «اجمالى عدد ايام عمل الموظف» — sits on row 2 or row 6.
 * Taking the first non-empty row as the header read those files wrong, so both the
 * preview and the import now find the header the same way: the row in the first 15
 * that carries the most known column words and cells.
 */

const HEADER_KEYWORDS = [
  'كود', 'code', 'اسم', 'name', 'قومي', 'قومى', 'national', 'وظيفة', 'job',
  'تاريخ', 'date', 'تأمين', 'مرتب', 'salary', 'إدارة', 'ادارة', 'منطقة', 'منطقه', 'حالة', 'حاله',
];

export function findHeaderRowIndex(rows: unknown[][], maxScan = 15): number {
  let headerRowIndex = 0;
  let maxHeaderScore = 0;
  const limit = Math.min(maxScan, rows.length);
  for (let r = 0; r < limit; r++) {
    const row = (rows[r] || []).map((c) => String(c ?? '').trim().toLowerCase());
    const nonEmptyCells = row.filter(Boolean);
    const matchedKeywords = nonEmptyCells.filter((cell) => HEADER_KEYWORDS.some((kw) => cell.includes(kw))).length;
    const score = matchedKeywords * 3 + nonEmptyCells.length;
    if (score > maxHeaderScore && nonEmptyCells.length >= 2) {
      maxHeaderScore = score;
      headerRowIndex = r;
    }
  }
  return headerRowIndex;
}
