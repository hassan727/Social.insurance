import 'server-only';
import * as XLSX from 'xlsx';
import { supabaseService } from './supabaseServer';
import { fetchAllRows } from './pagedSelect';
import { cleanNationalId } from './smartImportService';
import { resolveUnknownCompany, type Resolution, type ResolutionStatus } from './accountResolution';
import { exposeLossyNumbers } from '@/lib/identity/lossyCells';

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

export type RowCategory = 'new' | 'matched' | 'held_other_account' | 'held_company_cell' | 'no_valid_nid' | 'duplicate';

export interface AnalysisRow {
  category: RowCategory;
  sheet: string;
  row_number: number;          // real Excel row number
  code: string;
  name: string;
  nid_raw: string;             // exactly as in the file
  nid: string;                 // cleaned 14-digit NID, or '' when invalid
  reason: string;
  employee_id: string | null;  // master row, when a match exists
  existing_account: string | null;  // master company_account text (other-account rows)
  import_account: string | null;    // canonical account text this row would import under
  resolution?: (Resolution & { suggested_account_text: string | null; candidate_texts: Record<string, string>; master_company_text: string | null }) | null;  // only for held_company_cell rows
}

interface Master { id: string; national_id: string | null; account_id: number | null; company_account: string | null }

interface Ctx {
  byNid: Map<string, Master[]>;
  accts: { id: number; account_code: string; aliases: string[] | null }[];
  resolveAcc: (t: unknown) => number | null;
  accText: (id: number | null) => string | null;
  accountId: number;
  label: (id: number | null) => string;
}

async function loadCtx(accountId: number): Promise<Ctx> {
  const master = await fetchAllRows<Master>((from, to) =>
    supabaseService.from('employees_master').select('id, national_id, account_id, company_account').order('id').range(from, to) as unknown as PromiseLike<{ data: Master[] | null; error: { message: string } | null }>
  );
  const byNid = new Map<string, Master[]>();
  for (const m of master) {
    const n = String(m.national_id || '').trim();
    if (n.length !== 14) continue;
    if (!byNid.has(n)) byNid.set(n, []);
    byNid.get(n)!.push(m);
  }
  const { data } = await supabaseService.from('company_accounts').select('id, account_code, aliases').eq('is_active', true);
  const accts = (data || []) as Ctx['accts'];
  const resolveAcc = (txt: unknown): number | null => {
    const t = String(txt || '').trim().toLowerCase();
    if (!t) return null;
    const m = accts.find((a) => a.account_code.toLowerCase() === t || (Array.isArray(a.aliases) && a.aliases.some((al) => al.trim().toLowerCase() === t)));
    return m ? m.id : null;
  };
  // Canonical stored form, same convention as the import route: the dotted alias (E.G / M.G), else the code.
  const accText = (id: number | null) => {
    if (id === null) return null;
    const a = accts.find((x) => x.id === id);
    if (!a) return null;
    const dotted = Array.isArray(a.aliases) ? a.aliases.find((al) => /^[A-Za-z]\.[A-Za-z]/.test(String(al).trim())) : null;
    return String(dotted || a.account_code).trim();
  };
  const label = (id: number | null) => (id === null ? 'غير معروف' : (accts.find((a) => a.id === id)?.account_code || String(id)));
  return { byNid, accts, resolveAcc, accText, accountId, label };
}

const keywords = ['كود', 'code', 'اسم', 'name', 'قومي', 'national', 'وظيفه', 'job', 'تاريخ', 'date', 'تامين', 'مرتب', 'salary', 'اداره', 'منطقه', 'حاله'];

function nidProblem(rawCell: unknown): string {
  const raw = String(rawCell ?? '').trim();
  if (!raw) return 'الرقم القومي فارغ';
  const c = cleanNationalId(rawCell);
  if (!c) return /[^\d\s\-.eE+٠-٩]/.test(raw) ? 'الرقم القومي يحتوي على حروف أو رموز' : 'الرقم القومي أقل من 7 أرقام';
  return `الرقم القومي ${c.length} رقم والمطلوب 14`;
}

