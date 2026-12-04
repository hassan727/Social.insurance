import 'server-only';
import { supabaseService } from './supabaseServer';

/**
 * Fixed, deterministic rule (no AI) that SUGGESTS an account for a row whose
 * company cell is blank or unknown. It never decides alone: the user approves.
 *
 *  1. The national ID is the key (codes repeat across accounts).
 *  2. NID found in payroll of ONE account            -> 'certain'
 *  3. NID found in payroll of TWO accounts           -> 'conflict' (not approvable)
 *  4. NID not in payroll, found in the master under ONE account -> 'probable'
 *  5. Master has several accounts for it             -> 'conflict'
 *  6. No evidence at all                             -> 'none' (not approvable)
 *  7. If the file's name or code differs from the payroll/master record, the
 *     row drops to 'review' (still approvable one by one, never in bulk).
 */
export type ResolutionStatus = 'certain' | 'probable' | 'review' | 'conflict' | 'none';

export interface Resolution {
  status: ResolutionStatus;
  suggested_account_id: number | null;
  evidence: string[];       // plain-Arabic lines shown to the user
  approvable: boolean;
}

const norm = (t: unknown) => String(t ?? '').trim().replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/\s+/g, ' ').toLowerCase();

interface PayRow { account_id: number | null; national_id: string; employee_code: string | null; employee_name: string | null; period_year: number; period_month: number }
interface MasRow { account_id: number | null; national_id: string | null; employee_code: string | null; employee_name: string | null; company_account: string | null }

export interface InputRow { nid: string; code: string; name: string }

export async function resolveUnknownCompany(inputs: InputRow[], accountLabel: (id: number | null) => string): Promise<Map<string, Resolution>> {
  const nids = [...new Set(inputs.map((i) => i.nid).filter((n) => /^\d{14}$/.test(n)))];
  const pay = new Map<string, PayRow[]>();
  const mas = new Map<string, MasRow[]>();
  for (let i = 0; i < nids.length; i += 150) {
    const chunk = nids.slice(i, i + 150);
    for (let from = 0; ; from += 1000) {
      const { data, error } = await supabaseService.from('monthly_payroll_records')
        .select('account_id, national_id, employee_code, employee_name, period_year, period_month').in('national_id', chunk).order('id').range(from, from + 999);
      if (error) throw new Error(`تعذرت قراءة المرتبات: ${error.message}`);
      for (const r of (data || []) as unknown as PayRow[]) { if (!pay.has(r.national_id)) pay.set(r.national_id, []); pay.get(r.national_id)!.push(r); }
      if (!data || data.length < 1000) break;
    }
    const { data: m, error: me } = await supabaseService.from('employees_master')
      .select('account_id, national_id, employee_code, employee_name, company_account').in('national_id', chunk);
    if (me) throw new Error(`تعذرت قراءة الدليل: ${me.message}`);
    for (const r of (m || []) as unknown as MasRow[]) { const k = String(r.national_id); if (!mas.has(k)) mas.set(k, []); mas.get(k)!.push(r); }
  }

  const out = new Map<string, Resolution>();
  for (const inp of inputs) {
    const p = pay.get(inp.nid) || [];
    const m = mas.get(inp.nid) || [];
    const payAccts = [...new Set(p.map((r) => r.account_id).filter((a): a is number => a !== null))];
    const masAccts = [...new Set(m.map((r) => r.account_id).filter((a): a is number => a !== null))];
    const ev: string[] = [];
    let status: ResolutionStatus; let acc: number | null = null; let rec: { code: string | null; name: string | null } | null = null;

    if (payAccts.length === 1) {
      acc = payAccts[0]; status = 'certain';
      const rows = p.filter((r) => r.account_id === acc);
      const months = new Set(rows.map((r) => `${r.period_year}-${r.period_month}`)).size;
      ev.push(`موجود في مرتبات ${accountLabel(acc)} في ${months} شهر`);
      rec = { code: rows[0].employee_code, name: rows[0].employee_name };
    } else if (payAccts.length > 1) {
      status = 'conflict';
      ev.push(`موجود في مرتبات أكثر من حساب: ${payAccts.map(accountLabel).join(' و')}`);
    } else if (masAccts.length === 1) {
      acc = masAccts[0]; status = 'probable';
      ev.push(`غير موجود في المرتبات. مسجل في دليل الموظفين بحساب ${accountLabel(acc)}`);
      const r0 = m.find((r) => r.account_id === acc)!; rec = { code: r0.employee_code, name: r0.employee_name };
    } else if (masAccts.length > 1) {
      status = 'conflict';
      ev.push(`في دليل الموظفين بأكثر من حساب: ${masAccts.map(accountLabel).join(' و')}`);
    } else {
      status = 'none';
      ev.push('لا يوجد دليل: ليس في المرتبات ولا في دليل الموظفين');
    }

    if (rec && (status === 'certain' || status === 'probable')) {
      const nameOk = !rec.name || norm(rec.name) === norm(inp.name);
      const codeOk = !inp.code || !rec.code || String(rec.code).trim() === inp.code;
      if (nameOk && codeOk) ev.push(inp.code ? 'الرقم القومي والكود والاسم متطابقة' : 'الرقم القومي والاسم متطابقان (لا يوجد كود في الصف)');
      else {
        if (!nameOk) ev.push(`الاسم مختلف: في الملف "${inp.name}" وفي النظام "${rec.name}"`);
        if (!codeOk) ev.push(`الكود مختلف: في الملف ${inp.code} وفي النظام ${rec.code}`);
        status = 'review';
      }
    }
    out.set(inp.nid, { status, suggested_account_id: acc, evidence: ev, approvable: acc !== null && status !== 'conflict' && status !== 'none' });
  }
  return out;
}
