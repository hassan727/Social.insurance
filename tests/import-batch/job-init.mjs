/**
 * Job initialisation and the mapping's uniqueness (20261228000008).
 *
 *   node tests/import-batch/job-init.mjs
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
  '20261228000008_import_job_init.sql',
]) await q(readFileSync(dir + f, 'utf8'));

await q("insert into public.company_accounts (account_code, account_name) values ('ZQ','Egypt Gas')");
const acct = (await db.query("select id from public.company_accounts where account_code='ZQ'")).rows[0].id;
const count = async (t, w = '') => (await db.query(`select count(*) c from ${t} ${w || ''}`)).rows[0].c;

const job = {
  file_name: 'غاز - منقحة.xlsx',
  storage_path: 'uploads/x.xlsx',
  file_sha256: 'a'.repeat(64),
  account_id: acct,
  account_code: 'EG',
  drive_file_id: 'app:EG:غاز',
  period_year: 2026,
  period_month: 9,
  selected_sheets: ['Social.insurance', 'Bank ACC.'],
  approvals: {},
};
const sheets = [
  { sheet_name: 'Social.insurance', source_type: 'monthly_insurance', total_rows: 5301, header_row: 1, ncols: 21 },
  { sheet_name: 'Bank ACC.', source_type: 'monthly_payroll', total_rows: 4461, header_row: 1, ncols: 10 },
];

// ---------------------------------------------------------------------------
// J1: one call builds the whole job, and it is runnable afterwards.
// ---------------------------------------------------------------------------
try {
  const created = (await db.query('select * from public.create_import_job($1,$2)', [job, sheets])).rows[0];
  check('J1: the job is created in processing, not initialising', created.status === 'processing', created.status);
  check('J1: it records the sheet count', Number(created.total_sheets) === 2, `total_sheets=${created.total_sheets}`);
  const runs = (await db.query('select * from public.import_sheet_runs where job_id=$1 order by sheet_index', [created.id])).rows;
  check('J1: one sheet run per selected sheet', runs.length === 2, `runs=${runs.length}`);
  check('J1: each run carries its own source type',
    runs.map((r) => r.source_type).join(',') === 'monthly_insurance,monthly_payroll',
    runs.map((r) => r.source_type).join(','));
  check('J1: each run has its own log', runs.every((r) => r.import_log_id) && new Set(runs.map((r) => r.import_log_id)).size === 2);
  check('J1: each run has a tab snapshot with its key',
    runs.every((r) => r.sheet_name) &&
    (await db.query('select count(*) c from exact_sheets.src_tab where sheet_run_id = ANY($1::uuid[])', [runs.map((r) => r.id)])).rows[0].c === 2);
  const tabs = (await db.query('select tab_name, source_tab_key, exact_sheets.tab_key_for(tab_name) expected from exact_sheets.src_tab order by tab_name')).rows;
  check('J1: the tab keys are the ones the names produce',
    tabs.length === 2 && tabs.every((t) => t.source_tab_key === t.expected),
    tabs.map((t) => `${t.tab_name}=${String(t.source_tab_key).slice(0, 12)}…`).join(' | '));
} catch (e) { check('J1: create_import_job', false, e.message.slice(0, 140)); }

// ---------------------------------------------------------------------------
// J2: a sheet with no type refuses the whole job — nothing is left behind.
// ---------------------------------------------------------------------------
try {
  const before = {
    jobs: await count('public.import_jobs'),
    logs: await count('public.import_logs'),
    runs: await count('public.import_sheet_runs'),
    tabs: await count('exact_sheets.src_tab'),
  };
  let msg = '';
  try {
    await db.query('select * from public.create_import_job($1,$2)', [
      { ...job, file_name: 'bad.xlsx', drive_file_id: 'app:EG:bad' },
      [{ sheet_name: 'Database', source_type: 'monthly_payroll', total_rows: 10, header_row: 1, ncols: 3 },
       { sheet_name: 'Requests', total_rows: 10, header_row: 1, ncols: 3 }],
    ]);
  } catch (e) { msg = e.message; }
  const after = {
    jobs: await count('public.import_jobs'),
    logs: await count('public.import_logs'),
    runs: await count('public.import_sheet_runs'),
    tabs: await count('exact_sheets.src_tab'),
  };
  check('J2: a sheet without a source type refuses the job', /no source_type/.test(msg), msg.slice(0, 80));
  check('J2: the refused job left nothing behind', JSON.stringify(before) === JSON.stringify(after),
    `before=${JSON.stringify(before)} after=${JSON.stringify(after)}`);
} catch (e) { check('J2: atomic refusal', false, e.message.slice(0, 140)); }

// ---------------------------------------------------------------------------
// J3: the mapping pair is unique — the race the review named cannot land twice.
// ---------------------------------------------------------------------------
try {
  const person = (await db.query("insert into public.persons default values returning id")).rows[0].id;
  const account = (await db.query(
    `insert into public.employee_accounts (person_id, account_id, operating_no, operating_assigned_at)
     values ($1,$2,'X-1',now()) returning id`, [person, acct])).rows[0].id;
  await q(`insert into public.legacy_employee_mapping (legacy_employee_id, employee_account_id, person_id, mapping_status, mapped_at)
           values (gen_random_uuid(), '${account}', '${person}', 'mapped', now())`);
  let msg = '';
  try {
    await q(`insert into public.legacy_employee_mapping (legacy_employee_id, employee_account_id, person_id, mapping_status, mapped_at)
             values (gen_random_uuid(), '${account}', '${person}', 'mapped', now())`);
  } catch (e) { msg = e.message; }
  check('J3: a second mapping for the same account and person is refused by the constraint',
    /legacy_mapping_account_person_key/.test(msg), msg.slice(0, 90));
} catch (e) { check('J3: unique pair', false, e.message.slice(0, 140)); }

// ---------------------------------------------------------------------------
// J4: data that already violates the pair stops the migration with a clear message.
// ---------------------------------------------------------------------------
try {
  await q(readFileSync(dir + '20261228000008_import_job_init.down.sql', 'utf8'));
  const person = (await db.query("insert into public.persons default values returning id")).rows[0].id;
  const account = (await db.query(
    `insert into public.employee_accounts (person_id, account_id, operating_no, operating_assigned_at)
     values ($1,$2,'X-2',now()) returning id`, [person, acct])).rows[0].id;
  await q(`insert into public.legacy_employee_mapping (legacy_employee_id, employee_account_id, person_id, mapping_status, mapped_at)
           values (gen_random_uuid(), '${account}', '${person}', 'mapped', now())`);
  await q(`insert into public.legacy_employee_mapping (legacy_employee_id, employee_account_id, person_id, mapping_status, mapped_at)
           values (gen_random_uuid(), '${account}', '${person}', 'mapped', now())`);
  let msg = '';
  try { await q(readFileSync(dir + '20261228000008_import_job_init.sql', 'utf8')); } catch (e) { msg = e.message; }
  check('J4: duplicates already in the table stop the migration with a countable message',
    /pairs recorded twice/.test(msg), msg.slice(0, 90));
} catch (e) { check('J4: duplicate pre-check', false, e.message.slice(0, 140)); }

console.log(`\nRESULT pass=${pass} fail=${fail}`);
process.exit(fail ? 1 : 0);
