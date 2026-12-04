import 'server-only';
import { supabaseService } from './supabaseServer';
import { decide, buildSources, accountFromText, type DatedRec, type UndatedRec, type InputRow, type Resolution, type ResolutionStatus } from './accountResolutionRules';

export type { InputRow, Resolution, ResolutionStatus };

/** Reads every dated and undated record for the given national IDs (both accounts) and applies the fixed rule. */
export async function resolveUnknownCompany(inputs: InputRow[], accountLabel: (id: number | null) => string): Promise<Map<string, Resolution>> {
  const nids = [...new Set(inputs.map((i) => i.nid).filter((n) => /^\d{14}$/.test(n)))];
  const dated = new Map<string, DatedRec[]>();
  const undated = new Map<string, UndatedRec[]>();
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
    await paged('incoming_insurance_records', 'id, import_id, national_id, employee_code, employee_name, company_account, insurance_status, termination_reason', chunk, (r) =>
      push(undated, String(r.national_id), { import_id: r.import_id as number | null, account_id: accountFromText(r.company_account as string | null), code: r.employee_code as string | null, name: r.employee_name as string | null, source: 'incoming', insured: String(r.insurance_status ?? '').trim() === 'مؤمن عليه', note: [r.insurance_status, r.termination_reason].filter(Boolean).join('، ') || null }));
    await paged('employees_master', 'id, last_import_id, account_id, national_id, employee_code, employee_name', chunk, (r) =>
      push(undated, String(r.national_id), { import_id: r.last_import_id as number | null, employee_id: String(r.id), account_id: r.account_id as number | null, code: r.employee_code as string | null, name: r.employee_name as string | null, source: 'master' }));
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
  const out = new Map<string, Resolution>();
  for (const inp of inputs) {
    const d = dated.get(inp.nid) || []; const u = undated.get(inp.nid) || [];
    const r = decide(inp, d, u, accountLabel);
    r.sources = buildSources(d, u, logs).map((l) => ({ ...l, account_text: accountLabel(l.account_id) }));
    out.set(inp.nid, r);
  }
  return out;
}
