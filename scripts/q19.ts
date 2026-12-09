import { createClient } from '@supabase/supabase-js';
import fs from 'node:fs';
const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const tabs: Record<string, string[]> = JSON.parse(fs.readFileSync('/tmp/nid-tabs.json', 'utf8'));
const pairs = JSON.parse(fs.readFileSync('/tmp/pairs.json', 'utf8')).pairs_out;
(async () => {
  const out: any[] = [];
  for (const p of pairs) {
    const sides = [];
    for (const s of [p.a, p.b]) {
      const res = await sb.from('resignation_records').select('id', { count: 'exact', head: true }).eq('national_id', s.nid);
      sides.push({ ...s, resignation: res.count ?? 0, tabs: [...new Set(tabs[s.nid] || [])] });
    }
    const empty = (s: any) => !s.code && s.payroll === 0 && s.ins === 0 && s.incoming === 0 && s.resignation === 0;
    const [x, y] = sides;
    let verdict = 'LEAVE_BOTH';
    let keep: any = null, phantom: any = null;
    if (empty(y) && !empty(x) && p.digitDistance <= 2) { keep = x; phantom = y; verdict = 'PHANTOM'; }
    else if (empty(x) && !empty(y) && p.digitDistance <= 2) { keep = y; phantom = x; verdict = 'PHANTOM'; }
    else if (!empty(x) && !empty(y)) verdict = 'BOTH_HAVE_DATA';
    else verdict = 'UNSETTLED';
    out.push({
      acct: p.acct, name: p.a.name, digitDistance: p.digitDistance, verdict,
      keep: keep ? { nid: keep.nid, code: keep.code, payroll: keep.payroll, ins: keep.ins, incoming: keep.incoming, resignation: keep.resignation, tabs: keep.tabs } : null,
      phantom: phantom ? { nid: phantom.nid, payroll: phantom.payroll, ins: phantom.ins, incoming: phantom.incoming, resignation: phantom.resignation, tabs: phantom.tabs, inDatabaseTab: phantom.tabs.some((t: string) => t.endsWith('/Database')) } : null,
      sides: sides.map((s) => ({ nid: s.nid, code: s.code, payroll: s.payroll, ins: s.ins, incoming: s.incoming, resignation: s.resignation, tabs: s.tabs.length })),
    });
  }
  const by = out.reduce((m: any, o) => (m[o.verdict] = (m[o.verdict] || 0) + 1, m), {});
  console.log(JSON.stringify({ by, phantomInDatabaseTab: out.filter((o) => o.phantom?.inDatabaseTab).length, out }, null, 1));
  process.exit(0);
})();