/** Walks every row of every sheet once and reports each row's category. Read-only. */
function* walk(workbook: XLSX.WorkBook, ctx: Ctx, onlySheet?: string): Generator<{ sheet: string; hasNid: boolean; notes: string[]; dataRows: number; row?: AnalysisRow }> {
  for (const name of workbook.SheetNames) {
    if (onlySheet && name !== onlySheet) continue;
    const ws = workbook.Sheets[name];
    if (!ws) { yield { sheet: name, hasNid: false, notes: [], dataRows: 0 }; continue; }
    const startRow = XLSX.utils.decode_range(ws['!ref'] || 'A1').s.r;
    exposeLossyNumbers(ws as unknown as Record<string, unknown>);
    const raw = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '', blankrows: true });
    let hIdx = 0, best = 0;
    for (let r = 0; r < Math.min(15, raw.length); r++) {
      const cells = ((raw[r] as unknown[]) || []).map((c) => norm(String(c || ''))).filter(Boolean);
      const score = cells.filter((c) => keywords.some((k) => c.includes(norm(k)))).length * 3 + cells.length;
      if (score > best && cells.length >= 2) { best = score; hIdx = r; }
    }
    const headers = ((raw[hIdx] as unknown[]) || []).map((h) => norm(String(h || '')));
    const nidCol = headers.findIndex((h) => h.includes('قومي') || h.includes('national') || h === 'بطاقه' || h.includes('رقم البطاقه'));
    const compCol = headers.findIndex((h) => h === 'الشركه');
    const codeCol = headers.findIndex((h) => h === 'كود' || h === 'الكود' || h === 'الكود' || h === 'رقم الموظف' || h === 'code');
    const nameCol = headers.findIndex((h) => h === 'الاسم' || h === 'اسم الموظف' || h === 'اسم' || h === 'name');
    const dataRowsList = raw.slice(hIdx + 1).map((r, i) => ({ r: r as unknown[], rowNo: startRow + hIdx + i + 2 })).filter((x) => x.r.some((v) => String(v ?? '').trim() !== ''));
    if (nidCol < 0) { yield { sheet: name, hasNid: false, notes: ['لا يوجد عمود رقم قومي في هذه الورقة'], dataRows: dataRowsList.length }; continue; }
    yield { sheet: name, hasNid: true, notes: [], dataRows: dataRowsList.length };
    const seen = new Map<string, number>();
    const cell = (r: unknown[], i: number) => (i >= 0 ? String(r[i] ?? '').trim() : '');
    for (const { r, rowNo } of dataRowsList) {
      const base = { sheet: name, row_number: rowNo, code: cell(r, codeCol), name: cell(r, nameCol), nid_raw: cell(r, nidCol), nid: '', employee_id: null as string | null, existing_account: null as string | null, import_account: null as string | null };
      const nid = cleanNationalId(r[nidCol]);
      if (nid && nid.length === 14) base.nid = nid;
      if (!nid || nid.length !== 14) { yield { sheet: name, hasNid: true, notes: [], dataRows: 0, row: { ...base, category: 'no_valid_nid', reason: nidProblem(r[nidCol]) } }; continue; }
      let acc: number | null = ctx.accountId;
      if (compCol >= 0) {
        const c = cell(r, compCol);
        acc = c ? ctx.resolveAcc(c) : null;
        if (acc === null) { yield { sheet: name, hasNid: true, notes: [], dataRows: 0, row: { ...base, category: 'held_company_cell', reason: c ? `شركة الصف غير معروفة: ${c}` : 'خانة الشركة فارغة في ورقة تحتوي على عمود مخصص للشركة.' } }; continue; }
      }
      const key = `${nid}|${acc}`;
      base.import_account = ctx.accText(acc);
      if (seen.has(key)) { yield { sheet: name, hasNid: true, notes: [], dataRows: 0, row: { ...base, category: 'duplicate', reason: `نفس الرقم القومي والشركة مكرر، أول ظهور في الصف ${seen.get(key)}` } }; continue; }
      seen.set(key, rowNo);
      const hits = ctx.byNid.get(nid);
      if (!hits) { yield { sheet: name, hasNid: true, notes: [], dataRows: 0, row: { ...base, category: 'new', reason: 'الرقم القومي غير موجود في النظام، سيُنشأ موظف جديد' } }; continue; }
      const same = hits.find((h) => h.account_id === acc);
      if (same) { yield { sheet: name, hasNid: true, notes: [], dataRows: 0, row: { ...base, category: 'matched', employee_id: same.id, reason: 'موجود بنفس الشركة، سيُحدَّث' } }; continue; }
      const h0 = hits[0];
      yield { sheet: name, hasNid: true, notes: [], dataRows: 0, row: { ...base, category: 'held_other_account', employee_id: h0.id, existing_account: h0.company_account, reason: `موجود في الشركة آخر (${h0.company_account || 'غير معروف'})، لن يُنقل تلقائيًا` } };
    }
  }
}

