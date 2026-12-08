import { createClient } from '@supabase/supabase-js';
import fs from 'node:fs';
import { nameKey, duplicateNameMatch } from '@/lib/duplicatePeople';
const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const tabs: Record<string, string[]> = JSON.parse(fs.readFileSync('/tmp/nid-tabs.json', 'utf8'));
const birthOf = (nid: string) => {
  if (!/^\d{14}$/.test(nid)) return null;
  const c = nid[0], yy = Number(nid.slice(1, 3)), mm = Number(nid.slice(3, 5)), dd = Number(nid.slice(5, 7)), gov = nid.slice(7, 9);
  const century = c === '2' ? 1900 : c === '3' ? 2000 : null;
  return century ? `${century + yy}-${String(mm).padStart(2,'0')}-${String(dd).padStart(2,'0')} gov${gov}` : null;
};
const dist = (a: string, b: string) => a.split('').reduce((n, ch, i) => n + (ch === b[i] ? 0 : 1), 0);
(async () => {
  const all: any[] = [];
  for (let from = 0; ; from += 1000) {
    const { data } = await sb.from('employees_master').select('national_id, employee_name, employee_code, company_account, current_status, current_job_title, current_region').range(from, from + 999);
    if (!data?.length) break;
    all.push(...data);
  }
  const acctOf = (r: any) => { const a = String(r.company_account || '').toUpperCase().replace(/\./g, ''); return a === 'EG' ? 'EG' : a === 'MG' ? 'MG' : a; };
  const rows = all.filter((r) => ['EG', 'MG'].includes(acctOf(r)) && /^\d{14}$/.test(r.national_id || '') && /[a-z\u0621-\u064A]/.test(nameKey(r.employee_name)));
  // bucket by first three normalised words to keep the pairwise scan small
  const buckets = new Map<string, any[]>();
  for (const r of rows) {
    const k = `${acctOf(r)}|${nameKey(r.employee_name).split(' ').slice(0, 3).join(' ')}`;
    const a = buckets.get(k) || []; a.push(r); buckets.set(k, a);
  }
  const pairs: any[] = [];
  const seen = new Set<string>();
  for (const list of buckets.values()) {
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const a = list[i], b = list[j];
      if (a.national_id === b.national_id) continue;
      if (!duplicateNameMatch(a.employee_name, b.employee_name)) continue;
      const key = [a.national_id, b.national_id].sort().join('|');
      if (seen.has(key)) continue; seen.add(key);
      const d0 = dist(a.national_id, b.national_id);
      const cheapEmpty = [a, b].filter((r) => !r.employee_code).length;
      if (d0 > 2 && cheapEmpty === 0) continue;
      const info = [];
      for (const r of [a, b]) {
        const pay = await sb.from('monthly_payroll_records').select('id', { count: 'exact', head: true }).eq('national_id', r.national_id);
        const ins = await sb.from('monthly_insurance_records').select('id', { count: 'exact', head: true }).eq('national_id', r.national_id);
        const inc = await sb.from('incoming_insurance_records').select('id', { count: 'exact', head: true }).eq('national_id', r.national_id);
        info.push({
          nid: r.national_id, name: r.employee_name, birth: birthOf(r.national_id), code: r.employee_code, status: r.current_status,
          job: r.current_job_title, region: r.current_region, payroll: pay.count ?? 0, ins: ins.count ?? 0, incoming: inc.count ?? 0,
          tabs: [...new Set(tabs[r.national_id] || [])],
        });
      }
      const d = dist(a.national_id, b.national_id);
      const emptySide = info.filter((x) => !x.code && x.payroll === 0 && x.ins === 0 && x.incoming === 0).length;
      const verdict = d <= 2 && emptySide >= 1 ? 'SAME_MAN_TYPO' : emptySide === 1 ? 'SAME_MAN_OR_GHOST' : 'TWO_MEN';
      pairs.push({ acct: acctOf(a), digitDistance: d, verdict, a: info[0], b: info[1] });
    }
  }
  pairs.sort((x, y) => (x.verdict === y.verdict ? x.digitDistance - y.digitDistance : x.verdict.localeCompare(y.verdict)));
  console.log(JSON.stringify({ pairs: pairs.length, byVerdict: pairs.reduce((m: any, p) => (m[p.verdict] = (m[p.verdict] || 0) + 1, m), {}), pairs_out: pairs }, null, 1));
  process.exit(0);
})();
