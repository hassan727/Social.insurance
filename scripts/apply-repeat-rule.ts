// Applies the owner's repeat rule to the conflicts the detector queued.
//
// Dry by default: it prints what it would decide. Writing needs APPLY=1.
// A row that does not carry the national id itself is counted, shown, and kept
// out of the decision.
//
//   NEXT_PUBLIC_SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... npx tsx scripts/apply-repeat-rule.ts
import { createClient } from '@supabase/supabase-js';
import { decideByRepeat, type RepeatCandidate } from '@/lib/repeatRule';

const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const APPLY = process.env.APPLY === '1';
const ACC_ID: Record<string, string> = { '1': 'EG', '2': 'MG' };

async function page<T>(table: string, select: string, apply: (q: any) => any): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await apply(sb.from(table).select(select)).range(from, from + 999);
    if (error) throw new Error(`${table}: ${error.message}`);
    if (!data?.length) break;
    out.push(...(data as T[]));
  }
  return out;
}

const acctOf = (v: unknown) => {
  const raw = String(v || '').toUpperCase().replace(/\./g, '');
  const tail = raw.includes(':') ? raw.split(':').pop() || '' : raw;
  if (tail === 'EG' || tail === 'E G' || tail === 'EGYPT GAS') return 'EG';
  if (tail === 'MG' || tail === 'MODERN') return 'MG';
  return '';
};

const rawCarriesNid = (raw: Record<string, unknown> | null | undefined, nid: string) => {
  if (!raw) return false;
  const candidates = [raw['الرقم القومى'], raw['الرقم القومي'], raw['الرقم القومى '], raw['national_id']];
  return candidates.some((v) => String(v ?? '').replace(/\D/g, '') === nid);
};

