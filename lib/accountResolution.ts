import 'server-only';
import { supabaseService } from './supabaseServer';
import { loadActivityContext, computeActivity, type Activity } from './activityStatus';
import { sheetDateTextOf } from './sheetCellText';
import { decide, buildSources, accountFromText, type DatedRec, type UndatedRec, type InputRow, type Resolution, type ResolutionStatus, type SourceLine } from './accountResolutionRules';

export type { InputRow, Resolution, ResolutionStatus };

/** Reads every dated and undated record for the given national IDs (both accounts) and applies the fixed rule. */
export async function resolveUnknownCompany(inputs: InputRow[], accountLabel: (id: number | null) => string): Promise<Map<string, Resolution>> {
  const nids = [...new Set(inputs.map((i) => i.nid).filter((n) => /^\d{14}$/.test(n)))];
  const dated = new Map<string, DatedRec[]>();
  const undated = new Map<string, UndatedRec[]>();
  const masterRows = new Map<string, { company_account: string | null; employee_code: string | null; employee_name: string | null }[]>();
  const push = <T,>(m: Map<string, T[]>, k: string, v: T) => { if (!m.has(k)) m.set(k, []); m.get(k)!.push(v); };
  const paged = async (table: 'monthly_payroll_records' | 'monthly_insurance_records' | 'incoming_insurance_records' | 'employees_master', cols: string, chunk: string[], each: (r: Record<string, unknown>) => void) => {
    for (let from = 0; ; from += 1000) {
      const { data, error } = await supabaseService.from(table).select(cols).in('national_id', chunk).order('id').range(from, from + 999);
      if (error) throw new Error(`تعذرت قراءة ${table}: ${error.message}`);
      for (const r of (data || []) as unknown as Record<string, unknown>[]) each(r);
      if (!data || data.length < 1000) break;
    }
  };
  for (let i = 0; i < nids.length; i += 100) {
    const chunk = nids.slice(i, i + 100);
    await paged('monthly_payroll_records', 'id, import_id, account_id, national_id, employee_code, employee_name, period_year, period_month', chunk, (r) =>
      push(dated, String(r.national_id), { import_id: r.import_id as number | null, account_id: r.account_id as number | null, year: Number(r.period_year), month: Number(r.period_month), code: r.employee_code as string | null, name: r.employee_name as string | null, source: 'payroll' }));
    await paged('monthly_insurance_records', 'id, import_id, account_id, national_id, employee_code, employee_name, period_year, period_month', chunk, (r) =>
      push(dated, String(r.national_id), { import_id: r.import_id as number | null, account_id: r.account_id as number | null, year: Number(r.period_year), month: Number(r.period_month), code: r.employee_code as string | null, name: r.employee_name as string | null, source: 'insurance' }));
    await paged('incoming_insurance_records', 'id, import_id, national_id, employee_code, employee_name, company_account, insurance_status, termination_reason, status', chunk, (r) =>
      { push(undated, String(r.national_id), { import_id: r.import_id as number | null, account_id: accountFromText(r.company_account as string | null), code: r.employee_code as string | null, name: r.employee_name as string | null, source: 'incoming', note: [r.insurance_status, r.termination_reason].filter(Boolean).join('، ') || null }); });
    await paged('employees_master', 'id, last_import_id, account_id, national_id, employee_code, employee_name, current_status, company_account', chunk, (r) =>
      { push(masterRows, String(r.national_id), { company_account: r.company_account as string | null, employee_code: r.employee_code as string | null, employee_name: r.employee_name as string | null }); push(undated, String(r.national_id), { import_id: r.last_import_id as number | null, employee_id: String(r.id), account_id: r.account_id as number | null, code: r.employee_code as string | null, name: r.employee_name as string | null, source: 'master' }); });
  }
  // Look up the import log of every record that matters (file name, sheet name, date).
  const ids = new Set<string>();
  for (const l of [...dated.values(), ...undated.values()]) for (const r of l) if (r.import_id !== null && r.import_id !== undefined) ids.add(String(r.import_id));
  const logs = new Map<string, { file_name: string | null; sheet_name: string | null; created_at: string | null }>();
  const idList = [...ids];
  for (let i = 0; i < idList.length; i += 200) {
    const { data, error } = await supabaseService.from('import_logs').select('id, file_name, sheet_name, created_at').in('id', idList.slice(i, i + 200) as unknown as string[]);
    if (error) throw new Error(`تعذرت قراءة سجل الاستيراد: ${error.message}`);
    for (const l of (data || []) as unknown as { id: number | string; file_name: string | null; sheet_name: string | null; created_at: string | null }[]) logs.set(String(l.id), l);
  }
  // Read-only extra evidence, shown to the reviewer but NOT used by the decision rule:
  // 1) saved sheet rows (sheet_data) with their real row number, 2) resignation records.
  const sheetNames = new Map<string, { name: string; account_id: number | null }>();
  const { data: dsRows, error: dsErr } = await supabaseService.from('dynamic_sheets').select('id, sheet_name, account_id');
  if (dsErr) throw new Error(`تعذرت قراءة الورقةات: ${dsErr.message}`);
  for (const d of (dsRows || []) as unknown as { id: string; sheet_name: string; account_id: number | null }[]) sheetNames.set(String(d.id), { name: d.sheet_name, account_id: d.account_id });
  const extra = new Map<string, SourceLine[]>();
  const flags = new Map<string, { kind: 'resigned' | 'not_active' | 'not_insured'; text: string }[]>();
  const sheetAgg = new Map<string, { nid: string; sheet: string; account_id: number | null; rows: number[]; noRow: number; imported: string | null }>();
  for (let i = 0; i < nids.length; i += 100) {
    const chunk = nids.slice(i, i + 100);
    for (let from = 0; ; from += 1000) {
      const { data, error } = await supabaseService.from('sheet_data').select('id, sheet_id, row_national_id, row_number, created_at').in('row_national_id', chunk).order('id').range(from, from + 999);
      if (error) throw new Error(`تعذرت قراءة صفوف الورقةات: ${error.message}`);
      for (const r of (data || []) as unknown as { sheet_id: string; row_national_id: string; row_number: number | null; created_at: string | null }[]) {
        const sn = sheetNames.get(String(r.sheet_id));
        const k = `${r.row_national_id}|${r.sheet_id}`;
        if (!sheetAgg.has(k)) sheetAgg.set(k, { nid: r.row_national_id, sheet: sn?.name ?? 'غير معروفة', account_id: sn?.account_id ?? null, rows: [], noRow: 0, imported: r.created_at ? String(r.created_at).slice(0, 10) : null });
        const a = sheetAgg.get(k)!;
        if (r.row_number === null || r.row_number === undefined) a.noRow++; else a.rows.push(Number(r.row_number));
      }
      if (!data || data.length < 1000) break;
    }
    for (let from = 0; ; from += 1000) {
      const { data, error } = await supabaseService.from('resignation_records').select('id, national_id, resignation_date, last_working_day, resignation_type, import_id, raw_data').in('national_id', chunk).order('id').range(from, from + 999);
      if (error) throw new Error(`تعذرت قراءة سجلات الاستقالة: ${error.message}`);
      for (const r of (data || []) as unknown as { national_id: string; resignation_date: string | null; last_working_day: string | null; resignation_type: string | null; raw_data?: Record<string, unknown> | null }[]) {
        // The sheet's own text first, the stored day only as a fallback (Hassan,
        // 2026-12-16: no date from a sheet is reformatted on the way out).
        const resShown = sheetDateTextOf(r, ['تاريخ الاستقاله', 'تاريخ الاستقالة'])
          ?? (r.resignation_date ? String(r.resignation_date).slice(0, 10) : null);
        const lastShown = sheetDateTextOf(r, ['اخر يوم عمل', 'آخر يوم عمل'])
          ?? (r.last_working_day ? String(r.last_working_day).slice(0, 10) : null);
        const parts = [resShown ? `تاريخ الاستقالة ${resShown}` : null, lastShown ? `آخر يوم عمل ${lastShown}` : null, r.resignation_type].filter(Boolean);
        const l = extra.get(r.national_id) ?? []; extra.set(r.national_id, l);
        const fl = flags.get(r.national_id) ?? []; flags.set(r.national_id, fl);
        fl.push({ kind: 'resigned', text: ['استقالة', resShown, lastShown ? `آخر يوم عمل ${lastShown}` : null].filter(Boolean).join(' ') });
        l.push({ source: 'سجل استقالة (للعرض فقط)', account_id: null, file_name: null, sheet_name: null, months: null, imported_at: null, detail: parts.join('، ') || 'بدون تفاصيل', row_text: null });
      }
      if (!data || data.length < 1000) break;
    }
  }
  for (const a of sheetAgg.values()) {
    const rows = [...new Set(a.rows)].sort((x, y) => x - y);
    const shown = rows.slice(0, 6).join('، ') + (rows.length > 6 ? ` وغيرها (${rows.length} صفًا)` : '');
    const l = extra.get(a.nid) ?? []; extra.set(a.nid, l);
    l.push({ source: 'ورقة محفوظ (للعرض فقط)', account_id: a.account_id, file_name: null, sheet_name: a.sheet, months: null, imported_at: a.imported, detail: null, row_text: rows.length ? shown : (a.noRow ? 'غير مسجل لهذا الصف' : null) });
  }
  const actx = await loadActivityContext();
  const out = new Map<string, Resolution>();
  for (const inp of inputs) {
    const d = dated.get(inp.nid) || []; const u = undated.get(inp.nid) || [];
    const r = decide(inp, d, u, accountLabel);
    const fl = [...(flags.get(inp.nid) ?? [])];
    const byAcc = new Map<number | null, UndatedRec[]>();
    for (const x of u) if (x.source === 'incoming') { const l = byAcc.get(x.account_id) ?? []; byAcc.set(x.account_id, l); l.push(x); }
    // The insurance state comes from the official sources through the axes, never from
    // comparing a status word (Hassan, 2026-12-15), so this flag is not raised here.
    // New rule (fixed code): Not active comes from the last two months of payroll/insurance, not from the stored value.
    const acts: Activity[] = (masterRows.get(inp.nid) ?? []).map((m) => computeActivity({ company_account: m.company_account, employee_code: m.employee_code, national_id: inp.nid, employee_name: m.employee_name }, actx));
    const na = acts.find((a) => a.state === 'not_active');
    if (na && !acts.some((a) => a.state === 'active')) fl.push({ kind: 'not_active', text: `Not active: ${na.reason}` });
    r.flags = fl.filter((f, i) => fl.findIndex((g) => g.kind === f.kind && g.text === f.text) === i);
    r.sources = [...buildSources(d, u, logs), ...(extra.get(inp.nid) ?? [])].map((l) => ({ ...l, account_text: accountLabel(l.account_id) }));
    out.set(inp.nid, r);
  }
  return out;
}
