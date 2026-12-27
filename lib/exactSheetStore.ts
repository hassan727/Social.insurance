import * as XLSX from 'xlsx';
import { supabaseService } from './supabaseServer';

export interface ExactStoreResult {
  stored: boolean;
  rows_read: number;
  rows_stored: number;
  columns_stored: number;
  warning?: string;
  // Per-tab import report: rows stored/linked/in review by reason, columns, dash cells kept.
  report?: Record<string, unknown>;
}

/**
 * exact_relink() begins with `truncate exact_sheets.row_link, exact_sheets.review_queue`
 * and then rebuilds both tables by joining src_row against public.employees_master (and
 * person_identifiers through it). If that source is empty the rebuild inserts nothing,
 * so the truncate would destroy every existing link with no way back. The guard checks
 * the source first and refuses to call the function at all when it cannot rebuild.
 */
async function relinkSourceReady(
  db: typeof supabaseService
): Promise<{ ok: boolean; reason?: string }> {
  const countOf = async (table: string): Promise<{ n: number; err: string | null }> => {
    const q = (db as unknown as {
      from: (t: string) => {
        select: (c: string, o: { count: 'exact'; head: true }) => PromiseLike<{ count: number | null; error: { message: string } | null }>;
      };
    }).from(table).select('*', { count: 'exact', head: true });
    const res = await q;
    if (res.error) return { n: -1, err: res.error.message };
    return { n: res.count ?? 0, err: null };
  };
  const master = await countOf('employees_master');
  if (master.err) return { ok: false, reason: `تعذّر التأكد من employees_master (${master.err}) — الربط لم يُنفَّذ حفاظًا على الروابط القائمة` };
  if (master.n <= 0) return { ok: false, reason: 'employees_master فاضي — exact_relink بيمسح كل الروابط قبل ما يعيد بناءها، فمتنفّذتش' };
  const ids = await countOf('person_identifiers');
  if (ids.err) return { ok: false, reason: `تعذّر التأكد من person_identifiers (${ids.err}) — الربط لم يُنفَّذ حفاظًا على الروابط القائمة` };
  if (ids.n <= 0) return { ok: false, reason: 'person_identifiers فاضي — exact_relink بيمسح كل الروابط قبل ما يعيد بناءها، فمتنفّذتش' };
  return { ok: true };
}

/**
 * Keeps an exact copy of one tab: every row by its position, every column (header text as is,
 * unnamed columns by letter, repeated headers as "(2)"), every cell as the sheet displays it.
 * Nothing is trimmed, parsed or dropped. It never writes to employees_master and never links by
 * name or code. Failure here never blocks the normal import; it is returned as a warning.
 */
export async function storeExactTab(
  accountKey: string,
  workbookKey: string,
  tabName: string,
  worksheet: XLSX.WorkSheet,
  headerCells: unknown[],
  // The caller decides which client runs the writes: the real one, or the
  // dry-run client that counts them and writes nothing.
  db: typeof supabaseService = supabaseService
): Promise<ExactStoreResult> {
  const empty = { stored: false, rows_read: 0, rows_stored: 0, columns_stored: 0 };
  try {
    const ref = worksheet['!ref'];
    if (!ref) return { ...empty, warning: 'النسخة الحرفية: الورقة فارغة' };
    const range = XLSX.utils.decode_range(ref);
    // Always start at A1 so list position equals sheet row number.
    // Long numbers (14-digit IDs) show as 2.9E+13 in the file's cached text; keep every digit.
    for (const addr of Object.keys(worksheet)) {
      if (addr[0] === '!') continue;
      const cell = worksheet[addr] as XLSX.CellObject;
      if (cell && cell.t === 'n' && typeof cell.v === 'number' && Number.isInteger(cell.v) && Math.abs(cell.v) >= 1e11 && /e\+/i.test(String(cell.w ?? ''))) {
        cell.w = cell.v.toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: 0 });
      }
    }
    const grid = XLSX.utils.sheet_to_json<unknown[]>(worksheet, {
      header: 1,
      raw: false, // text exactly as the file shows it
      defval: '',
      blankrows: true,
      range: { s: { r: 0, c: 0 }, e: { r: range.e.r, c: range.e.c } },
    });
    const rows: string[][] = grid.map((r) => (r as unknown[]).map((c) => (c === null || c === undefined ? '' : String(c))));
    while (rows.length > 0 && rows[rows.length - 1].every((c) => c === '')) rows.pop();
    if (rows.length === 0) return { ...empty, warning: 'النسخة الحرفية: لا توجد صفوف' };
    const want = headerCells.map((c) => String(c ?? '').trim()).join('\u0001');
    let headerRow = rows.findIndex((r) => r.map((c) => c.trim()).join('\u0001').startsWith(want) && want.replace(/\u0001/g, '') !== '');
    if (headerRow < 0) headerRow = 0;
    const looseRpc = db.rpc.bind(db) as unknown as (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
    const { data, error } = await looseRpc('exact_store_tab', {
      p_account_code: accountKey,
      p_workbook: workbookKey,
      p_drive_id: `app:${accountKey}:${workbookKey}`,
      p_tab: tabName,
      p_header_row: headerRow + 1,
      p_group_row: null,
      p_rows: rows,
    });
    if (error) return { ...empty, warning: `النسخة الحرفية ما اتحفظتش: ${error.message}` };
    const r = (Array.isArray(data) ? data[0] : data) as unknown as { rows_read: number; rows_stored: number; columns_stored: number } | null;
    // Link by national ID (rebuilds the link layer only), then read the per-tab report back.
    // Guarded: the function truncates the whole link layer before rebuilding it.
    const ready = await relinkSourceReady(db);
    const link = ready.ok
      ? await looseRpc('exact_relink', {})
      : { data: null, error: { message: ready.reason as string } };
    const rep = await looseRpc('exact_tab_report', { p_drive_id: `app:${accountKey}:${workbookKey}`, p_tab: tabName });
    const report = rep.error ? undefined : ((rep.data as Record<string, unknown>) ?? undefined);
    return {
      stored: true,
      rows_read: r?.rows_read ?? 0,
      rows_stored: r?.rows_stored ?? 0,
      columns_stored: r?.columns_stored ?? 0,
      report,
      warning: link.error ? `لم يتم الربط بالرقم القومي: ${link.error.message}` : undefined,
    };
  } catch (e) {
    return { ...empty, warning: `النسخة الحرفية ما اتحفظتش: ${e instanceof Error ? e.message : 'خطأ غير معروف'}` };
  }
}
