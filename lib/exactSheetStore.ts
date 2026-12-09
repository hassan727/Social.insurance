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
    if (!ref) return { ...empty, warning: 'النسخة الحرفية: الورقة فاضية' };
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
    if (rows.length === 0) return { ...empty, warning: 'النسخة الحرفية: مفيش صفوف' };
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
    const link = await looseRpc('exact_relink', {});
    const rep = await looseRpc('exact_tab_report', { p_drive_id: `app:${accountKey}:${workbookKey}`, p_tab: tabName });
    const report = rep.error ? undefined : ((rep.data as Record<string, unknown>) ?? undefined);
    return {
      stored: true,
      rows_read: r?.rows_read ?? 0,
      rows_stored: r?.rows_stored ?? 0,
      columns_stored: r?.columns_stored ?? 0,
      report,
      warning: link.error ? `الربط بالرقم القومي ما اتعملش: ${link.error.message}` : undefined,
    };
  } catch (e) {
    return { ...empty, warning: `النسخة الحرفية ما اتحفظتش: ${e instanceof Error ? e.message : 'خطأ غير معروف'}` };
  }
}
