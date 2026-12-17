// The employees_master update phase: batched, and still exactly the old write.
//   node --experimental-strip-types tests/employee-update-batch.check.mjs
//
// What has to hold for the import to stay honest:
//   * the same rows are written with the same values, and the counters still
//     count only rows that were really written;
//   * a batch never inserts: a row whose id is not in the table goes through
//     the original one-row UPDATE instead;
//   * a failed batch falls back to one-row writes for its own rows only, so a
//     single bad row cannot take its neighbours down;
//   * an employee repeated in the file is written once, last row winning.
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

let pass = 0;
let fail = 0;
const failures = [];
const check = (ok, label, detail = '') => {
  if (ok) pass++;
  else {
    fail++;
    failures.push(`${label}${detail ? ` — ${detail}` : ''}`);
  }
};

const out = join(process.cwd(), '.test-build-batch');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
execFileSync(join(process.cwd(), 'node_modules/.bin/tsc'), [
  '--target', 'es2022', '--module', 'commonjs', '--skipLibCheck', '--esModuleInterop', '--outDir', out,
  'lib/employeeUpdateBatch.ts',
], { stdio: 'inherit' });

const require = createRequire(import.meta.url);
const { flushEmployeeUpdates, EMPLOYEE_UPDATE_CHUNK } = require(join(out, 'employeeUpdateBatch.js'));

// A fake table: `existing` is what the id check sees, `upsertFails` makes a
// batch fail, `rowFails` makes one row's one-row write fail.
function harness({ existing, upsertFails = () => false, rowFails = () => false, checkFails = false }) {
  const calls = { checks: [], upserts: [], single: [], updated: 0, failed: [], fallbacks: [] };
  const deps = {
    fetchExistingRows: async (ids) => {
      calls.checks.push(ids.slice());
      if (checkFails) return { rows: null, error: 'boom' };
      // What the app selects: the NOT NULL columns with no default, so the
      // batch's INSERT side builds a legal row. They come back unchanged.
      const rows = new Map();
      for (const id of ids) {
        if (existing.has(id)) rows.set(id, { company_account: 'شركة غاز مصر', employee_name: `اسم ${id}` });
      }
      return { rows };
    },
    upsertBatch: async (rows) => {
      calls.upserts.push(rows.map((r) => ({ ...r })));
      const bad = rows.find((r) => upsertFails(r));
      return bad ? { error: { message: 'batch failed' } } : {};
    },
    updateOne: async (item) => {
      calls.single.push({ id: item.id, data: { ...item.data } });
      return rowFails(item) ? { error: { message: 'row failed' } } : {};
    },
    onUpdated: (n) => { calls.updated += n; },
    onRowFailed: (id, message) => { calls.failed.push({ id, message }); },
    onBatchFallback: (count, message) => { calls.fallbacks.push({ count, message }); },
  };
  return { calls, deps };
}

const items = (n) =>
  Array.from({ length: n }, (_, i) => ({
    id: `id-${String(i).padStart(4, '0')}`,
    data: { consolidated_data: { 'الاسم': `موظف ${i}` }, last_updated_at: '2026-12-17T00:00:00Z', last_import_id: 'imp-1' },
  }));

const allIds = (n) => new Set(items(n).map((r) => r.id));

// 1. A clean run: one id check and one batch per 200 rows, nothing else.
{
  const rows = items(450);
  const existing = allIds(450);
  const { calls, deps } = harness({ existing });
  await flushEmployeeUpdates(rows, deps);
  check(calls.checks.length === 3, 'clean: 450 rows -> 3 id checks', `got ${calls.checks.length}`);
  check(calls.upserts.length === 3, 'clean: 450 rows -> 3 batch writes', `got ${calls.upserts.length}`);
  check(calls.upserts.map((b) => b.length).join(',') === '200,200,50', 'clean: chunk sizes 200/200/50', calls.upserts.map((b) => b.length).join(','));
  check(calls.single.length === 0, 'clean: no one-row write at all', `got ${calls.single.length}`);
  check(calls.updated === 450, 'clean: 450 rows counted', `got ${calls.updated}`);
  check(calls.failed.length === 0, 'clean: no row reported failed');
  const written = calls.upserts.flat();
  check(written.length === 450, 'clean: 450 rows written', `got ${written.length}`);
  const sample = written.find((r) => r.id === 'id-0007');
  check(
    JSON.stringify(sample) === JSON.stringify({ company_account: 'شركة غاز مصر', employee_name: 'اسم id-0007', ...rows[7].data, id: 'id-0007' }),
    'clean: the row carries its own values, the row\'s existing NOT NULL columns, and its id',
    JSON.stringify(sample)
  );
  check(sample.id === 'id-0007' && sample.company_account === 'شركة غاز مصر', 'clean: the id cannot be overridden by the row data');
  check(EMPLOYEE_UPDATE_CHUNK === 200, 'chunk size is 200');
}

