import { createClient } from '@supabase/supabase-js';
import { nameKey } from '@/lib/duplicatePeople';
const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const birthOf = (nid: string) => {
  if (!/^\d{14}$/.test(nid)) return null;
  const c = nid[0], yy = Number(nid.slice(1, 3)), mm = Number(nid.slice(3, 5)), dd = Number(nid.slice(5, 7)), gov = nid.slice(7, 9);
  const century = c === '2' ? 1900 : c === '3' ? 2000 : null;
  if (!century) return null;
  return `${century + yy}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')} gov${gov}`;
};
(async () => {
  const all: any[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from('employees_master')
      .select('national_id, employee_name, employee_code, company_account, account_id, current_status')
      .range(from, from + 999);
    if (error) { console.error(error.message); process.exit(1); }
    if (!data?.length) break;
    all.push(...data);
  }
  const acctOf = (r: any) => {
    const a = String(r.company_account || '').toUpperCase().replace(/\./g, '');
    if (a === 'EG' || a === 'E G') return 'EG';
    if (a === 'MG') return 'MG';
    return a || 'UNK';
  };
  const groups = new Map<string, any[]>();
  for (const r of all) {
    const acct = acctOf(r);
    if (acct !== 'EG' && acct !== 'MG') continue;
    if (!r.national_id) continue;
    const k = `${acct}|${nameKey(r.employee_name)}`;
    if (!k.endsWith('|')) { const a = groups.get(k) || []; a.push(r); groups.set(k, a); }
  }
  const out: any[] = [];
  for (const [k, rows] of groups) {
    const ids = [...new Set(rows.map((r) => r.national_id))];
    if (ids.length < 2) continue;
    out.push({
      key: k,
      name: rows[0].employee_name,
      ids: ids.map((id) => {
        const rr = rows.filter((r) => r.national_id === id);
        return { nid: id, birth: birthOf(id), codes: [...new Set(rr.map((r) => r.employee_code).filter(Boolean))], status: [...new Set(rr.map((r) => r.current_status).filter(Boolean))] };
      }),
    });
  }
  console.log(JSON.stringify({ totalMasterRows: all.length, groupsWithTwoIds: out.length, groups: out }, null, 1));
  process.exit(0);
})();