(async () => {
  const conflicts = await page<any>(
    'matching_conflicts',
    'id, conflict_type, conflict_data, resolved, resolution_notes',
    (q) => q.filter('conflict_data->>detector', 'eq', 'social-insurance-detector'),
  );

  const { data: lastPayroll } = await sb
    .from('monthly_payroll_records')
    .select('period_year, period_month')
    .order('period_year', { ascending: false })
    .order('period_month', { ascending: false })
    .limit(1);
  const lastY = Number(lastPayroll?.[0]?.period_year || 0);
  const lastM = Number(lastPayroll?.[0]?.period_month || 0);
  const lastFiveMonths: number[] = [];
  for (let i = 0; i < 5; i++) {
    const m = lastM - i;
    const y = m > 0 ? lastY : lastY - 1;
    const mm = m > 0 ? m : m + 12;
    lastFiveMonths.push(y * 100 + mm);
  }

  // One pass per table for every national id in play: 98 conflicts x 5 tables
  // is 490 round trips otherwise, and the run has to finish inside a minute.
  const nids = [...new Set(conflicts.map((c: any) => String(c.conflict_data?.national_id || '')).filter(Boolean))];

  const groupBy = <T extends Record<string, any>>(rows: T[], key: string) => {
    const m = new Map<string, T[]>();
    for (const r of rows) {
      const k = String(r[key] ?? '');
      if (!k) continue;
      const list = m.get(k) || [];
      list.push(r);
      m.set(k, list);
    }
    return m;
  };

  const sheetsByNid = groupBy(await page<any>(
    'sheet_data',
    'row_code, row_number, row_national_id, is_latest, dynamic_sheets!inner(sheet_name, account_id)',
    (q) => q.in('row_national_id', nids).eq('is_latest', true),
  ), 'row_national_id');

  const payrollByNid = groupBy(await page<any>(
    'monthly_payroll_records',
    'employee_code, period_year, period_month, account_id, national_id, raw_data',
    (q) => q.in('national_id', nids),
  ), 'national_id');

  const insuranceByNid = groupBy(await page<any>(
    'monthly_insurance_records',
    'employee_code, period_year, period_month, account_id, national_id, raw_data',
    (q) => q.in('national_id', nids),
  ), 'national_id');

  const waradByNid = groupBy(await page<any>(
    'incoming_insurance_records', 'employee_code, company_account, record_date, national_id',
    (q) => q.in('national_id', nids),
  ), 'national_id');

  const resByNid = groupBy(await page<any>(
    'resignation_records', 'employee_code, resignation_date, national_id',
    (q) => q.in('national_id', nids),
  ), 'national_id');

  let resolved = 0, stayed = 0, masterWrites = 0;
  const report: any[] = [];

  for (const c of conflicts) {
    const d = (c.conflict_data || {}) as Record<string, unknown>;
    const nid = String(d.national_id || '');
    const account = String(d.company_account || '');
    if (!nid) continue;

    const candidates: RepeatCandidate[] = [];

    for (const s of sheetsByNid.get(nid) || []) {
      candidates.push({
        code: s.row_code, source: 'tab', detail: `${s.dynamic_sheets?.sheet_name || ''} صف ${s.row_number}`,
        account: ACC_ID[String(s.dynamic_sheets?.account_id)] || '', carriesNationalId: true,
      });
    }

    for (const p of payrollByNid.get(nid) || []) {
      candidates.push({
        code: p.employee_code, source: 'payroll',
        detail: `${p.period_year}-${String(p.period_month).padStart(2, '0')}`,
        account: ACC_ID[String(p.account_id)] || '', carriesNationalId: rawCarriesNid(p.raw_data, nid),
      });
    }

    for (const p of insuranceByNid.get(nid) || []) {
      candidates.push({
        code: p.employee_code, source: 'insurance',
        detail: `${p.period_year}-${String(p.period_month).padStart(2, '0')}`,
        account: ACC_ID[String(p.account_id)] || '', carriesNationalId: rawCarriesNid(p.raw_data, nid),
      });
    }

    for (const w of waradByNid.get(nid) || []) {
      candidates.push({
        code: w.employee_code, source: 'warad', detail: String(w.record_date || ''),
        account: acctOf(w.company_account), carriesNationalId: true,
      });
    }

    for (const r of resByNid.get(nid) || []) {
      candidates.push({ code: r.employee_code, source: 'res', detail: String(r.resignation_date || ''), account: '', carriesNationalId: true });
    }

    const verdict = decideByRepeat(candidates, { account, lastFiveMonths });
    report.push({ nid, account, ...verdict });

    const decided = verdict.verdict === 'resolve_repeat' || verdict.verdict === 'resolve_payroll5';
    if (!decided || !verdict.winner) { stayed += 1; continue; }
    resolved += 1;

    if (!APPLY) continue;

    const employeeId = String(d.employee_id || '');
    const { data: emp } = await sb.from('employees_master').select('id, employee_code').eq('id', employeeId).maybeSingle();
    if (emp && emp.employee_code !== verdict.winner) {
      const { data: rpc, error } = await sb.rpc('edit_master_core', {
        p_employee_id: employeeId, p_name: null, p_national_id: null, p_code: verdict.winner,
        p_by: 'repeat-rule', p_reason: `قاعدة التكرار: ${verdict.winner} هو المتكرر (تعارض ${nid})`,
      });
      if (error) { console.log('MASTER ERROR', nid, error.message); continue; }
      if ((rpc as any)?.success) masterWrites += 1;
      else { console.log('MASTER REFUSED', nid, JSON.stringify(rpc)); continue; }
    }

    const { error: updErr } = await sb
      .from('matching_conflicts')
      .update({
        resolved: true,
        resolved_by: 'repeat-rule',
        resolved_at: new Date().toISOString(),
        resolution_action: verdict.verdict,
        resolution_notes: verdict.summary,
        conflict_data: { ...d, repeat_rule: verdict, repeat_summary: verdict.summary },
      })
      .eq('id', c.id);
    if (updErr) console.log('CONFLICT ERROR', nid, updErr.message);
  }

  const byVerdict = report.reduce((m: any, r) => ((m[r.verdict] = (m[r.verdict] || 0) + 1), m), {});
  console.log(JSON.stringify({ conflicts: conflicts.length, byVerdict, resolved, stayed, masterWrites, applied: APPLY, lastFiveMonths }, null, 1));
  for (const r of report) if (r.verdict.startsWith('resolve')) console.log(r.nid, r.account, r.verdict, r.winner, 'strong', r.strongTotal, 'weak', r.weakTotal);
  process.exit(0);
})();
