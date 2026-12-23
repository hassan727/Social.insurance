import { NextResponse } from 'next/server';
import * as XLSX from 'xlsx';
import { autoMapColumns, SOURCE_COLUMNS, SourceType } from '@/lib/excelParser';
import { supabaseService } from '@/lib/supabaseServer';
import { readUploadedFile } from '@/lib/uploadedFile';
import { workbookKind, notWorkbookMessage } from '@/lib/workbookFile';

export const maxDuration = 300;

type AccountRow = { id: number; account_code: string; aliases: string[] | null };

// Resolve the operator-selected account (id, code or alias) the same way the import
// route does. Returns null when it cannot be resolved, and callers must not default.
async function resolveAccountId(raw: string): Promise<number | null> {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const { data, error } = await supabaseService
    .from('company_accounts')
    .select('id, account_code, aliases')
    .eq('is_active', true);
  if (error || !data) return null;
  const asNum = Number(trimmed);
  const lowered = trimmed.toLowerCase();
  const hit = (data as AccountRow[]).find((a) =>
    (Number.isInteger(asNum) && a.id === asNum) ||
    a.account_code.toLowerCase() === lowered ||
    (a.aliases || []).some((x) => String(x).toLowerCase() === lowered),
  );
  return hit ? hit.id : null;
}

export async function POST(request: Request) {
  try {
    const formData = await request.formData();
    const hasFile = !!formData.get('file') || !!formData.get('storage_path');
    const sourceType = formData.get('source_type') as SourceType | null;
    const requestedSheet = formData.get('sheet_name') as string | null;
    const yearStr = formData.get('period_year') as string | null;
    const monthStr = formData.get('period_month') as string | null;
    const accountRaw = (formData.get('company_account') as string | null) || '';

    if (!hasFile || !sourceType) {
      return NextResponse.json({ error: 'الملف ونوع المصدر مطلوبان' }, { status: 400 });
    }

    if (!SOURCE_COLUMNS[sourceType]) {
      return NextResponse.json({ error: 'نوع المصدر غير معروف' }, { status: 400 });
    }

    const up = await readUploadedFile(formData);
    if ('error' in up) return NextResponse.json({ error: up.error }, { status: up.status });
    const buffer = up.buffer;

    let workbook: XLSX.WorkBook;
    try {
      workbook = XLSX.read(buffer, { type: 'buffer', cellDates: true, cellText: true, raw: false });
    } catch {
      // A real reason, not one generic line (2026-12-23): a file that is not a
      // workbook at all is named as what it is; a workbook that cannot be read is
      // named as damaged or protected.
      const kind = workbookKind(buffer);
      return NextResponse.json(
        { error: kind ? 'الملف مصنّف Excel لكنه تالف أو محمي بكلمة سر — تعذر قراءته.' : notWorkbookMessage(buffer) },
        { status: 400 },
      );
    }

    const sheetNames = workbook.SheetNames;
    if (!sheetNames || sheetNames.length === 0) {
      return NextResponse.json({ error: 'الملف لا يحتوي على أي صفحات عمل (Sheets)' }, { status: 400 });
    }

    const targetSheetName = requestedSheet && sheetNames.includes(requestedSheet)
      ? requestedSheet
      : sheetNames[0];

    const worksheet = workbook.Sheets[targetSheetName];
    if (!worksheet) {
      return NextResponse.json({ error: `الصفحة "${targetSheetName}" غير موجودة في الملف` }, { status: 400 });
    }

    // Convert sheet to json array of objects (using raw string representation)
    const rawData = XLSX.utils.sheet_to_json<unknown[]>(worksheet, {
      header: 1,
      defval: '',
      blankrows: false,
    });

    if (rawData.length === 0) {
      return NextResponse.json({ error: 'الصفحة المحددة فارغة لا تحتوي على بيانات' }, { status: 400 });
    }

    // Find the header row (first non-empty row)
    let headerRowIndex = 0;
    while (headerRowIndex < rawData.length && (!rawData[headerRowIndex] || (rawData[headerRowIndex] as unknown[]).length === 0)) {
      headerRowIndex++;
    }

    const headers = (rawData[headerRowIndex] as unknown[]).map((h) => String(h || '').trim()).filter(Boolean);
    if (headers.length === 0) {
      return NextResponse.json({ error: 'لم يتم العثور على عناوين أعمدة صالحة في الملف' }, { status: 400 });
    }

    const dataRows = rawData.slice(headerRowIndex + 1);
    const totalRows = dataRows.length;

    // Build preview rows (up to 10 rows)
    const previewRows = dataRows.slice(0, 10).map((row) => {
      const rowObj: Record<string, string> = {};
      headers.forEach((h, idx) => {
        const val = row[idx];
        rowObj[h] = val !== null && val !== undefined ? String(val).trim() : '';
      });
      return rowObj;
    });

    // Auto map columns
    const mapping = autoMapColumns(headers, sourceType);

    // Check if a previous import exists for THIS account and period.
    // Two rules, both learned on 2026-12-07 when the note named his own failed file back
    // at him: the log has to belong to the operator's account (E.G November was being
    // matched against M.G's November), and a log that accepted zero rows is not an
    // import, it is a failed attempt, so it must not raise the note at all.
    let existingImport = null;
    const periodYear = yearStr ? parseInt(yearStr, 10) : null;
    const periodMonth = monthStr ? parseInt(monthStr, 10) : null;

    const accountId = await resolveAccountId(accountRaw);

    if (sourceType === 'monthly_payroll' || sourceType === 'monthly_insurance') {
      if (periodYear && periodMonth) {
        const byPeriod = supabaseService
          .from('import_logs')
          .select('id, file_name, created_at, rows_accepted')
          .eq('source_type', sourceType)
          .eq('period_year', periodYear)
          .eq('period_month', periodMonth)
          .gt('rows_accepted', 0)
          .order('created_at', { ascending: false })
          .limit(1);
        const { data: existing } = await (accountId === null ? byPeriod : byPeriod.eq('account_id', accountId)).maybeSingle();

        if (existing) {
          existingImport = existing;
        }
      }
    } else {
      // Non-monthly files
      const { data: existing } = await supabaseService
        .from('import_logs')
        .select('id, file_name, created_at, rows_accepted')
        .eq('source_type', sourceType)
        .gt('rows_accepted', 0)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (existing) {
        existingImport = existing;
      }
    }

    return NextResponse.json({
      success: true,
      sheets: sheetNames,
      selectedSheet: targetSheetName,
      headers,
      previewRows,
      totalRows,
      mapping,
      expectedColumns: SOURCE_COLUMNS[sourceType],
      existingImport,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'حدث خطأ أثناء معاينة الملف';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
