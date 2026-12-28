/**
 * The batch-commit guards (2026-12-28 review: m4, هـ1, هـ2) and the two counters.
 *
 * Built on the same in-process PGlite database as the other checks: the migrations
 * on this branch, plus /tmp/identity_boot.sql for the identity tables that live in
 * production but are not in any migration here.
 *
 *   node tests/import-batch/guards.mjs
 */
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'fs';

const db = await PGlite.create();
const q = async (s) => db.exec(s);
let pass = 0, fail = 0;
const check = (n, c, x = '') => { console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${x ? '  (' + x + ')' : ''}`); c ? pass++ : fail++; };

for (const st of ['create role anon', 'create role authenticated', 'create role service_role', 'create schema if not exists auth']) {
  try { await q(st); } catch {}
}

const dir = 'supabase/migrations/';
for (const f of readdirSync(dir).filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql')).sort()) {
  if (f.startsWith('20261227') || f.startsWith('20261228') || f.startsWith('20261128000005')) continue;
  try { await q(readFileSync(dir + f, 'utf8')); } catch {}
}
await q(readFileSync('/tmp/identity_boot.sql', 'utf8'));
for (const f of [
  '20261227000001_import_lifecycle.sql',
  '20261227000002_commit_import_batch.sql',
  '20261227000003_import_plan_columns.sql',
  '20261227000004_commit_import_batch_v2.sql',
  '20261228000001_import_refs_in_ops.sql',
  '20261228000002_import_batch_semantics.sql',
  '20261228000003_import_snapshot_versions.sql',
  '20261228000004_monthly_record_source_history.sql',
  '20261228000005_tab_identity.sql',
  '20261228000006_remove_legacy_commit_import_batch.sql',
  '20261228000007_import_batch_guards.sql',
]) await q(readFileSync(dir + f, 'utf8'));

await q("insert into public.company_accounts (account_code, account_name) values ('GA','Gas A'), ('GB','Gas B')");
const acctA = (await db.query("select id from public.company_accounts where account_code='GA'")).rows[0].id;
const acctB = (await db.query("select id from public.company_accounts where account_code='GB'")).rows[0].id;

let seq = 0;
async function newRun(total, account = acctA, sheetName = null) {
  seq++;
  const log = (await db.query(
    "insert into public.import_logs (source_type, file_name, account_id, sheet_name, status) values ('payroll','g.xlsx',$1,$2,'pending') returning id",
    [account, sheetName ?? 'S' + seq],
  )).rows[0].id;
  const job = (await db.query(
    "insert into public.import_jobs (file_name,storage_path,file_sha256,account_id,total_sheets) values ($1,'p',$2,$3,1) returning id",
    ['g' + seq, 'a'.repeat(64), account],
  )).rows[0].id;
  const run = (await db.query(
    "insert into public.import_sheet_runs (job_id,import_log_id,sheet_name,sheet_index,total_rows) values ($1,$2,$3,0,$4) returning *",
    [job, log, sheetName ?? 'S' + seq, total],
  )).rows[0];
  const file = (await db.query(
    "insert into exact_sheets.src_file (account_code,workbook_name,drive_file_id) values ($1,$2,$3) returning id",
    ['A' + seq, 'w' + seq, 'app:' + seq],
  )).rows[0].id;
  const tab = (await db.query(
    "insert into exact_sheets.src_tab (file_id,tab_name,source_tab_key,header_row,ncols,sheet_run_id) values ($1,$2,exact_sheets.tab_key_for($2),1,3,$3) returning id",
    [file, 'S' + seq, run.id],
  )).rows[0].id;
  return { job, run, tab, log };
}

/** A plan that stores `count` source rows starting at `start`, and writes nothing else. */
function rowsPlan(tab, start, count, counts) {
  const operations = [];
  for (let i = 0; i < count; i++) {
    operations.push({
      op: 'source_row.store',
      ref: 's' + i,
      tab_id: tab,
      row_number: start + i + 2,
      source_row_index: start + i,
      cells: ['a', 'b', 'c'],
    });
  }
  return counts ? { operations, counts } : { operations };
}

const claim = async (id, t) => (await db.query('select * from public.claim_import_sheet($1,$2,240)', [id, t])).rows;
const commit = async (id, t, b, s, e, p) =>
  (await db.query('select * from public.commit_import_batch($1,$2,$3,$4,$5,$6)', [id, t, b, s, e, p])).rows[0];
const count = async (t, w = '') => (await db.query(`select count(*) c from ${t} ${w || ''}`)).rows[0].c;

// ---------------------------------------------------------------------------
// G1: three consecutive batches tile the sheet with no gap and no overlap.
// ---------------------------------------------------------------------------
try {
  const { run, tab } = await newRun(1000);
  const seen = [];
  for (const [s, e] of [[0, 400], [400, 800], [800, 1000]]) {
    const t = crypto.randomUUID();
    await claim(run.id, t);
    const r = await commit(run.id, t, crypto.randomUUID(), s, e, rowsPlan(tab, s, e - s));
    seen.push({ start: s, end: e, cumulative: Number(r.rows_read), next_row: Number(r.next_row), last: Number(r.last_committed_row) });
  }
  const stored = (await db.query(
    `select count(*) c, count(distinct source_row_index) d, min(source_row_index) lo, max(source_row_index) hi from exact_sheets.src_row where tab_id=$1`,
    [tab],
  )).rows[0];
  // rows_read on the returned sheet run is cumulative, so the per-batch count is the delta.
  let prev = 0;
  const perBatch = seen.map((b) => { const d = b.cumulative - prev; prev = b.cumulative; return d; });
  check('G1: every batch read exactly its window, not one row more',
    perBatch.every((d, i) => d === seen[i].end - seen[i].start), JSON.stringify(perBatch));
  check('G1: the cursor advances by the window, exclusive end',
    seen.map((b) => b.next_row).join(',') === '400,800,1000' && seen.map((b) => b.last).join(',') === '399,799,999',
    seen.map((b) => `${b.next_row}/${b.last}`).join(' '));
  check('G1: the three batches cover 0..999 with no gap and no duplicate',
    Number(stored.c) === 1000 && Number(stored.d) === 1000 && Number(stored.lo) === 0 && Number(stored.hi) === 999,
    `rows=${stored.c} distinct=${stored.d} ${stored.lo}..${stored.hi}`);
  const after = (await db.query('select * from public.import_sheet_runs where id=$1', [run.id])).rows[0];
  check('G1: the sheet finished completed with every row read',
    after.status === 'completed' && Number(after.rows_read) === 1000,
    `${after.status} read=${after.rows_read}`);
} catch (e) { check('G1: three batches', false, e.message.slice(0, 120)); }

// ---------------------------------------------------------------------------
// G2: blank rows are scanned, skipped, counted in write_summary and not read.
// ---------------------------------------------------------------------------
try {
  const { run, tab } = await newRun(400);
  const t = crypto.randomUUID();
  await claim(run.id, t);
  const r = await commit(run.id, t, crypto.randomUUID(), 0, 400, rowsPlan(tab, 0, 395, { rows_scanned: 400, blank_rows_skipped: 5 }));
  const batch = (await db.query('select * from public.import_batch_runs order by created_at desc limit 1')).rows[0] ?? null;
  const sheet = (await db.query('select * from public.import_sheet_runs where id=$1', [run.id])).rows[0];
  check('G2: rows_read excludes the blank rows', Number(r.rows_read) === 395, `rows_read=${r.rows_read}`);
  check('G2: the scan counters live in write_summary, not in new columns',
    batch && Number(batch.write_summary?.rows_scanned) === 400 && Number(batch.write_summary?.blank_rows_skipped) === 5,
    JSON.stringify(batch?.write_summary ?? null));
  check('G2: the existing counter constraint still holds',
    Number(sheet.rows_accepted) + Number(sheet.rows_rejected) + Number(sheet.rows_unconfirmed) <= Number(sheet.rows_read),
    `accepted=${sheet.rows_accepted} rejected=${sheet.rows_rejected} unconfirmed=${sheet.rows_unconfirmed} read=${sheet.rows_read}`);
  check('G2: the cursor still advances by the whole window', Number(sheet.next_row) === 400, `next_row=${sheet.next_row}`);
} catch (e) { check('G2: blank rows', false, e.message.slice(0, 120)); }

// ---------------------------------------------------------------------------
// G3: a row at p_end_row belongs to the next batch and is refused here.
// ---------------------------------------------------------------------------
try {
  const { run, tab } = await newRun(800);
  const t = crypto.randomUUID();
  await claim(run.id, t);
  let msg = '';
  try {
    // one row too far: index 400 is the first row of the next window
    await commit(run.id, t, crypto.randomUUID(), 0, 400, rowsPlan(tab, 399, 2));
  } catch (e) { msg = e.message; }
  check('G3: an operation at the exclusive end is refused', /outside the batch window/.test(msg), msg.slice(0, 80));
  const stored = await count('exact_sheets.src_row', `where tab_id=${tab}`);
  check('G3: the refused batch wrote nothing', Number(stored) === 0, `rows=${stored}`);
} catch (e) { check('G3: exclusive boundary', false, e.message.slice(0, 120)); }

// ---------------------------------------------------------------------------
// G4: a sheet that finishes with reviews ends as partial, never running.
// ---------------------------------------------------------------------------
try {
  const { run, tab, log } = await newRun(1);
  const t = crypto.randomUUID();
  await claim(run.id, t);
  const plan = {
    operations: [
      { op: 'source_row.store', ref: 's1', tab_id: tab, row_number: 2, source_row_index: 0, cells: ['a'] },
      { op: 'review.enqueue', source_row_ref: 's1', reason: 'nid_unknown', detail: 'x' },
    ],
  };
  await commit(run.id, t, crypto.randomUUID(), 0, 1, plan);
  const sheet = (await db.query('select * from public.import_sheet_runs where id=$1', [run.id])).rows[0];
  const lg = (await db.query('select * from public.import_logs where id=$1', [log])).rows[0];
  check('G4: the sheet finished with errors', sheet.status === 'completed_with_errors', sheet.status);
  check('G4: the import log says partial, not running', lg.status === 'partial', lg.status);
} catch (e) { check('G4: log status', false, e.message.slice(0, 120)); }

// ---------------------------------------------------------------------------
// G5: the same tab name in two companies updates only its own definition.
// ---------------------------------------------------------------------------
try {
  await q(`insert into public.dynamic_sheets (sheet_name, display_name, account_id, total_records_imported, column_definitions, matching_keys) values ('Database','Database A',${acctA},0,'[]'::jsonb,'{}')`);
  await q(`insert into public.dynamic_sheets (sheet_name, display_name, account_id, total_records_imported, column_definitions, matching_keys) values ('Database','Database B',${acctB},0,'[]'::jsonb,'{}')`);
  const { run, tab } = await newRun(2, acctA, 'Database');
  const t = crypto.randomUUID();
  await claim(run.id, t);
  // Two rows that each produce a destination record: accepted means "wrote a record",
  // so a plan of bare source rows would (correctly) add nothing to the definition.
  const plan = {
    operations: [0, 1].flatMap((i) => ([
      { op: 'source_row.store', ref: `s${i}`, tab_id: tab, row_number: i + 2, source_row_index: i, cells: ['a'] },
      { op: 'payroll.upsert', period_year: 2026, period_month: 9, account_id: acctA,
        employee_code: `D${i}`, employee_name: 'x', source_row: i + 2, source_type: 'monthly_payroll',
        source_row_ref: `s${i}` },
    ])),
  };
  await commit(run.id, t, crypto.randomUUID(), 0, 2, plan);
  const a = (await db.query(`select total_records_imported from public.dynamic_sheets where account_id=$1 and sheet_name='Database'`, [acctA])).rows[0];
  const b = (await db.query(`select total_records_imported from public.dynamic_sheets where account_id=$1 and sheet_name='Database'`, [acctB])).rows[0];
  check('G5: the company that imported is the only one updated',
    Number(a.total_records_imported) === 2 && Number(b.total_records_imported) === 0,
    `A=${a.total_records_imported} B=${b.total_records_imported}`);
} catch (e) { check('G5: dynamic_sheets isolation', false, e.message.slice(0, 120)); }

// ---------------------------------------------------------------------------
// G6: two definitions with one name in one company cannot exist at all.
// ---------------------------------------------------------------------------
try {
  const idx = (await db.query(
    `select indexdef from pg_indexes where tablename='dynamic_sheets' and indexname='idx_dynamic_sheets_account_name'`,
  )).rows[0];
  check('G6: the database itself forbids two definitions per company and name',
    Boolean(idx) && /UNIQUE/i.test(idx.indexdef) && /account_id/.test(idx.indexdef), idx ? idx.indexdef.slice(0, 90) : 'missing');

  let msg = '';
  try {
    await q(`insert into public.dynamic_sheets (sheet_name, display_name, account_id, total_records_imported, column_definitions, matching_keys) values ('Ambiguous','Amb 1',${acctB},0,'[]'::jsonb,'{}')`);
    await q(`insert into public.dynamic_sheets (sheet_name, display_name, account_id, total_records_imported, column_definitions, matching_keys) values ('Ambiguous','Amb 2',${acctB},0,'[]'::jsonb,'{}')`);
  } catch (e) { msg = e.message; }
  check('G6: the second definition is refused by the constraint', /duplicate key|unique/i.test(msg), msg.slice(0, 80));
} catch (e) { check('G6: unique definition', false, e.message.slice(0, 120)); }

// ---------------------------------------------------------------------------
// G7: the down migration restores the previous function exactly.
// ---------------------------------------------------------------------------
try {
  const before = (await db.query(`select prosrc from pg_proc where proname='commit_import_batch'`)).rows[0].prosrc;
  await q(readFileSync(dir + '20261228000007_import_batch_guards.down.sql', 'utf8'));
  const after = (await db.query(`select prosrc from pg_proc where proname='commit_import_batch'`)).rows[0].prosrc;
  check('G7: down puts the previous function body back', before !== after && !/rows_scanned/.test(after), `changed=${before !== after}`);
  await q(readFileSync(dir + '20261228000007_import_batch_guards.sql', 'utf8'));
  const again = (await db.query(`select prosrc from pg_proc where proname='commit_import_batch'`)).rows[0].prosrc;
  const fns = (await db.query(`select count(*) c from pg_proc where proname='commit_import_batch'`)).rows[0];
  check('G7: up again restores the guarded function', again === before && Number(fns.c) >= 1, `functions=${fns.c}`);
} catch (e) { check('G7: down/up', false, e.message.slice(0, 120)); }

// ---------------------------------------------------------------------------
// G8: only the 6-argument commit_import_batch is left.
// ---------------------------------------------------------------------------
try {
  const fns = (await db.query(
    `select p.oid::regprocedure::text sig, p.prosecdef from pg_proc p join pg_namespace n on n.oid=p.pronamespace
     where n.nspname='public' and p.proname='commit_import_batch' order by 1`,
  )).rows;
  check('G8: the legacy 8-argument overload is gone', fns.length === 1, fns.map((f) => f.sig).join(' | '));
  check('G8: the surviving one is the 6-argument function', /^commit_import_batch\(uuid,uuid,uuid,integer,integer,jsonb\)$/.test(fns[0]?.sig ?? ''), fns[0]?.sig ?? 'none');
} catch (e) { check('G8: single overload', false, e.message.slice(0, 120)); }

// ---------------------------------------------------------------------------
// G9: a link that already names a person is never rewritten.
// ---------------------------------------------------------------------------
try {
  const { run, tab } = await newRun(2);
  const person = (await db.query('insert into public.persons default values returning id')).rows[0].id;
  const t = crypto.randomUUID();
  await claim(run.id, t);
  const first = {
    operations: [
      { op: 'source_row.store', ref: 's1', tab_id: tab, row_number: 2, source_row_index: 0, cells: ['a'] },
      { op: 'link.store', source_row_ref: 's1', basis: 'nid_current', nid_seen: '29001019999991', person_id: person },
    ],
  };
  await commit(run.id, t, crypto.randomUUID(), 0, 1, first);
  const before = (await db.query('select * from exact_sheets.row_link')).rows[0];
  // A later batch tries to point the same row at no person: the link must keep its person.
  const t2 = crypto.randomUUID();
  await claim(run.id, t2);
  const second = {
    operations: [
      { op: 'source_row.store', ref: 's1', tab_id: tab, row_number: 2, source_row_index: 0, cells: ['a'] },
      { op: 'link.store', source_row_ref: 's1', basis: 'nid_current', nid_seen: '29001019999991', person_id: null },
    ],
  };
  let msg = '';
  try { await commit(run.id, t2, crypto.randomUUID(), 1, 2, second); } catch (e) { msg = e.message; }
  const after = (await db.query('select * from exact_sheets.row_link')).rows[0];
  check('G9: a link that names a person keeps it', after.person_id === before.person_id, `before=${before.person_id} after=${after.person_id} ${msg.slice(0, 40)}`);
} catch (e) { check('G9: link protection', false, e.message.slice(0, 120)); }

// ---------------------------------------------------------------------------
// G10: the first review entry for a row wins; a second one does not replace it.
// ---------------------------------------------------------------------------
try {
  const { run, tab } = await newRun(1);
  const t = crypto.randomUUID();
  await claim(run.id, t);
  // The same row is queued twice in one plan — the shape a retry or a repeated row takes.
  const plan = {
    operations: [
      { op: 'source_row.store', ref: 's1', tab_id: tab, row_number: 2, source_row_index: 0, cells: ['a'] },
      { op: 'review.enqueue', source_row_ref: 's1', reason: 'nid_unknown', detail: 'first decision' },
      { op: 'review.enqueue', source_row_ref: 's1', reason: 'nid_invalid_format', detail: 'second opinion' },
    ],
  };
  await commit(run.id, t, crypto.randomUUID(), 0, 1, plan);
  const rows = (await db.query('select * from exact_sheets.review_queue where run_id=$1', [run.id])).rows;
  check('G10: the first review decision survives', rows.length === 1 && rows[0].reason === 'nid_unknown' && rows[0].detail === 'first decision',
    rows.map((r) => `${r.reason}/${r.detail}`).join(' | '));
} catch (e) { check('G10: review protection', false, e.message.slice(0, 120)); }

// ---------------------------------------------------------------------------
// G11: a stored row with no destination record and no review is counted, not lost.
// ---------------------------------------------------------------------------
try {
  const { run, tab } = await newRun(3);
  const t = crypto.randomUUID();
  await claim(run.id, t);
  const plan = {
    operations: [
      { op: 'source_row.store', ref: 's0', tab_id: tab, row_number: 2, source_row_index: 0, cells: ['a'] },
      { op: 'source_row.store', ref: 's1', tab_id: tab, row_number: 3, source_row_index: 1, cells: ['b'] },
      { op: 'review.enqueue', source_row_ref: 's1', reason: 'nid_unknown', detail: 'x' },
      { op: 'source_row.store', ref: 's2', tab_id: tab, row_number: 4, source_row_index: 2, cells: ['c'] },
      { op: 'payroll.upsert', period_year: 2026, period_month: 9, account_id: acctA, employee_code: 'G11',
        employee_name: 'x', source_row: 4, source_type: 'monthly_payroll', source_row_ref: 's2' },
    ],
  };
  await commit(run.id, t, crypto.randomUUID(), 0, 3, plan);
  const batch = (await db.query('select * from public.import_batch_runs order by created_at desc limit 1')).rows[0];
  const sheet = (await db.query('select * from public.import_sheet_runs where id=$1', [run.id])).rows[0];
  check('G11: accepted counts the rows that wrote a record', Number(batch.rows_accepted) === 1, `accepted=${batch.rows_accepted}`);
  check('G11: the row with neither a record nor a review is counted as a defect',
    Number(batch.write_summary?.rows_without_result) === 1, JSON.stringify(batch.write_summary));
  check('G11: the sheet keeps the same accepted definition', Number(sheet.rows_accepted) === 1, `sheet_accepted=${sheet.rows_accepted}`);
} catch (e) { check('G11: result per row', false, e.message.slice(0, 120)); }

console.log(`\nRESULT pass=${pass} fail=${fail}`);
process.exit(fail ? 1 : 0);
