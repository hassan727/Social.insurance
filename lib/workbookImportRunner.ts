import 'server-only';
import { importMultiSheetExcel, type ImportResult } from '@/lib/smartImportService';
import { isSourceType, SOURCE_LABELS, type SourceType } from '@/lib/excelParser';
import { groupImportIssues } from '@/lib/importIssues';
import { supabaseService } from '@/lib/supabaseServer';
import { resolveAccountId } from '@/lib/accountResolver';
import { readUploadedFile } from '@/lib/uploadedFile';
import { readImportWorkbook } from '@/lib/workbookRead';
import { validateOverrides } from '@/lib/smartImportAnalysis';
import { createDryRunClient, type WriteTally } from '@/lib/dryRunClient';

/**
 * ONE import path for every screen.
 *
 * Both /import and /smart-import hand their request to this function. It reads
 * the workbook, takes EVERY tab in it unless the caller names a subset, stores
 * each tab verbatim, and matches on the 14-digit national id — the same
 * behaviour, one implementation (owner decision, 2026-12-09).
 *
 * `dry_run` (or the legacy `preview`) runs the whole thing against the dry-run
 * client: it reads, classifies, matches and reports counts, and writes zero rows.
 */

export interface ImportRunOutcome {
  status: number;
  payload: Record<string, unknown>;
}

function tabReport(sheetName: string, result: ImportResult) {
  return {
    tab: sheetName,
    rows_read: result.total_rows,
    would_write: result.write_tally ?? null,
    conflicts_written: result.conflicts_written ?? 0,
    incoming_sample: result.incoming_sample ?? null,
    new_employees: result.new_employees,
    updated_employees: result.updated_employees,
    skipped_rows: result.skipped_rows,
    imported_rows: result.imported_rows ?? Math.max(0, result.total_rows - result.skipped_rows),
    partial: result.partial ?? false,
    blank_rows: result.blank_rows ?? 0,
    errors: result.errors,
    warnings: result.warnings ?? null,
    // The same facts, grouped by kind with their row span (Hassan, 2026-12-19):
    // twelve identical lines become one, and a name-spelling difference is kept
    // apart from a real problem.
    issues: groupImportIssues([...result.errors, ...(result.warnings ?? [])]),
    success: result.success,
  };
}

export type TabEvent = NonNullable<import('@/lib/smartImportService').ImportRunOptions['onTab']> extends (e: infer E) => void ? E : never;

