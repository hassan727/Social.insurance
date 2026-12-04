import 'server-only';
import * as XLSX from 'xlsx';
import { supabaseService } from './supabaseServer';
import { fetchAllRows } from './pagedSelect';
import { cleanNationalId } from './smartImportService';

/**
 * READ-ONLY identity preview for the smart import. It writes nothing.
 * It applies the same identity rules the real import uses: matching by a valid
 * 14-digit national ID only, the row's company cell wins over the selected
 * account, an unknown or blank company cell on a mixed sheet is held, and a
 * person who exists only under ANOTHER account is held for review (never moved).
 * It does not replicate every column mapping, so the real import can still
 * report extra warnings (for example unmapped columns).
 */
export interface SheetAnalysis {
  sheet: string;
  data_rows: number;
  has_nid_column: boolean;
  new_people: number;          // distinct valid NIDs not in the master
  matched: number;             // distinct valid NIDs already in the master under the row's account
  held_other_account: number;  // distinct NIDs that exist only under another account
  held_company_cell: number;   // rows with an unknown/blank company cell on a mixed sheet
  rows_without_valid_nid: number; // rows with content but no valid 14-digit NID
  duplicate_rows_in_file: number; // repeated NID rows inside this sheet (same account)
  notes: string[];
}

const norm = (t: string) => t.trim().replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/\s+/g, ' ').toLowerCase();

export async function analyzeWorkbook(workbook: XLSX.WorkBook, accountId: number): Promise<{ sheets: SheetAnalysis[]; totals: Omit<SheetAnalysis, 'sheet' | 'has_nid_column' | 'notes'> }> {
  const master = await fetchAllRows<{ national_id: string | null; account_id: number | null }>((from, to) =>
    supabaseService.from('employees_master').select('national_id, account_id').order('id').range(from, to) as unknown as PromiseLike<{ data: { national_id: string | null; account_id: number | null }[] | null; error: { message: string } | null }>
  );
  const byNid = new Map<string, Set<number | null>>();
  for (const m of master) {
    const n = String(m.national_id || '').trim();
    if (n.length !== 14) continue;
    if (!byNid.has(n)) byNid.set(n, new Set());
    byNid.get(n)!.add(m.account_id);
  }
  const { data: accts } = await supabaseService.from('company_accounts').select('id, account_code, aliases').eq('is_active', true);
  const resolveAcc = (txt: unknown): number | null => {
    const t = String(txt || '').trim().toLowerCase();
    if (!t) return null;
    const m = (accts || []).find((a) => a.account_code.toLowerCase() === t || (Array.isArray(a.aliases) && a.aliases.some((al: string) => al.trim().toLowerCase() === t)));
    return m ? (m.id as number) : null;
  };

  const keywords = ['كود', 'code', 'اسم', 'name', 'قومي', 'national', 'وظيفه', 'job', 'تاريخ', 'date', 'تامين', 'مرتب', 'salary', 'اداره', 'منطقه', 'حاله'];
  const sheets: SheetAnalysis[] = [];
  for (const name of workbook.SheetNames) {
    const ws = workbook.Sheets[name];
    const out: SheetAnalysis = { sheet: name, data_rows: 0, has_nid_column: false, new_people: 0, matched: 0, held_other_account: 0, held_company_cell: 0, rows_without_valid_nid: 0, duplicate_rows_in_file: 0, notes: [] };
    if (!ws) { sheets.push(out); continue; }
    const raw = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '', blankrows: false });
    let hIdx = 0, best = 0;
    for (let r = 0; r < Math.min(15, raw.length); r++) {
      const cells = ((raw[r] as unknown[]) || []).map((c) => norm(String(c || ''))).filter(Boolean);
      const score = cells.filter((c) => keywords.some((k) => c.includes(norm(k)))).length * 3 + cells.length;
      if (score > best && cells.length >= 2) { best = score; hIdx = r; }
    }
    const headers = ((raw[hIdx] as unknown[]) || []).map((h) => norm(String(h || '')));
    const nidCol = headers.findIndex((h) => h.includes('قومي') || h.includes('national') || h === 'بطاقه' || h.includes('رقم البطاقه'));
    const compCol = headers.findIndex((h) => h === 'الشركه');
    const rows = raw.slice(hIdx + 1) as unknown[][];
    out.data_rows = rows.filter((r) => r.some((v) => String(v ?? '').trim() !== '')).length;
    if (nidCol < 0) { out.notes.push('لا يوجد عمود رقم قومي في هذه الورقة'); sheets.push(out); continue; }
    out.has_nid_column = true;
    const seen = new Set<string>();
    for (const row of rows) {
      if (!row.some((v) => String(v ?? '').trim() !== '')) continue;
      const nid = cleanNationalId(row[nidCol]);
      if (!nid || nid.length !== 14) { out.rows_without_valid_nid++; continue; }
      let acc: number | null = accountId;
      if (compCol >= 0) {
        const cell = String(row[compCol] ?? '').trim();
        acc = cell ? resolveAcc(cell) : null;
        if (acc === null) { out.held_company_cell++; continue; }
      }
      const key = `${nid}|${acc}`;
      if (seen.has(key)) { out.duplicate_rows_in_file++; continue; }
      seen.add(key);
      const accSet = byNid.get(nid);
      if (!accSet) out.new_people++;
      else if (accSet.has(acc)) out.matched++;
      else out.held_other_account++;
    }
    sheets.push(out);
  }
  const totals = sheets.reduce((t, s) => ({
    data_rows: t.data_rows + s.data_rows, new_people: t.new_people + s.new_people, matched: t.matched + s.matched,
    held_other_account: t.held_other_account + s.held_other_account, held_company_cell: t.held_company_cell + s.held_company_cell,
    rows_without_valid_nid: t.rows_without_valid_nid + s.rows_without_valid_nid, duplicate_rows_in_file: t.duplicate_rows_in_file + s.duplicate_rows_in_file,
  }), { data_rows: 0, new_people: 0, matched: 0, held_other_account: 0, held_company_cell: 0, rows_without_valid_nid: 0, duplicate_rows_in_file: 0 });
  return { sheets, totals };
}