// 2. A row whose id is not in the table is written the old way, never inserted.
{
  const rows = items(250);
  const existing = allIds(250);
  existing.delete('id-0123');
  const { calls, deps } = harness({ existing });
  await flushEmployeeUpdates(rows, deps);
  const batchedIds = calls.upserts.flat().map((r) => r.id);
  check(!batchedIds.includes('id-0123'), 'absent row: never sent to the batch (no INSERT)');
  check(calls.single.length === 1 && calls.single[0].id === 'id-0123', 'absent row: handed to the one-row UPDATE', JSON.stringify(calls.single.map((c) => c.id)));
  check(calls.updated === 250, 'absent row: still counted, as the old loop did', `got ${calls.updated}`);
  check(calls.failed.length === 0, 'absent row: not reported as a failure');
}

// 3. A failing batch falls back to one-row writes for its own rows only.
{
  const rows = items(450);
  const existing = allIds(450);
  const { calls, deps } = harness({ existing, upsertFails: (r) => r.id === 'id-0250' });
  await flushEmployeeUpdates(rows, deps);
  check(calls.upserts.length === 3, 'batch failure: three batches attempted', `got ${calls.upserts.length}`);
  // Batch 2 (ids 200..399) fails, so exactly its 200 rows fall back.
  check(calls.single.length === 200, 'batch failure: only the failing batch falls back', `got ${calls.single.length}`);
  const fallbackIds = calls.single.map((c) => c.id);
  check(fallbackIds.includes('id-0250') && fallbackIds.includes('id-0200') && !fallbackIds.includes('id-0001'), 'batch failure: fallback covers the failed batch alone');
  check(calls.updated === 450, 'batch failure: every row still written', `got ${calls.updated}`);
  check(calls.failed.length === 0, 'batch failure: nothing reported failed when the row writes succeed');
  check(calls.fallbacks.length === 1 && calls.fallbacks[0].count === 200, 'batch failure: the fallback is reported once with its row count', JSON.stringify(calls.fallbacks));
}

// 4. One corrupt row: it alone fails, the rest of its batch and the import survive.
{
  const rows = items(450);
  const existing = allIds(450);
  const { calls, deps } = harness({
    existing,
    upsertFails: (r) => r.id === 'id-0250',
    rowFails: (item) => item.id === 'id-0250',
  });
  await flushEmployeeUpdates(rows, deps);
  check(calls.failed.length === 1 && calls.failed[0].id === 'id-0250', 'one bad row: exactly one row reported failed', JSON.stringify(calls.failed));
  check(calls.updated === 449, 'one bad row: the other 449 counted as written', `got ${calls.updated}`);
  check(calls.single.length === 200, 'one bad row: its whole batch was retried, not the whole import', `got ${calls.single.length}`);
}

// 5. The id check itself failing means no batching at all.
{
  const rows = items(120);
  const { calls, deps } = harness({ existing: allIds(120), checkFails: true });
  await flushEmployeeUpdates(rows, deps);
  check(calls.upserts.length === 0, 'check failed: nothing batched');
  check(calls.single.length === 120, 'check failed: every row written the old way', `got ${calls.single.length}`);
  check(calls.updated === 120, 'check failed: all rows counted', `got ${calls.updated}`);
  check(calls.fallbacks.length === 0, 'check failed: no batch was attempted, so no batch failure is reported');
}

// 6. An employee repeated in the file: one write, his last row wins.
{
  const rows = items(3);
  rows.push({ id: 'id-0001', data: { consolidated_data: { 'الاسم': 'الصف الأخير' }, last_import_id: 'imp-1' } });
  const existing = allIds(3);
  const { calls, deps } = harness({ existing });
  await flushEmployeeUpdates(rows, deps);
  const written = calls.upserts.flat();
  check(written.length === 3, 'duplicate: three employees written once each', `got ${written.length}`);
  const dup = written.find((r) => r.id === 'id-0001');
  check(JSON.stringify(dup.consolidated_data) === JSON.stringify({ 'الاسم': 'الصف الأخير' }), 'duplicate: the last row wins', JSON.stringify(dup));
  check(calls.updated === 3, 'duplicate: counted once, not twice', `got ${calls.updated}`);
}

// 7. A row with no id at all can never be batched; it keeps the old path.
{
  const rows = items(2);
  rows.push({ id: '', data: { last_import_id: 'imp-1' } });
  const existing = allIds(2);
  const { calls, deps } = harness({ existing });
  await flushEmployeeUpdates(rows, deps);
  check(calls.single.length === 1 && calls.single[0].id === '', 'no id: routed to the one-row path');
  check(calls.upserts.flat().length === 2, 'no id: the two real rows still batched');
}

// 8. Counter parity on a mixed run: written + failed equals the unique rows.
{
  const rows = items(1000);
  const existing = allIds(1000);
  existing.delete('id-0900');
  const { calls, deps } = harness({ existing, upsertFails: (r) => r.id === 'id-0500', rowFails: (i) => i.id === 'id-0500' });
  await flushEmployeeUpdates(rows, deps);
  check(calls.updated + calls.failed.length === 1000, 'parity: written + failed = rows', `${calls.updated}+${calls.failed.length}`);
}

console.log(fail === 0 ? `RESULT pass=${pass} fail=0` : `RESULT pass=${pass} fail=${fail}`);
for (const f of failures) console.log(`FAIL ${f}`);
rmSync(out, { recursive: true, force: true });
process.exit(fail === 0 ? 0 : 1);
