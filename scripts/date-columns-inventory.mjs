#!/usr/bin/env node
// READ-ONLY: every date column, the sheet column it comes from, and how far the two are.
// No writes.
const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) { console.error('need SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY'); process.exit(2); }
const headers = { apikey: key, Authorization: `Bearer ${key}` };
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
const days = (a, b) => Math.round((Date.parse(a) - Date.parse(b)) / 86400000);
const nid = (v) => String(v ?? '').replace(/\D/g, '');
const asDate = (v) => {
  const t = String(v ?? '').trim();
  if (!t) return null;
  let m = t.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return t;
  m = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (m) return `${m[3]}-${m[2].padStart(2,'0')}-${m[1].padStart(2,'0')}`;
  return null;
};
const sheets = await page('dynamic_sheets?select=id,sheet_name');
const sheetId = (name) => new Set(sheets.filter((s) => String(s.sheet_name).trim() === name).map((s) => s.id));
const dbSheet = sheetId('Database');
const resSheet = sheetId('RES.');
const waradSheet = new Set(sheets.filter((s) => /وارد/.test(String(s.sheet_name))).map((s) => s.id));
const sheetRows = await page('sheet_data?select=sheet_id,row_national_id,row_data,is_latest&is_latest=eq.true');
function fromSheets(ids, keys) {
  const map = new Map();
  for (const r of sheetRows) {
    if (!ids.has(r.sheet_id)) continue;
    const n = nid(r.row_national_id);
    if (!n) continue;
    for (const k of keys) {
      const v = asDate(r.row_data?.[k]);
      if (v) { if (!map.has(n)) map.set(n, v); break; }
    }
  }
  return map;
}
const master = await page('employees_master?select=national_id,hire_date,insurance_start_date,resignation_date');
const incoming = await page('incoming_insurance_records?select=national_id,record_date,subscription_start_date,subscription_end_date');
const resign = await page('resignation_records?select=national_id,resignation_date,supply_date');
const sources = {
  hire_date: { rows: master, col: 'hire_date', sheet: fromSheets(dbSheet, ['تاريخ استلام العمل']), sheetName: 'Database · تاريخ استلام العمل', kind: 'منقول من الورقة' },
  resignation_date_master: { rows: master, col: 'resignation_date', sheet: fromSheets(resSheet, ['تاريخ الاستقاله', 'تاريخ الاستقالة']), sheetName: 'RES. · تاريخ الاستقاله', kind: 'منقول من الورقة' },
  record_date: { rows: incoming, col: 'record_date', sheet: fromSheets(waradSheet, ['التاريخ']), sheetName: 'ارقام وارد التامين · التاريخ', kind: 'منقول من الورقة' },
  subscription_start_date: { rows: incoming, col: 'subscription_start_date', sheet: fromSheets(waradSheet, ['تاريخ بدايه الاشتراك', 'تاريخ بداية الاشتراك']), sheetName: 'ارقام وارد التامين · تاريخ بدايه الاشتراك', kind: 'س١ — محسوب/مشتق' },
  subscription_end_date: { rows: incoming, col: 'subscription_end_date', sheet: fromSheets(waradSheet, ['تاريخ نهاية الاشتراك']), sheetName: 'ارقام وارد التامين · تاريخ نهاية الاشتراك', kind: 'س٦ — محسوب/مشتق' },
  resignation_date_records: { rows: resign, col: 'resignation_date', sheet: fromSheets(resSheet, ['تاريخ الاستقاله', 'تاريخ الاستقالة']), sheetName: 'RES. · تاريخ الاستقاله', kind: 'منقول من الورقة' },
  supply_date: { rows: resign, col: 'supply_date', sheet: fromSheets(resSheet, ['تاريخ التوريد']), sheetName: 'RES. · تاريخ التوريد', kind: 'منقول من الورقة' },
  insurance_start_date: { rows: master, col: 'insurance_start_date', sheet: null, sheetName: '—', kind: 'س١ — محسوب/مشتق' },
};
const table = [];
for (const [name, s] of Object.entries(sources)) {
  const st = { column: name, sheet: s.sheetName, kind: s.kind, values: 0, compared: 0, match: 0, off_by_one: 0, other: 0, no_sheet: 0 };
  for (const r of s.rows) {
    const v = asDate(r[s.col]);
    if (!v) continue;
    st.values++;
    if (!s.sheet) continue;
    const sv = s.sheet.get(nid(r.national_id));
    if (!sv) { st.no_sheet++; continue; }
    st.compared++;
    const d = days(v, sv);
    if (d === 0) st.match++; else if (Math.abs(d) === 1) st.off_by_one++; else st.other++;
  }
  table.push(st);
}
console.log(JSON.stringify(table, null, 1));
