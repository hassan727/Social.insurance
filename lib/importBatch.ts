/**
 * Rows one batch request may carry.
 *
 * Deliberately small: the slowest tab measured (Bank ACC., 11 rows/s) needs ~36s for
 * 400 rows and the workbook is re-read on every request, so a bigger window only moves
 * the platform ceiling closer. One number, used by the screen and by the route.
 */
export const IMPORT_BATCH_ROWS = Number(process.env.IMPORT_BATCH_ROWS ?? 400);

/** The destination a source type feeds. There is no default: unknown is an error. */
export const SOURCE_TYPE_KINDS: Record<string, 'payroll' | 'insurance' | 'incoming' | 'resignation'> = {
  monthly_payroll: 'payroll',
  payroll: 'payroll',
  monthly_insurance: 'insurance',
  insurance: 'insurance',
  official_insurance_print: 'insurance',
  incoming_insurance: 'incoming',
  resignation: 'resignation',
  res: 'resignation',
};

export class ImportSourceTypeError extends Error {}

/**
 * Which destination this sheet feeds.
 *
 * The sheet's own source type wins; the job's type is only a fallback for a sheet that
 * has none. A sheet whose type disagrees with the job's is refused rather than resolved
 * silently, and a missing or unknown type is refused too: the tab's name is never used
 * to guess, because a name is a label a person can change (2026-12-28 review, item 4).
 */
export function kindForSheet(
  sheetType: string | null | undefined,
  jobType: string | null | undefined,
  sheetName: string,
): 'payroll' | 'insurance' | 'incoming' | 'resignation' {
  const sheet = String(sheetType ?? '').trim().toLowerCase();
  const job = String(jobType ?? '').trim().toLowerCase();

  // Two spellings of the same destination are not a conflict: monthly_payroll and
  // payroll both feed payroll. The comparison is on the destination, not the string.
  const sheetKind = sheet ? SOURCE_TYPE_KINDS[sheet] : undefined;
  const jobKind = job ? SOURCE_TYPE_KINDS[job] : undefined;
  if (sheetKind && jobKind && sheetKind !== jobKind) {
    throw new ImportSourceTypeError(
      `نوع الورقة "${sheetName}" (${sheet}) يغذّي ${sheetKind} بينما نوع العملية (${job}) يغذّي ${jobKind}. ` +
        'لا يُحل التعارض تلقائيًا — صحّح الاختيار قبل التشغيل.',
    );
  }

  const chosen = sheet || job;
  if (!chosen) {
    throw new ImportSourceTypeError(
      `نوع الاستيراد غير محدد للورقة "${sheetName}". حدّده لكل ورقة قبل التشغيل — لا يُخمَّن من اسم الورقة.`,
    );
  }

  const kind = SOURCE_TYPE_KINDS[chosen];
  if (!kind) {
    throw new ImportSourceTypeError(
      `نوع الاستيراد "${chosen}" غير معروف للورقة "${sheetName}". الأنواع المدعومة: ${Object.keys(SOURCE_TYPE_KINDS).join(', ')}.`,
    );
  }
  return kind;
}

/**
 * The window one request may own.
 *
 * The ceiling is enforced here, not by the screen: a request that asks for the whole
 * sheet still gets one batch, so no caller can reach the platform timeout by asking for
 * more rows (2026-12-28 review, m2). The end is exclusive.
 */
export function resolveWindow(
  startRow: number,
  requestedEnd: number | null,
  totalRows: number,
  batchRows: number = IMPORT_BATCH_ROWS,
): { start: number; end: number; done: boolean } {
  // A batch size that is zero, negative or not a number would make the window empty
  // and the sheet would never advance, so it falls back to the configured size.
  const size = Number.isFinite(batchRows) && batchRows > 0 ? Math.trunc(batchRows) : IMPORT_BATCH_ROWS;
  const start = Number.isFinite(startRow) && startRow >= 0 ? Math.trunc(startRow) : 0;
  const total = Number.isFinite(totalRows) && totalRows > 0 ? Math.trunc(totalRows) : 0;

  // A start past the end of the sheet is finished, not a window with end < start.
  if (total > 0 && start >= total) return { start, end: start, done: true };

  const hardEnd = total > 0 ? total : start + size;
  const maxEnd = Math.min(start + size, hardEnd);
  const asked = requestedEnd !== null && Number.isFinite(requestedEnd) && requestedEnd > start
    ? Math.trunc(requestedEnd)
    : maxEnd;
  const end = Math.min(asked, maxEnd);
  return { start, end: Math.max(end, start), done: false };
}

/**
 * Reduce a row to the columns one destination table may carry.
 *
 * Every destination has its own whitelist, and a key outside it is refused by both the
 * plan validator and the database. A row built once for the whole sheet is therefore
 * filtered here, so an incoming or a resignation row is runnable instead of being
 * rejected for a payroll-only column. Reference keys are always kept: they name an
 * operation in the same plan and are resolved by the database, not written as columns.
 */
export function destinationColumns(
  allowed: readonly string[],
  values: Record<string, string | number | null | undefined>,
): Record<string, string | number | null> {
  const allow = new Set(allowed);
  const out: Record<string, string | number | null> = {};
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) continue;
    if (allow.has(key) || key.endsWith('_ref')) out[key] = value;
  }
  return out;
}