export async function analyzeWorkbook(workbook: XLSX.WorkBook, accountId: number): Promise<{ sheets: SheetAnalysis[]; totals: Omit<SheetAnalysis, 'sheet' | 'has_nid_column' | 'notes'> }> {
  const ctx = await loadCtx(accountId);
  const map = new Map<string, SheetAnalysis>();
  const field: Record<RowCategory, keyof SheetAnalysis> = { new: 'new_people', matched: 'matched', held_other_account: 'held_other_account', held_company_cell: 'held_company_cell', no_valid_nid: 'rows_without_valid_nid', duplicate: 'duplicate_rows_in_file' };
  for (const ev of walk(workbook, ctx)) {
    let sh = map.get(ev.sheet);
    if (!sh) { sh = { sheet: ev.sheet, data_rows: 0, has_nid_column: false, new_people: 0, matched: 0, held_other_account: 0, held_company_cell: 0, rows_without_valid_nid: 0, duplicate_rows_in_file: 0, notes: [] }; map.set(ev.sheet, sh); }
    if (ev.row) { (sh[field[ev.row.category]] as number)++; }
    else { sh.has_nid_column = ev.hasNid; sh.data_rows = ev.dataRows; sh.notes = ev.notes; }
  }
  const sheets = [...map.values()];
  const totals = sheets.reduce((t, s) => ({
    data_rows: t.data_rows + s.data_rows, new_people: t.new_people + s.new_people, matched: t.matched + s.matched,
    held_other_account: t.held_other_account + s.held_other_account, held_company_cell: t.held_company_cell + s.held_company_cell,
    rows_without_valid_nid: t.rows_without_valid_nid + s.rows_without_valid_nid, duplicate_rows_in_file: t.duplicate_rows_in_file + s.duplicate_rows_in_file,
  }), { data_rows: 0, new_people: 0, matched: 0, held_other_account: 0, held_company_cell: 0, rows_without_valid_nid: 0, duplicate_rows_in_file: 0 });
  return { sheets, totals };
}

/** One page of the rows behind a category (optionally one sheet). Read-only. */
export async function listAnalysisRows(workbook: XLSX.WorkBook, accountId: number, category: RowCategory, sheet: string | null, offset: number, limit: number, resolutionStatus: ResolutionStatus | null = null): Promise<{ rows: AnalysisRow[]; total: number; sheets: Record<string, number> }> {
  const ctx = await loadCtx(accountId);
  const rows: AnalysisRow[] = [];
  const all: AnalysisRow[] = [];
  const sheets: Record<string, number> = {};
  let total = 0;
  for (const ev of walk(workbook, ctx)) {
    const r = ev.row;
    if (!r || r.category !== category) continue;
    all.push(r);
  }
  if (category === 'held_company_cell') await attachResolutions(all, accountId);
  for (const r of all) {
    if (resolutionStatus && r.resolution?.status !== resolutionStatus) continue;
    sheets[r.sheet] = (sheets[r.sheet] || 0) + 1;
    if (sheet && r.sheet !== sheet) continue;
    if (total >= offset && rows.length < limit) rows.push(r);
    total++;
  }
  return { rows, total, sheets };
}

