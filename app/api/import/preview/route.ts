import { NextResponse } from 'next/server';
import * as XLSX from 'xlsx';
import { autoMapColumns, SOURCE_COLUMNS, SourceType } from '@/lib/excelParser';
import { supabaseService } from '@/lib/supabaseServer';
import { readUploadedFile } from '@/lib/uploadedFile';
import { workbookKind, notWorkbookMessage } from '@/lib/workbookFile';
import { readImportWorkbook } from '@/lib/workbookRead';
import { findHeaderRowIndex } from '@/lib/headerRow';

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

    // One reader for a workbook or a text table (2026-12-23): the format is the
    // content. A CSV, a TSV, or a text file saved with an .xlsx name is decoded and
    // read as a table; anything else is refused with the reason it actually is.
    const read = readImportWorkbook(buffer);
    if (!read.ok) return NextResponse.json({ error: read.error }, { status: 400 });
    const workbook = read.workbook;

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

    // The real header is not always the first row (2026-12-23): a payroll export
    // starts with the month's figures or with merged group headings, and the header
    // sits on row 2 or 6. Same finder as the import runner.
    const headerRowIndex = findHeaderRowIndex(rawData as unknown[][]);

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

    // Check whether rows for THIS account and period exist in the month table itself.
    // The note must describe what the database holds, not what an old log claims: on
    // 2026-12-29 a run logged "4719 accepted" while the month table held zero rows, and
    // the note told the operator his own failed upload was a previous import. Two rules
    // from 2026-12-07 still hold: the check belongs to the operator's account (E.G was
    // being matched against M.G's November), and a month with no rows is not an import.
    let existingImport = null;
    const periodYear = yearStr ? parseInt(yearStr, 10) : null;
    const periodMonth = monthStr ? parseInt(monthStr, 10) : null;

    const accountId = await resolveAccountId(accountRaw);

    if (sourceType === 'monthly_payroll' || sourceType === 'monthly_insurance') {
      if (periodYear && periodMonth) {
        // One request per type: the real row count for the month, plus the newest
        // row's import_id and created_at, which name the run that actually wrote them.
        let monthCount = 0;
        let newestRow: { import_id: string | null; created_at: string } | null = null;

        if (sourceType === 'monthly_payroll') {
          let q = supabaseService
            .from('monthly_payroll_records')
            .select('import_id, created_at', { count: 'exact' })
            .eq('period_year', periodYear)
            .eq('period_month', periodMonth)
            .eq('is_archived', false);
          if (accountId !== null) q = q.eq('account_id', accountId);
          const { data, count } = await q.order('created_at', { ascending: false }).limit(1);
          monthCount = count ?? 0;
          newestRow = data?.[0] ?? null;
        } else {
          let q = supabaseService
            .from('monthly_insurance_records')
            .select('import_id, created_at', { count: 'exact' })
            .eq('period_year', periodYear)
            .eq('period_month', periodMonth)
            .eq('is_archived', false);
          if (accountId !== null) q = q.eq('account_id', accountId);
          const { data, count } = await q.order('created_at', { ascending: false }).limit(1);
          monthCount = count ?? 0;
          newestRow = data?.[0] ?? null;
        }

        if (monthCount > 0) {
          let fileName: string | null = null;
          if (newestRow?.import_id) {
            const { data: log } = await supabaseService
              .from('import_logs')
              .select('file_name')
              .eq('id', newestRow.import_id)
              .maybeSingle();
            fileName = log?.file_name ?? null;
          }
          existingImport = {
            id: newestRow?.import_id ?? null,
            file_name: fileName,
            created_at: newestRow?.created_at ?? null,
            rows_accepted: monthCount,
          };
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