export async function runWorkbookImport(formData: FormData, onTab?: (e: TabEvent) => void): Promise<ImportRunOutcome> {
  const hasFile = !!formData.get('file') || !!formData.get('storage_path');
  const fileName = String(formData.get('file_name') || (formData.get('file') as File | null)?.name || 'file.xlsx');
  const rawAccount = (formData.get('company_account') as string | null) || '';
  const selectedSheetsStr = formData.get('selected_sheets') as string | null;
  const dryRun = String(formData.get('dry_run') || '') === 'true' || String(formData.get('preview') || '') === 'true';

  // Operator-declared source type and period. When they are sent they are the
  // ONLY authority on what this file is: the runner never falls back to reading
  // a tab name or to today's date. When they are absent (the legacy /smart-import
  // screen) the tab-name heuristics stay exactly as they were.
  const rawSourceType = String(formData.get('source_type') || '').trim();
  if (rawSourceType && !isSourceType(rawSourceType)) {
    return { status: 400, payload: { error: `نوع المصدر غير معروف: ${rawSourceType}` } };
  }
  const sourceType: SourceType | null = rawSourceType ? (rawSourceType as SourceType) : null;
  const isMonthlySource = sourceType === 'monthly_payroll' || sourceType === 'monthly_insurance';
  let periodYear: number | null = null;
  let periodMonth: number | null = null;
  if (isMonthlySource) {
    periodYear = Number(String(formData.get('period_year') || '').trim());
    periodMonth = Number(String(formData.get('period_month') || '').trim());
    if (!Number.isInteger(periodYear) || periodYear < 2000 || periodYear > 2100) {
      return { status: 400, payload: { error: 'حدّد سنة الملف (2000–2100) — لا تُؤخذ السنة من تاريخ اليوم' } };
    }
    if (!Number.isInteger(periodMonth) || periodMonth < 1 || periodMonth > 12) {
      return { status: 400, payload: { error: 'حدّد شهر الملف (1–12) — لا يوجد شهر افتراضي' } };
    }
  }
  const requestedSheet = String(formData.get('sheet_name') || '').trim();

  if (!hasFile) return { status: 400, payload: { error: 'الملف مطلوب' } };

  // Explicit validated account context is mandatory — no default, no name-prefix guessing.
  if (!rawAccount.trim()) {
    return { status: 400, payload: { error: 'يجب اختيار الحساب (الشركة) صراحةً قبل الاستيراد — لا يوجد حساب افتراضي' } };
  }
  const accountId = await resolveAccountId(rawAccount);
  if (accountId === null) {
    return { status: 400, payload: { error: 'الحساب المحدد غير معروف. أضفه أولاً في الحسابات أو راجع الإدخال — لا يوجد افتراض تلقائي.' } };
  }
  const { data: accountRow } = await supabaseService
    .from('company_accounts')
    .select('account_code, aliases')
    .eq('id', accountId)
    .single();
  const companyAccount =
    (accountRow?.aliases || []).find((a: string) => /^[A-Za-z]\.[A-Za-z]/.test(a.trim())) ||
    accountRow?.account_code ||
    rawAccount.trim();

  const up = await readUploadedFile(formData);
  if ('error' in up) return { status: up.status, payload: { error: up.error } };

  // One reader for a workbook or a text table (2026-12-23).
  const read = readImportWorkbook(up.buffer);
  if (!read.ok) return { status: 400, payload: { error: read.error } };
  const workbook = read.workbook;

  // The operator-chosen sheet wins; otherwise every tab in the file, unless the
  // caller names a subset.
  let selectedSheets: string[] = workbook.SheetNames;
  if (requestedSheet) {
    selectedSheets = [requestedSheet];
  } else if (selectedSheetsStr) {
    const parsed = JSON.parse(selectedSheetsStr) as string[];
    if (Array.isArray(parsed) && parsed.length > 0) selectedSheets = parsed;
  }
  if (selectedSheets.length === 0) return { status: 400, payload: { error: 'الملف لا يحتوي على أي صفحات عمل (Sheets)' } };
  for (const sheetName of selectedSheets) {
    if (!workbook.Sheets[sheetName]) {
      return { status: 400, payload: { error: `الورقة "${sheetName}" غير موجودة في الملف` } };
    }
  }

  let overrides: Map<string, number> | undefined;
  const rejectedApprovals: { national_id: string; reason: string }[] = [];
  const rawOverrides = formData.get('account_overrides');
  if (rawOverrides) {
    let wanted: { national_id: string; account_id: number; manual?: boolean }[] = [];
    try {
      wanted = JSON.parse(String(rawOverrides));
    } catch {
      return { status: 400, payload: { error: 'صيغة اعتماد الحسابات غير صحيحة' } };
    }
    if (Array.isArray(wanted) && wanted.length > 0) {
      const v = await validateOverrides(workbook, accountId, wanted.filter((w) => /^\d{14}$/.test(String(w?.national_id)) && Number.isInteger(w?.account_id)));
      overrides = v.ok;
      rejectedApprovals.push(...v.rejected);
    }
  }

  const tally: WriteTally = {};
  const db = dryRun ? createDryRunClient(tally) : undefined;
  const results = await importMultiSheetExcel(companyAccount, workbook, selectedSheets, fileName, accountId, overrides, {
    db, dryRun, tally, onTab, sourceType, periodYear, periodMonth,
  });

  const summary = {
    total_sheets_imported: selectedSheets.length,
    total_rows_read: 0,
    total_new_employees: 0,
    total_updated_employees: 0,
    total_skipped_rows: 0,
    total_errors: 0,
    total_cross_account_conflicts: 0,
    total_conflicts_written: 0,
    sheets_success: 0,
    sheets_partial: 0,
    sheets_failed: 0,
  };
  for (const result of Object.values(results)) {
    summary.total_rows_read += result.total_rows;
    summary.total_new_employees += result.new_employees;
    summary.total_updated_employees += result.updated_employees;
    summary.total_skipped_rows += result.skipped_rows;
    summary.total_errors += result.errors.length;
    summary.total_cross_account_conflicts += result.cross_account_conflicts?.length ?? 0;
    summary.total_conflicts_written += result.conflicts_written ?? 0;
    if (!result.success) summary.sheets_failed++;
    else if (result.partial) summary.sheets_partial++;
    else summary.sheets_success++;
  }

  // The summary says what actually happened to the rows: how many were written and
  // how many were refused for review. A sheet with one bad row is not "failed" when
  // thousands of rows were stored — that wording used to read as if nothing landed.
  const written = summary.total_new_employees + summary.total_updated_employees;
  const refused = summary.total_skipped_rows;
  const tabsWithErrors = Object.values(results).filter((r) => r.errors.length > 0).length;
  const perTab = tabsWithErrors > 0 ? ` — تفاصيل الأخطاء لكل ورقة تحت` : '';
  const message = dryRun
    ? `تجربة بدون كتابة: ${summary.total_rows_read} صف مقروء، ${written} صف كان هيتكتب، ${refused} صف كان هيترفض للمراجعة${perTab}`
    : written > 0 && refused > 0
      ? `تم كتابة ${written} صف من ${summary.total_rows_read} صف مقروء، و${refused} صف اترفض للمراجعة${perTab}`
      : written > 0
        ? `تم كتابة ${written} صف من ${summary.total_rows_read} صف مقروء، بدون رفض`
        : `لم يُكتب أي صف: ${refused} صف اترفض للمراجعة${perTab}`;

  return {
    status: 200,
    payload: {
      success: summary.sheets_failed === 0,
      dry_run: dryRun,
      message,
      summary,
      // Per-tab report: what each tab read and what it wrote (or would write).
      tabs: selectedSheets.map((name) => tabReport(name, results[name])),
      // Whole-file write tally, by table — the proof of what a dry run touched.
      write_tally: dryRun ? tally : undefined,
      // What the operator declared, echoed back so the screen can prove it was applied.
      applied: {
        source_type: sourceType,
        source_label: sourceType ? SOURCE_LABELS[sourceType] : null,
        period_year: periodYear,
        period_month: periodMonth,
        sheet_name: selectedSheets.length === 1 ? selectedSheets[0] : null,
        sheets: selectedSheets,
      },
      approvals_applied: overrides?.size ?? 0,
      approvals_rejected: rejectedApprovals,
      detailed_results: results,
      // The fields /import has always displayed.
      totalRowsRead: summary.total_rows_read,
      rowsAccepted: summary.total_new_employees + summary.total_updated_employees,
      rowsRejected: summary.total_skipped_rows,
      rejectedReasons: Object.values(results).flatMap((r) => r.errors).slice(0, 50),
      counts: {
        rowsRead: summary.total_rows_read,
        newEmployees: summary.total_new_employees,
        updatedEmployees: summary.total_updated_employees,
        skippedRows: summary.total_skipped_rows,
        conflicts: summary.total_conflicts_written,
        wouldWrite: tally,
      },
    },
  };
}
