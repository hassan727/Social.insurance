#!/usr/bin/env node
// READ-ONLY report: does every date in the master match the day its sheet states?
// Compares employees_master dates with the latest Database row of the same person.
// Never writes anything. Usage:
//   SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… node scripts/date-shift-report.mjs [--json out.json]
import { writeFileSync } from 'node:fs';
import { dateOnly } from '../lib/dateOnly.ts';

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error('need SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY');
  process.exit(2);
}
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

const sheets = await page('dynamic_sheets?select=id,sheet_name');
const databaseSheetIds = new Set(sheets.filter((s) => /^Database$/i.test(String(s.sheet_name).trim())).map((s) => s.id));
const master = await page('employees_master?select=id,national_id,hire_date,insurance_start_date');
const rows = await page('sheet_data?select=sheet_id,row_national_id,row_data,is_latest&is_latest=eq.true');

// Latest Database row per national id.
const fromSheet = new Map();
for (const r of rows) {
  if (!databaseSheetIds.has(r.sheet_id)) continue;
  const nid = String(r.row_national_id || '').trim();
  const value = dateOnly(r.row_data?.['تاريخ استلام العمل'] ?? r.row_data?.hire_date ?? null);
  if (!nid || !value) continue;
  if (!fromSheet.has(nid)) fromSheet.set(nid, value);
}

const report = { checked_at: new Date().toISOString(), fields: {}, examples: { off_by_one: [], other: [] } };
for (const field of ['hire_date', 'insurance_start_date']) {
  const stat = { master_values: 0, compared: 0, match: 0, off_by_one: 0, other: 0, missing_in_sheet: 0, sheet_value_only: 0 };
  for (const m of master) {
    const masterValue = dateOnly(m[field]);
    if (!masterValue) continue;
    stat.master_values++;
    const nid = String(m.national_id || '').trim();
    const sheetValue = field === 'hire_date' ? fromSheet.get(nid) : null;
    if (field === 'insurance_start_date') { stat.sheet_value_only++; continue; }
    if (!sheetValue) { stat.missing_in_sheet++; continue; }
    stat.compared++;
    const d = days(masterValue, sheetValue);
    if (d === 0) stat.match++;
    else if (Math.abs(d) === 1) {
      stat.off_by_one++;
      if (report.examples.off_by_one.length < 15) report.examples.off_by_one.push({ nid, master: masterValue, sheet: sheetValue, days: d });
    } else {
      stat.other++;
      if (report.examples.other.length < 15) report.examples.other.push({ nid, master: masterValue, sheet: sheetValue, days: d });
    }
  }
  report.fields[field] = stat;
}

const arg = process.argv.indexOf('--json');
const outPath = arg > -1 ? process.argv[arg + 1] : '/tmp/date-shift-report.json';
writeFileSync(outPath, JSON.stringify(report, null, 1));
console.log(JSON.stringify(report, null, 1));
console.log('\nwritten to ' + outPath);
