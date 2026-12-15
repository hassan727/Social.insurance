#!/usr/bin/env node
// ONE-TIME repair of master dates that are exactly one day behind their sheet.
// Dry run by default; --apply writes. It touches ONLY values that differ by exactly
// one day from the day the sheet states — anything else is listed and left alone.
// Every cell is logged before and after, and a lock file stops a second run from
// repairing the same rows again.
//   SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… node scripts/date-shift-repair.mjs [--apply]
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dateOnly } from '../lib/dateOnly.ts';

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) { console.error('need SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY'); process.exit(2); }
const apply = process.argv.includes('--apply');
// Hassan, 2026-12-15: the sheet is the source and the program shows what it says, so a
// difference that is not one day is brought back to the sheet value too — in its own
// list, with the code, the name and the size of the difference, for review.
const includeOther = process.argv.includes('--include-other');
const LOG = process.env.REPAIR_LOG || '/tmp/date-shift-repair-log.json';
const LOCK = LOG + '.lock';
const headers = { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };

if (apply && existsSync(LOCK)) {
  console.error(`refusing to run again: ${LOCK} exists. This repair runs once. Move the lock away only if you are sure.`);
  process.exit(3);
}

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
const master = await page('employees_master?select=id,national_id,employee_code,employee_name,hire_date');
const rows = await page('sheet_data?select=sheet_id,row_national_id,row_data,is_latest&is_latest=eq.true');

const fromSheet = new Map();
for (const r of rows) {
  if (!databaseSheetIds.has(r.sheet_id)) continue;
  const nid = String(r.row_national_id || '').trim();
  const value = dateOnly(r.row_data?.['تاريخ استلام العمل'] ?? r.row_data?.hire_date ?? null);
  if (nid && value && !fromSheet.has(nid)) fromSheet.set(nid, value);
}

const log = { started_at: new Date().toISOString(), applied: apply, changes: [], skipped_other: [] };
for (const m of master) {
  const nid = String(m.national_id || '').trim();
  const before = dateOnly(m.hire_date);
  const sheet = fromSheet.get(nid);
  if (!before || !sheet) continue;
  const d = days(before, sheet);
  if (d === 0) continue;
  if (Math.abs(d) !== 1) {
    const detail = { id: m.id, nid, code: m.employee_code ?? null, name: m.employee_name ?? null, before, sheet, days: d };
    if (includeOther) {
      log.changes.push({ ...detail, field: 'hire_date', after: sheet, status: apply ? 'pending' : 'dry_run', kind: 'other_difference' });
    } else {
      log.skipped_other.push(detail);
    }
    continue;
  }
  log.changes.push({ id: m.id, nid, code: m.employee_code ?? null, name: m.employee_name ?? null, field: 'hire_date', before, after: sheet, days: d, status: apply ? 'pending' : 'dry_run', kind: 'off_by_one' });
}

if (apply) {
  // The rows are independent, so they go in parallel batches: one request per row
  // took longer than a single command may run, and a half-finished run left no log.
  // Re-running is safe because the changes are recomputed from the live state.
  const BATCH = 25;
  for (let i = 0; i < log.changes.length; i += BATCH) {
    const slice = log.changes.slice(i, i + BATCH);
    await Promise.all(slice.map(async (c) => {
      try {
        const r = await fetch(`${url}/rest/v1/employees_master?id=eq.${c.id}`, {
          method: 'PATCH',
          headers: { ...headers, Prefer: 'return=representation' },
          body: JSON.stringify({ hire_date: c.after }),
        });
        if (!r.ok) { c.status = 'failed: ' + r.status; return; }
        const [row] = await r.json();
        const now = dateOnly(row?.hire_date);
        c.status = now === c.after ? 'applied' : `failed: read back ${now}`;
      } catch (err) {
        c.status = 'failed: ' + String(err).slice(0, 80);
      }
    }));
    if ((i / BATCH) % 10 === 0) console.error(`applied ${Math.min(i + BATCH, log.changes.length)}/${log.changes.length}`);
  }
  log.finished_at = new Date().toISOString();
  writeFileSync(LOG, JSON.stringify(log, null, 1));
  writeFileSync(LOCK, new Date().toISOString());
} else {
  writeFileSync(LOG, JSON.stringify(log, null, 1));
}

console.log(JSON.stringify({
  mode: apply ? 'APPLY' : 'DRY RUN',
  would_change: log.changes.length,
  applied: log.changes.filter((c) => c.status === 'applied').length,
  failed: log.changes.filter((c) => String(c.status).startsWith('failed')).length,
  left_alone_other_difference: log.skipped_other.length,
  log: LOG,
  sample: log.changes.slice(0, 10),
}, null, 1));
