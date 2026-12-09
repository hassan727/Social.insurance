import { createClient } from '@supabase/supabase-js';
import { nameKey } from '@/lib/duplicatePeople';
const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const birthOf = (nid: string) => {
  if (!/^\d{14}$/.test(nid)) return null;
  const c = nid[0], yy = Number(nid.slice(1, 3)), mm = Number(nid.slice(3, 5)), dd = Number(nid.slice(5, 7)), gov = nid.slice(7, 9);
  const century = c === '2' ? 1900 : c === '3' ? 2000 : null;
  return century ? `${century + yy}-${String(mm).padStart(2,'0')}-${String(dd).padStart(2,'0')} gov${gov}` : null;
};
(async () => {
  const all: any[] = [];
  for (let from = 0; ; from += 1000) {
    const { data } = await sb.from('employees_master').select('national_id, employee_name, employee_code, company_account, current_status, current_job_title, current_region').range(from, from + 999);
    if (!data?.length) break;
    all.push(...data);
  }
  const acctOf = (r: any) => { const a = String(r.company_account || '').toUpperCase().replace(/\./g, ''); return a === 'EG' ? 'EG' : a === 'MG' ? 'MG' : a; };
  const junk = (n: string) => !/[a-z\u0621-\u064A]/.test(n) || /^[-.]+$/.test(n);
  const groups = new Map<string, any[]>();
  for (const r of all) {
    const acct = acctOf(r); if (acct !== 'EG' && acct !== 'MG') continue;
    if (!r.national_id || !/^\d{14}$/.test(r.national_id)) continue;
    const k = nameKey(r.employee_name); if (junk(k)) continue;
    const key = `${acct}|${k}`; const a = groups.get(key) || []; a.push(r); groups.set(key, a);
  }
  const out: any[] = [];
  for (const [key, rows] of groups) {
    const ids = [...new Set(rows.map((r) => r.national_id))];
    if (ids.length < 2) continue;
    const [acct] = key.split('|');
    const idsInfo = [];
    for (const id of ids) {
      const rr = rows.filter((r) => r.national_id === id);
      const pay = await sb.from('monthly_payroll_records').select('id', { count: 'exact', head: true }).eq('national_id', id);
      const ins = await sb.from('monthly_insurance_records').select('id', { count: 'exact', head: true }).eq('national_id', id);
      const inc = await sb.from('incoming_insurance_records').select('id', { count: 'exact', head: true }).eq('national_id', id);
      idsInfo.push({
        nid: id, birth: birthOf(id), codes: [...new Set(rr.map(r => r.employee_code).filter(Boolean))],
        status: [...new Set(rr.map(r => r.current_status).filter(Boolean))], job: [...new Set(rr.map(r => r.current_job_title).filter(Boolean))],
        region: [...new Set(rr.map(r => r.current_region).filter(Boolean))], payrollRows: pay.count, insRows: ins.count, incomingRows: inc.count,
      });
    }
    out.push({ acct, name: rows[0].employee_name, ids: idsInfo });
  }
  console.log(JSON.stringify({ groups: out.length, out }, null, 1));
  process.exit(0);
})();
