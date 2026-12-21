// Before/after over the CURRENT data — READ ONLY. Every request is a GET.
//
// "Before" is cleanNationalId exactly as it is on master (git show master:lib/smartImportService.ts),
// copied here verbatim so the baseline is the code that is really deployed.
// "After" is lib/identity/nidFormat.ts + lib/nationalId.ts (the branch).
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const { readNationalId } = require('/tmp/build/identity/nidFormat.js');
const { checkNationalId } = require('/tmp/build/nationalId.js');

const KEY = readFileSync('/home/sandbox/.vault/supabase-service-role-key-fafce2/password', 'utf8').trim();
const BASE = 'https://cwahfoeehmlppifffapx.supabase.co/rest/v1/';
const HEADERS = { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Accept-Profile': 'public' };

// ── the deployed "before" normalizer (master, lib/smartImportService.ts) ─────
function cleanNationalId(val) {
  if (val === null || val === undefined || val === '') return null;
  let str = '';
  if (typeof val === 'number') {
    str = BigInt(Math.round(val)).toString();
  } else {
    str = String(val).trim();
    str = str.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
    if (/^[+-]?\d+(\.\d+)?[eE][+-]?\d+$/.test(str)) {
      try {
        const num = Number(str);
        if (!isNaN(num)) str = BigInt(Math.round(num)).toString();
      } catch { /* noop */ }
    }
  }
  if (/^\d+\.0+$/.test(str)) str = str.slice(0, str.indexOf('.'));
  if (!/^\d[\d\s-]*$/.test(str)) return null;
  const digits = str.replace(/[\s-]/g, '');
  return digits.length >= 7 ? digits : null;
}

async function page(path, params) {
  const out = [];
  const size = 1000;
  for (let from = 0; ; from += size) {
    const url = `${BASE}${path}?${params}`;
    const res = await fetch(url, { headers: { ...HEADERS, Range: `${from}-${from + size - 1}` } });
    if (!res.ok) throw new Error(`${path} ${res.status} ${(await res.text()).slice(0, 200)}`);
    const rows = await res.json();
    out.push(...rows);
    if (rows.length < size) break;
    if (out.length > 400000) break;
  }
  return out;
}

function measure(label, values) {
  const r = { label, rows: 0, withValue: 0, beforeAccepted: 0, afterAccepted: 0, invented: 0, toReview: 0, failedCheckBefore: 0, failedCheckAfter: 0, examples: [] };
  for (const v of values) {
    r.rows++;
    const text = v === null || v === undefined ? '' : String(v).trim();
    if (!text) continue;
    r.withValue++;
    const before = cleanNationalId(v);
    const beforeOk = !!before && before.length === 14;
    const read = readNationalId(v);
    const afterOk = !!read.digits && checkNationalId(read.digits).ok;
    if (beforeOk) r.beforeAccepted++;
    if (beforeOk && !checkNationalId(before).ok) r.failedCheckBefore++;
    if (afterOk) r.afterAccepted++;
    if (beforeOk && !read.digits) {
      r.invented++;
      if (r.examples.length < 5) r.examples.push({ written: String(v).slice(0, 24), inventedAs: before, issue: read.issue });
    }
    if (beforeOk && !afterOk) r.toReview++;
    if (!beforeOk && !afterOk) r.failedCheckAfter++;
  }
  return r;
}

const report = { generatedAt: new Date().toISOString(), source: 'production REST, GET only', tables: {} };

const master = await page('employees_master', 'select=id,national_id,account_id&order=id.asc');
report.tables.employees_master = measure('employees_master', master.map((r) => r.national_id));
console.log('DONE employees_master', JSON.stringify(report.tables.employees_master));

const payroll = await page('monthly_payroll_records', 'select=id,national_id,period_month,period_year&order=id.asc');
report.tables.monthly_payroll = measure('monthly_payroll_records (all months)', payroll.map((r) => r.national_id));
console.log('DONE payroll_all', JSON.stringify(report.tables.monthly_payroll));
const oct = payroll.filter((r) => Number(r.period_month) === 10 && Number(r.period_year) === 2026);
report.tables.monthly_payroll_2026_10 = measure('monthly_payroll_records 10/2026', oct.map((r) => r.national_id));
console.log('DONE payroll_2026_10', JSON.stringify(report.tables.monthly_payroll_2026_10));

const incoming = await page('incoming_insurance_records', 'select=id,national_id&order=id.asc');
report.tables.incoming_insurance = measure('incoming_insurance_records', incoming.map((r) => r.national_id));
console.log('DONE incoming', JSON.stringify(report.tables.incoming_insurance));

const sheets = await page('sheet_data', 'select=id,row_national_id&is_latest=eq.true&order=id.asc');
report.tables.sheet_data = measure('sheet_data (is_latest)', sheets.map((r) => r.row_national_id));
console.log('DONE sheet_data', JSON.stringify(report.tables.sheet_data));

const conflicts = await page('matching_conflicts', 'select=id,conflict_type,conflict_data&order=id.asc');
const raw = conflicts.map((c) => (c.conflict_data && (c.conflict_data.national_id_raw ?? c.conflict_data.national_id)) ?? null);
report.tables.conflicts_raw = measure('matching_conflicts.conflict_data.national_id_raw', raw);
report.tables.conflicts_raw.byType = conflicts.reduce((m, c) => { m[c.conflict_type] = (m[c.conflict_type] || 0) + 1; return m; }, {});

console.log(JSON.stringify(report, null, 2));