/** Attaches the deterministic account suggestion (with evidence) to held_company_cell rows. */
export async function attachResolutions(rows: AnalysisRow[], accountId: number): Promise<void> {
  const ctx = await loadCtx(accountId);
  const inputs = rows.filter((r) => r.category === 'held_company_cell').map((r) => ({ nid: cleanNationalId(r.nid_raw) || '', code: r.code, name: r.name })).filter((i) => i.nid.length === 14);
  const res = await resolveUnknownCompany(inputs, ctx.label);
  for (const r of rows) {
    if (r.category !== 'held_company_cell') continue;
    const nid = cleanNationalId(r.nid_raw) || '';
    const x = res.get(nid);
    r.resolution = x ? {
      ...x,
      suggested_account_text: ctx.label(x.suggested_account_id),
      // Canonical stored text per candidate account (what the transfer route and the sheet expect).
      candidate_texts: Object.fromEntries(x.candidate_accounts.map((a) => [String(a), ctx.accText(a) || ctx.label(a)])),
      master_company_text: x.master_employee_id ? (ctx.byNid.get(nid)?.find((m) => m.id === x.master_employee_id)?.company_account ?? null) : null,
    } : null;
  }
}

/** Counts of the deterministic suggestion over ALL unknown-company rows of the workbook. */
export async function summarizeResolutions(workbook: XLSX.WorkBook, accountId: number): Promise<Record<ResolutionStatus, number>> {
  const ctx = await loadCtx(accountId);
  const inputs: { nid: string; code: string; name: string }[] = [];
  for (const ev of walk(workbook, ctx)) {
    if (ev.row && ev.row.category === 'held_company_cell') { const n = cleanNationalId(ev.row.nid_raw); if (n && n.length === 14) inputs.push({ nid: n, code: ev.row.code, name: ev.row.name }); }
  }
  const res = await resolveUnknownCompany(inputs, ctx.label);
  const c: Record<ResolutionStatus, number> = { certain: 0, probable: 0, review: 0, conflict: 0, none: 0 };
  // Count per distinct person (NID), not per row.
  for (const v of res.values()) c[v.status]++;
  return c;
}

export interface VerifiedDecision { national_id: string; account_id: number; manual: boolean; name: string; code: string; status: ResolutionStatus; evidence: string[] }

/**
 * Server-side check of the approvals sent with an import or saved as review decisions.
 * - Normal approval: kept only if the program's own rule still suggests exactly that account.
 * - Manual choice: allowed only for a CONFLICT row, and only among the accounts the evidence
 *   itself mentions. The user cannot point a person at an account with no evidence at all.
 */
export async function validateOverrides(workbook: XLSX.WorkBook, accountId: number, wanted: { national_id: string; account_id: number; manual?: boolean }[]): Promise<{ ok: Map<string, number>; rejected: { national_id: string; reason: string }[]; verified: VerifiedDecision[] }> {
  const ctx = await loadCtx(accountId);
  const want = new Map(wanted.map((w) => [w.national_id, w]));
  const inputs = new Map<string, { nid: string; code: string; name: string }>();
  for (const ev of walk(workbook, ctx)) {
    const r = ev.row;
    if (!r || r.category !== 'held_company_cell') continue;
    const n = cleanNationalId(r.nid_raw);
    if (n && want.has(n) && !inputs.has(n)) inputs.set(n, { nid: n, code: r.code, name: r.name });
  }
  const res = await resolveUnknownCompany([...inputs.values()], ctx.label);
  const ok = new Map<string, number>();
  const verified: VerifiedDecision[] = [];
  const rejected: { national_id: string; reason: string }[] = [];
  for (const [nid, w] of want) {
    const x = res.get(nid); const inp = inputs.get(nid);
    if (!x || !inp) { rejected.push({ national_id: nid, reason: 'الرقم القومي ليس في صفوف الشركة غير المعروفة في هذا الملف' }); continue; }
    const normalOk = x.approvable && x.suggested_account_id === w.account_id;
    const manualOk = !!w.manual && x.status === 'conflict' && x.candidate_accounts.includes(w.account_id);
    if (!normalOk && !manualOk) { rejected.push({ national_id: nid, reason: 'الدليل لا يدعم هذا الشركة' }); continue; }
    ok.set(nid, w.account_id);
    verified.push({ national_id: nid, account_id: w.account_id, manual: manualOk && !normalOk, name: inp.name, code: inp.code, status: x.status, evidence: x.evidence });
  }
  return { ok, rejected, verified };
}
