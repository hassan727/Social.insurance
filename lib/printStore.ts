import { supabaseService } from './supabaseServer';
import { parsePrintSheet, type ParsedPrint } from './printParser';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabaseService as any;

const BATCH = 500;

export type PrintImport = {
  id: string;
  file_name: string;
  sheet_name: string | null;
  row_count: number;
  rows_with_national_id: number;
  distinct_national_ids: number;
  duplicate_national_ids: number;
  latest_period_start: string | null;
  print_date_used: string | null;
  columns_found: Record<string, number> | null;
  headers_unused: string[] | null;
  accounts: Record<string, number> | null;
  uploaded_at: string;
};

export type StoredPrintRow = {
  national_id: string | null;
  insurance_number: string | null;
  employee_name: string | null;
  insurance_job_title: string | null;
  company_account: string | null;
  subscription_start_date: string | null;
  wage_start_date: string | null;
  insurance_salary: number | null;
  performance_number: string | null;
  status: string | null;
  raw: Record<string, unknown> | null;
};

export async function latestPrintImport(): Promise<PrintImport | null> {
  const { data, error } = await db
    .from('official_print_imports')
    .select('*')
    .order('uploaded_at', { ascending: false })
    .limit(1);
  if (error) throw new Error(`reading the print import failed: ${error.message}`);
  return ((data ?? [])[0] as PrintImport | undefined) ?? null;
}

/** Every row of one print. Paged, so a bigger print than today's still loads. */
export async function printRowsOf(importId: string): Promise<StoredPrintRow[]> {
  const all: StoredPrintRow[] = [];
  const page = 1000;
  for (let from = 0; ; from += page) {
    const { data, error } = await db
      .from('official_print_rows')
      .select(
        'national_id, insurance_number, employee_name, insurance_job_title, company_account, subscription_start_date, wage_start_date, insurance_salary, performance_number, status, raw'
      )
      .eq('import_id', importId)
      .order('id', { ascending: true })
      .range(from, from + page - 1);
    if (error) throw new Error(`reading print rows failed: ${error.message}`);
    const rows = (data ?? []) as StoredPrintRow[];
    all.push(...rows);
    if (rows.length < page) break;
  }
  return all;
}

/**
 * Store one uploaded print. The rows land in batches; if any batch fails the
 * whole import row is deleted, so a half-stored print can never be the print a
 * number was computed from.
 */
export async function storePrintImport(input: {
  fileName: string;
  sheetName: string | null;
  parsed: ParsedPrint;
  printDate?: string | null;
}): Promise<PrintImport> {
  const { parsed } = input;
  const printDate = input.printDate ?? parsed.stats.latest_period_start ?? null;

  const { data, error } = await db
    .from('official_print_imports')
    .insert({
      file_name: input.fileName,
      sheet_name: input.sheetName,
      row_count: parsed.stats.rows_total,
      rows_with_national_id: parsed.stats.rows_with_national_id,
      distinct_national_ids: parsed.stats.distinct_national_ids,
      duplicate_national_ids: parsed.stats.duplicate_national_ids,
      latest_period_start: parsed.stats.latest_period_start,
      print_date_used: printDate,
      columns_found: parsed.columns,
      headers_unused: parsed.headersUnused,
      accounts: parsed.stats.accounts,
    })
    .select('*');
  if (error) throw new Error(`storing the print import failed: ${error.message}`);
  const importRow = (data ?? [])[0] as PrintImport | undefined;
  if (!importRow) throw new Error('storing the print import returned no row');

  try {
    for (let i = 0; i < parsed.rows.length; i += BATCH) {
      const batch = parsed.rows.slice(i, i + BATCH).map((r) => ({
        import_id: importRow.id,
        row_number: r.row_number,
        national_id: r.national_id,
        insurance_number: r.insurance_number,
        employee_name: r.employee_name,
        insurance_job_title: r.insurance_job_title,
        company_account: r.company_account,
        subscription_start_date: r.subscription_start_date,
        wage_start_date: r.wage_start_date,
        insurance_salary: r.insurance_salary,
        performance_number: r.performance_number,
        status: r.status,
        raw: r.raw,
      }));
      const { error: batchError } = await db.from('official_print_rows').insert(batch);
      if (batchError) throw new Error(`storing print rows ${i}-${i + batch.length} failed: ${batchError.message}`);
    }
    const { count } = await db
      .from('official_print_rows')
      .select('id', { count: 'exact', head: true })
      .eq('import_id', importRow.id);
    if (typeof count === 'number' && count !== parsed.rows.length) {
      throw new Error(`stored ${count} print rows, the file had ${parsed.rows.length}`);
    }
    return importRow;
  } catch (err) {
    await db.from('official_print_imports').delete().eq('id', importRow.id);
    throw err;
  }
}

/** Parse a workbook buffer and store it. Used by the upload route. */
export async function importPrintWorkbook(
  buffer: Buffer | ArrayBuffer,
  fileName: string
): Promise<{ importRow: PrintImport; parsed: ParsedPrint }> {
  // Imported here so the parser stays free of the xlsx dependency.
  const XLSX = await import('xlsx');
  const wb = XLSX.read(buffer, { type: 'buffer', cellDates: false });
  const sheetName = wb.SheetNames[0];
  if (!sheetName) throw new Error('الملف مفيهوش أي ورقة');
  const sheet = wb.Sheets[sheetName];
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: true, defval: null });
  // The same grid with the file's own text, so a date keeps the sheet's spelling
  // next to the day the parser computes (Hassan, 2026-12-16).
  const matrixText = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: false, defval: null });
  const parsed = parsePrintSheet(matrix as unknown[][], matrixText as unknown[][]);
  if (parsed.rows.length === 0) throw new Error('لا توجد صفوف مقروءة في الملف');
  if (Object.keys(parsed.columns).length < 3) {
    throw new Error(`الأعمدة غير مفهومة: تم التعرف على ${Object.keys(parsed.columns).length} عمود فقط`);
  }
  const importRow = await storePrintImport({ fileName, sheetName, parsed });
  return { importRow, parsed };
}
