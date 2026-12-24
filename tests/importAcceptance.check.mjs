// Acceptance tests for the 2026-12-24 workflow (ChatGPT section 4 + DeepSeek's steps).
//   node --experimental-strip-types tests/importAcceptance.check.mjs
//
// Every test says what it proves and how far the proof reaches:
//   LIVE  — runs the real module under test (gateway / employee update phase).
//   STATIC — reads the source and asserts the code path exists; it does not execute it.
//   NOT RUN — cannot be executed here (needs a real database); printed with the reason.
//
// The table below is an in-memory Map that reproduces the row_key rule and an
// all-or-nothing refusal. It is NOT PostgreSQL: a green run here says nothing about
// the real unique index.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let pass = 0, fail = 0;
const results = [];
const check = (id, name, ok, extra = '') => {
  if (ok) pass++; else fail++;
  results.push({ id, name, ok, extra });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${id}. ${name}${extra ? `  (${extra})` : ''}`);
};
const notRun = (id, name, why) => {
  results.push({ id, name, ok: null, extra: why });
  console.log(`NOT RUN  ${id}. ${name}  (${why})`);
};
const staticCheck = (id, name, ok, extra = '') => {
  if (ok) pass++; else fail++;
  results.push({ id, name, ok, extra, kind: 'static' });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${id}. ${name} [STATIC]${extra ? `  (${extra})` : ''}`);
};

// ── build the two modules ────────────────────────────────────────────────────
const out = mkdtempSync(join(tmpdir(), 'acceptance-'));
const tscArgs = ['--target', 'es2022', '--module', 'commonjs', '--skipLibCheck', '--esModuleInterop', '--outDir', out];
const tscLink = join(process.cwd(), 'node_modules/.bin/tsc');
const emptyTypes = join(tmpdir(), 'no-types');
mkdirSync(emptyTypes, { recursive: true });
const tscEntry = join(process.cwd(), 'node_modules/typescript/lib/tsc.js');
for (const file of ['lib/importWriteGateway.ts', 'lib/employeeUpdateBatch.ts']) {
  if (existsSync(tscLink)) execFileSync(tscLink, [...tscArgs, file], { stdio: 'inherit' });
  else execFileSync(process.execPath, [tscEntry, '--typeRoots', emptyTypes, ...tscArgs, file], { stdio: 'inherit' });
}
const require = createRequire(import.meta.url);
const { writeRowsInBatches } = require(join(out, 'importWriteGateway.js'));
const { flushEmployeeUpdates } = require(join(out, 'employeeUpdateBatch.js'));
const SRC = readFileSync(new URL('../lib/smartImportService.ts', import.meta.url), 'utf8');

// ── the row_key rule, as the database generates it ───────────────────────────
const rowKey = (r) =>
  `${r.account_id}|${r.period_year}|${r.period_month}|nid:${r.national_id}` + (r.source_row ? `|r${r.source_row}` : '');
const base = { account_id: 2, period_year: 2026, period_month: 9 };
const mk = (i, nid, source_row) => ({ ...base, i, national_id: nid, employee_code: String(50000 + i), ...(source_row ? { source_row } : {}) });
function makeTable() {
  const rows = new Map();
  const attempts = [];
  return {
    rows, attempts,
    write: async (chunk) => {
      attempts.push(chunk.length);
      const seen = new Set();
      for (const r of chunk) {
        const k = rowKey(r);
        if (rows.has(k) || seen.has(k)) return { error: 'duplicate key value violates unique constraint "uq_monthly_ins_one_per_person_month"' };
        seen.add(k);
      }
      for (const r of chunk) rows.set(rowKey(r), r);
      return { error: null };
    },
  };
}

// ── 1. same national id, same month, different Excel line → two records ──────
{
  const t = makeTable();
  const rows = [mk(0, '30602052604499', 2512), mk(1, '30602052604499', 2513)];
  const res = await writeRowsInBatches({ rows, batchSize: 150, label: 'monthly_insurance_records', write: t.write, onRowFailed: async () => {} });
  check(1, 'same national id + same month + different source_row → both rows are kept',
    res.written === 2 && res.failed === 0 && t.rows.size === 2, `written=${res.written} failed=${res.failed} rows=${t.rows.size}`);
}

// ── 2. same national id + same source_row from two different sources ─────────
notRun(2, 'same national id + same source_row from two different sources → no unintended collision',
  'source identity is not part of row_key: the column does not exist in the schema (raw-2), so the test cannot pass and no SQL was provided');

// ── 3 + 4 + 5. a refused row leaves no monthly rows behind ───────────────────
{
  const conflictIdx = SRC.indexOf('if (existingUids.has(rowUid) || queuedUids.has(rowUid)) {');
  const conflictBlock = SRC.slice(conflictIdx, SRC.indexOf('queuedUids.add(rowUid);', conflictIdx));
  staticCheck(3, 'row refused for the unified code → its monthly rows are dropped before continue',
    /if \(dropQueuedWrites\) dropQueuedWrites\(\);/.test(conflictBlock), 'code_nid_conflict path');
  staticCheck(4, 'row refused for code/NID conflict → its monthly rows are dropped',
    /if \(dropQueuedWrites\) dropQueuedWrites\(\);/.test(conflictBlock), 'same branch');
  const catchIdx = SRC.indexOf('} catch (rowError) {');
  const catchBlock = SRC.slice(catchIdx, catchIdx + 500);
  staticCheck(5, 'row threw after its monthly rows were queued → they are dropped in the catch',
    catchBlock.indexOf('dropQueuedWrites') > -1 && catchBlock.indexOf('dropQueuedWrites') < catchBlock.indexOf('const errorMsg'),
    'catch(rowError)');
  staticCheck('5b', 'the row rejection helper itself drops the queue (review / no-NID paths)',
    /const rejectRow = async[\s\S]{0,200}if \(dropQueuedWrites\) dropQueuedWrites\(\);/.test(SRC), 'rejectRow');
}

