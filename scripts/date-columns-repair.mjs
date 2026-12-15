#!/usr/bin/env node
// Bring every sheet-copied date back to the value the sheet states (Hassan, 2026-12-15).
// Read-only unless --apply. Computed dates (س١/س٦) are never touched.
import { writeFileSync, existsSync } from 'node:fs';
const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) { console.error('need SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY'); process.exit(2); }
const apply = process.argv.includes('--apply');
const LOG = process.env.REPAIR_LOG || '/tmp/date-columns-repair-log.json';
const LOCK = LOG + '.lock';
const headers = { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
if (apply && existsSync(LOCK)) { console.error(`refusing to run again: ${LOCK} exists`); process.exit(3); }
async function page(path) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const r = await fetch(`${url}/rest/v1/${path}`, { headers: { ...headers, Range: `${from}-${from + 999}` } });
    if (!r.ok) throw new Error(`${path}: ${r.status} ${await r.text()}`);
    const rows = await r.json();
    out.push(...rows);
    if (rows.length < 1000) break;
  }
  return out;
}
const nid = (v) => String(v ?? '').replace(/\D/g, '');
const asDate = (v) => {
  const t = String(v ?? '').trim();
  if (!t) return null;
  let m = t.match(/^(\d{4})-(\d{2})-(\d{2})$/); if (m) return t;
  m = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (m) return `${m[3]}-${m[2].padStart(2,'0')}-${m[1].padStart(2,'0')}`;
  return null;
};
const days = (a, b) => Math.round((Date.parse(a) - Date.parse(b)) / 86400000);
const sheets = await page('dynamic_sheets?select=id,sheet_name');
const idsOf = (re) => new Set(sheets.filter((s) => re.test(String(s.sheet_name).trim())).map((s) => s.id));
const rows = await page('sheet_data?select=sheet_id,row_code,row_national_id,row_data,is_latest&is_latest=eq.true');
function sheetMap(sheetIds, keys) {
  const byNid = new Map(); const byCode = new Map();
  for (const r of rows) {
    if (!sheetIds.has(r.sheet_id)) continue;
    let v = null;
    for (const k of keys) { v = asDate(r.row_data?.[k]); if (v) break; }
    if (!v) continue;
    const n = nid(r.row_national_id) || nid(r.row_data?.['الرقم القومى'] ?? r.row_data?.['الرقم القومي']);
    const c = String(r.row_code ?? r.row_data?.['الكود'] ?? '').trim();
    if (n && !byNid.has(n)) byNid.set(n, v);
    if (c && !byCode.has(c)) byCode.set(c, v);
  }
  return { byNid, byCode };
}
const plan = [
  { table: 'employees_master', column: 'hire_date', sheetIds: idsOf(/^Database$/), keys: ['تاريخ استلام العمل'], select: 'id,national_id,employee_code,hire_date' },
  { table: 'resignation_records', column: 'resignation_date', sheetIds: idsOf(/^RES\.$/), keys: ['تاريخ الاستقاله', 'تاريخ الاستقالة'], select: 'id,national_id,employee_code,resignation_date' },
  { table: 'resignation_records', column: 'supply_date', sheetIds: idsOf(/^RES\.$/), keys: ['تاريخ التوريد'], select: 'id,national_id,employee_code,supply_date' },
  { table: 'incoming_insurance_records', column: 'record_date', sheetIds: idsOf(/وارد/), keys: ['التاريخ'], select: 'id,national_id,employee_code,record_date' },
];
// A person has many movement rows and the sheet column «التاريخ» is often empty, so a
// match by national id alone can point at a different movement. Unless the caller asks
// for it, that column is measured and left alone.
const skipIncoming = process.env.REPAIR_SKIP_INCOMING === '1';
const activePlan = plan.filter((p) => !(skipIncoming && p.table === 'incoming_insurance_records'));
const log = { started_at: new Date().toISOString(), applied: apply, columns: [], changes: [], no_sheet: [] };
for (const p of activePlan) {
  const map = sheetMap(p.sheetIds, p.keys);
  const dbRows = await page(`${p.table}?select=${p.select}`);
  const st = { table: p.table, column: p.column, values: 0, compared: 0, match: 0, off_by_one: 0, other: 0, no_sheet: 0, to_fix: 0 };
  for (const r of dbRows) {
    const v = asDate(r[p.column]);
    if (!v) continue;
    st.values++;
    const n = nid(r.national_id);
    const c = String(r.employee_code ?? '').trim();
    const sv = (n && map.byNid.get(n)) || (c && map.byCode.get(c)) || null;
    if (!sv) { st.no_sheet++; log.no_sheet.push({ table: p.table, column: p.column, id: r.id, nid: r.national_id, code: r.employee_code }); continue; }
    st.compared++;
    const d = days(v, sv);
    if (d === 0) { st.match++; continue; }
    if (Math.abs(d) === 1) st.off_by_one++; else st.other++;
    st.to_fix++;
    log.changes.push({ table: p.table, column: p.column, id: r.id, nid: r.national_id, code: r.employee_code, before: v, after: sv, days: d, status: apply ? 'pending' : 'dry_run' });
  }
  log.columns.push(st);
  console.error(`${p.table}.${p.column}: to_fix=${st.to_fix} no_sheet=${st.no_sheet}`);
}
if (apply) {
  const BATCH = 25;
  for (let i = 0; i < log.changes.length; i += BATCH) {
    await Promise.all(log.changes.slice(i, i + BATCH).map(async (c) => {
      try {
        const r = await fetch(`${url}/rest/v1/${c.table}?id=eq.${c.id}`, {
          method: 'PATCH', headers: { ...headers, Prefer: 'return=representation' },
          body: JSON.stringify({ [c.column]: c.after }),
        });
        if (!r.ok) { c.status = 'failed: ' + r.status; return; }
        const [row] = await r.json();
        c.status = asDate(row?.[c.column]) === c.after ? 'applied' : `failed: read back ${row?.[c.column]}`;
      } catch (e) { c.status = 'failed: ' + String(e).slice(0, 60); }
    }));
  }
  log.finished_at = new Date().toISOString();
  writeFileSync(LOG, JSON.stringify(log, null, 1));
  writeFileSync(LOCK, new Date().toISOString());
} else {
  writeFileSync(LOG, JSON.stringify(log, null, 1));
}
console.log(JSON.stringify({ mode: apply ? 'APPLY' : 'DRY RUN', columns: log.columns, changes: log.changes.length, log: LOG }, null, 1));