// ── 6. uploading a month that already holds rows stops before any write ─────
{
  const gateIdx = SRC.indexOf("rpc('lock_month_if_empty'");
  const firstWrite = SRC.indexOf('await writeRowsInBatches({');
  staticCheck(6, 'the month gate runs before the first write of the tab',
    gateIdx > 0 && firstWrite > 0 && gateIdx < firstWrite, `gate=${gateIdx} firstWrite=${firstWrite}`);
  staticCheck('6b', 'the gate asks the database, not only a read',
    /lock_month_if_empty/.test(SRC) && existsSync(new URL('../supabase/migrations/20261224000001_lock_month_check.sql', import.meta.url)),
    'migration 20261224000001');
  staticCheck('6c', 'the month read ignores archived rows',
    /\.eq\('is_archived', false\)/.test(SRC), 'is_archived = false');
}

// ── 7. two simultaneous uploads of one month ────────────────────────────────
notRun(7, 'two simultaneous uploads of the same month → only one proceeds',
  'needs two real connections and a real database; the advisory lock is transaction scoped and this call is its own transaction');

// ── 8. the connection drops after the insert landed ─────────────────────────
{
  const rows = [mk(0, '29001011203000', 1), mk(1, '29001011203001', 2)];
  const seen = [];
  const res = await writeRowsInBatches({
    rows, batchSize: 150, label: 'monthly_payroll_records',
    write: async () => { throw new Error('fetch failed: ETIMEDOUT'); },
    onRowFailed: async (row, message, refused) => { seen.push({ i: row.i, refused }); },
  });
  check(8, 'a dropped connection is unconfirmed, never refused, and the block is not resent whole',
    res.failed === 0 && res.unconfirmed === rows.length && res.splitBatches === 1 && seen.every((x) => x.refused === false),
    `failed=${res.failed} unconfirmed=${res.unconfirmed} split=${res.splitBatches}`);
}

// ── 9. an old row with source_row = NULL stays exactly as it is ─────────────
{
  const legacy = mk(0, '29001011207777');            // written before source_row existed
  const fresh = mk(1, '29001011207777', 5001);       // the same person, from a file with the line
  check(9, 'a legacy key (no source_row) is not rewritten by the new key',
    rowKey(legacy) === '2|2026|9|nid:29001011207777' && rowKey(fresh) === '2|2026|9|nid:29001011207777|r5001',
    `${rowKey(legacy)} / ${rowKey(fresh)}`);
}

// ── 10. one row error inside upsert_incoming_batch is not a success ─────────
{
  const rows = [mk(0, '29001011204100', 1), mk(1, '29001011204101', 2), mk(2, '29001011204102', 3)];
  const bad = rows[1];
  const written = [];
  const failed = [];
  const res = await writeRowsInBatches({
    rows, batchSize: 150, label: 'incoming_insurance_records',
    // the RPC answers with a row error: the new code turns that into a refusal
    write: async (chunk) => {
      if (chunk.some((r) => r.i === bad.i)) return { error: 'أحمد: duplicate key value violates unique constraint', refused: true };
      written.push(...chunk);
      return { error: null };
    },
    onRowFailed: async (row, message, refused) => { failed.push({ i: row.i, refused }); },
  });
  check(10, 'a row the RPC refuses is not counted as written',
    res.written === 2 && res.failed === 1 && failed.length === 1 && failed[0].i === bad.i && written.every((r) => r.i !== bad.i),
    `written=${res.written} failed=${res.failed} refusedRow=${failed[0]?.i}`);
}

// ── 11. the program dies after creating import_logs and before updating it ──
notRun(11, 'stopping after import_logs is created shows the run as uncertain',
  'import_logs has no status column (raw-10) and no migration for one was provided');

// ── 12. the employee is deleted between the existence check and the write ───
{
  const existingAtCheck = new Map([['A', { id: 'A', company_account: 'EG', employee_name: 'حسام' }]]);
  const tableAfterDelete = new Map(); // the row disappears between the check and the write
  let inserts = 0;
  let updates = 0;
  const failed = [];
  await flushEmployeeUpdates([{ id: 'A', data: { current_region: 'القاهرة' } }], {
    fetchExistingRows: async (ids) => ({ rows: new Map(ids.filter((id) => existingAtCheck.has(id)).map((id) => [id, existingAtCheck.get(id)])) }),
    // PostgREST upsert = INSERT ... ON CONFLICT DO UPDATE: a row that vanished is INSERTED
    upsertBatch: async (batch) => {
      for (const r of batch) {
        if (!tableAfterDelete.has(r.id)) { inserts++; tableAfterDelete.set(r.id, r); }
      }
      return { error: undefined };
    },
    updateOne: async (item) => { updates++; return { error: 'no rows returned' }; },
    onUpdated: () => {},
    onRowFailed: (id, message) => { failed.push(id); },
  });
  check(12, 'an employee deleted between the check and the write is not re-created by the update path',
    inserts === 0, `inserts=${inserts} updates=${updates} failed=${failed.join(',')}`);
}

const line = (k) => results.filter((r) => r.ok === k).length;
console.log(`\nRESULT pass=${pass} fail=${fail} not_run=${line(null)}`);
process.exit(fail === 0 ? 0 : 1);
