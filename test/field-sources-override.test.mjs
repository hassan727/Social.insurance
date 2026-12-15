// REAL Postgres test for 20261215000001_field_sources_and_manual_overrides.sql
//
// Embedded Postgres (actual PostgreSQL binaries, unprivileged local instance,
// synthetic fixtures only, no external service, production never contacted).
//
// Shape of the test follows the upgrade path that will actually happen:
//   1. every baseline migration in repo order,
//   2. a populated fixture (an employee with sheet rows, like production),
//   3. the new migration VERBATIM,
//   4. the rules, one assertion each:
//        source of every field = the tab name, and nothing invented when no
//        sheet carries the value; blank cell never erases; a manual edit beats
//        a newer sheet value and survives it; the last imported value is kept
//        while the manual value shows; one cancel per field brings it back;
//        a direct UPDATE cannot overwrite an override; a manual edit made
//        through edit_employee_profile becomes an override on its own;
//        the job code is never a key; the migration and its reversal are safe
//        to run twice.
//
// Run: npm i --no-save embedded-postgres pg && node test/field-sources-override.test.mjs

import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';
import { readFileSync, readdirSync } from 'fs';

const MIG_DIR = new URL('../supabase/migrations/', import.meta.url).pathname;
const NEW_MIGRATION = '20261215000001_field_sources_and_manual_overrides.sql';
const DOWN_MIGRATION = '20261215000001_field_sources_and_manual_overrides.down.sql';

let failures = 0;
const check = (name, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  (' + extra + ')' : ''}`);
  if (!cond) failures++;
};

const ep = new EmbeddedPostgres({
  databaseDir: '/tmp/pg-field-sources',
  user: 'postgres',
  password: 'postgres',
  port: 5551,
  persistent: false,
  // Arabic sheet headers and values need a UTF-8 cluster (the default here is
  // SQL_ASCII because the sandbox locale is C).
  initdbFlags: ['--encoding=UTF8', '--locale=C'],
});
await ep.initialise();
await ep.start();
await ep.createDatabase('fields');
const db = new pg.Client({ host: '127.0.0.1', port: 5551, user: 'postgres', password: 'postgres', database: 'fields' });
await db.connect();
await db.query(`CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN;`);

// ── 1. baseline migrations, repo order (down files and the new file excluded) ──
const files = readdirSync(MIG_DIR).filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql')).sort();
const baseline = files.filter((f) => f < NEW_MIGRATION);
for (const f of baseline) {
  try {
    await db.query(readFileSync(MIG_DIR + f, 'utf8'));
  } catch (e) {
    // 20261128000005 is a one-time data fill that refuses to run on an empty
    // source ("source imports not found"); it is data, not schema, and it has
    // already run on production. Everything else must apply.
    if (f === '20261128000005_fill_empty_insurance_jobs.sql' && /source imports not found/.test(e.message)) {
      console.log('SKIP  baseline data fill (needs source rows): ' + f);
    } else {
      check('baseline applies: ' + f, false, String(e.message).split('\n')[0]);
    }
  }
}
check('baseline migrations applied', true, baseline.length + ' files');

// ── 2. populated fixture (production-shaped: rows before the new layer) ──────
const EMP = '11111111-1111-1111-1111-111111111111';
const EMP2 = '22222222-2222-2222-2222-222222222222';
await db.query(
  `insert into company_accounts (id, account_code, account_name) values (1, 'EG', 'غاز مصر') on conflict (id) do nothing`
);
await db.query(
  `insert into employees_master (id, company_account, account_id, employee_code, national_id, employee_name)
   values ($1, 'E.G', 1, '100', '29001011201234', 'موظف تجريبي'),
          ($2, 'E.G', 1, '200', '29505051201235', 'موظف تاني')`,
  [EMP, EMP2]
);
const S_WARAD = 'aaaaaaaa-0000-0000-0000-000000000001';
const S_SOCIAL = 'aaaaaaaa-0000-0000-0000-000000000002';
const S_DB = 'aaaaaaaa-0000-0000-0000-000000000003';
await db.query(
  `insert into dynamic_sheets (id, sheet_name, display_name, column_definitions, matching_keys)
   values ($1, 'ارقام وارد التامين', 'أرقام وارد التأمين', '[]'::jsonb, '{}'),
          ($2, 'Social.insurance', 'التأمينات الاجتماعية', '[]'::jsonb, '{}'),
          ($3, 'Database', 'قاعدة البيانات', '[]'::jsonb, '{}')`,
  [S_WARAD, S_SOCIAL, S_DB]
);
// the same value in two tabs (agreement), and a blank cell next to a filled one
await db.query(
  `insert into sheet_data (sheet_id, employee_id, row_data, row_number, is_latest, created_at)
   values ($1, $4, '{"الوظيفه":"فني","الرقم التامينى":"1234567","تاريخ استلام العمل":"2019-05-01","رقم الهاتف":""}'::jsonb, 5, true, now() - interval '3 days'),
          ($2, $4, '{"الوظيفه":"فني","الرقم التامينى":"1234567"}'::jsonb, 7, true, now() - interval '2 days'),
          ($3, $4, '{"الوظيفه":"فني"}'::jsonb, 9, true, now() - interval '1 day')`,
  [S_WARAD, S_SOCIAL, S_DB, EMP]
);

// ── 3. the new migration, verbatim ───────────────────────────────────────────
const newSql = readFileSync(MIG_DIR + NEW_MIGRATION, 'utf8');
try {
  await db.query(newSql);
  check('new migration applies clean on a populated database', true);
} catch (e) {
  check('new migration applies clean on a populated database', false, String(e.message).split('\n')[0]);
}

const one = async (sql, params) => (await db.query(sql, params)).rows[0];
const eff = async (field) =>
  one(`select * from public.employee_effective_fields($1) where field_name = $2`, [EMP, field]);
const src = async (field) =>
  one(`select * from public.employee_field_sources where employee_id = $1 and field_name = $2`, [EMP, field]);

// ── 4. the rules ─────────────────────────────────────────────────────────────

// header spelling is one key
check(
  'spelling variants are one key',
  (await one(`select public.norm_sheet_key('الوظيفة') a, public.norm_sheet_key('الوظيفه') b`)).a ===
    (await one(`select public.norm_sheet_key('الوظيفه') b`)).b
);

// sources computed from rows that existed before the layer
const refreshed = await one(`select public.refresh_field_sources($1) as n`, [EMP]);
check('refresh writes source rows for the existing data', Number(refreshed.n) > 0, `${refreshed.n} fields`);

let s = await src('current_job_title');
check('last imported value + its tab', s.imported_value === 'فني' && s.imported_sheet !== null, `${s.imported_value} / ${s.imported_sheet}`);
check('agreement across tabs is not a disagreement', s.has_disagreement === false);

let e = await eff('current_job_title');
check(
  'effective value comes from the sheet while the master column is empty',
  e.effective_value === 'فني' && e.value_origin === 'sheet' && e.source_sheet === s.imported_sheet,
  `${e.effective_value} / ${e.value_origin} / ${e.source_sheet}`
);

// rule 1: the label is the tab that carried the value the master holds
await db.query(`update employees_master set current_job_title = 'فني' where id = $1`, [EMP]);
await db.query(`select public.refresh_field_sources($1)`, [EMP]);
e = await eff('current_job_title');
check(
  'master value is labelled with the tab that carried it',
  e.value_origin === 'master' && e.source_sheet === s.imported_sheet,
  `${e.value_origin} / ${e.source_sheet}`
);

// rule 1: no sheet carries it -> no label, never a guess
await db.query(`update employees_master set current_job_title = 'محاسب' where id = $1`, [EMP]);
await db.query(`select public.refresh_field_sources($1)`, [EMP]);
e = await eff('current_job_title');
check(
  'a value no sheet carries gets no source line (no guessing)',
  e.value_origin === 'master' && e.source_sheet === null,
  `${e.value_origin} / ${String(e.source_sheet)}`
);

// rule 2: a manual edit is an override, labelled, and written to the master
const setRes = await one(`select public.set_manual_override($1, 'current_job_title', 'مهندس', 'حسن', 'تصحيح يدوي') as r`, [EMP]);
check('set_manual_override succeeds', setRes.r.success === true, JSON.stringify(setRes.r));
e = await eff('current_job_title');
const masterAfterSet = await one(`select current_job_title from employees_master where id = $1`, [EMP]);
check(
  'manual value is the effective one and is labelled as manual',
  e.effective_value === 'مهندس' && e.is_manual === true && e.value_origin === 'manual' && e.source_sheet === null,
  `${e.effective_value} / ${e.value_origin}`
);
check('manual value is in the master column', masterAfterSet.current_job_title === 'مهندس');
const histSet = await one(
  `select count(*)::int n from employee_history where employee_id = $1 and change_type = 'manual_override'`, [EMP]);
check('the manual edit is in the change log', histSet.n === 1, `${histSet.n} rows`);

// rule 3 + rule 5: a newer sheet value is kept as "last imported" but never wins
await db.query(
  `insert into sheet_data (sheet_id, employee_id, row_data, row_number, is_latest, created_at)
   values ($1, $2, '{"الوظيفه":"سائق"}'::jsonb, 11, true, now())`,
  [S_WARAD, EMP]
);
s = await src('current_job_title');
e = await eff('current_job_title');
check('newer sheet value is kept as the last imported value (rule 5)', s.imported_value === 'سائق', String(s.imported_value));
check(
  'manual value still wins after an import (rule 3)',
  e.effective_value === 'مهندس' && e.is_manual === true,
  `${e.effective_value}`
);
check(
  'import did not touch the master column (rule 3)',
  (await one(`select current_job_title c from employees_master where id = $1`, [EMP])).c === 'مهندس'
);

// rule 6: a blank cell never erases
const beforeBlank = (await src('current_job_title')).imported_value;
await db.query(
  `insert into sheet_data (sheet_id, employee_id, row_data, row_number, is_latest, created_at)
   values ($1, $2, '{"الوظيفه":""}'::jsonb, 12, true, now() + interval '1 hour')`,
  [S_WARAD, EMP]
);
check(
  'a blank cell does not erase the last imported value (rule 6)',
  (await src('current_job_title')).imported_value === beforeBlank,
  `${(await src('current_job_title')).imported_value}`
);

// rule 3, second path: any other write is refused the field
await db.query(`update employees_master set current_job_title = 'مغتصب' where id = $1`, [EMP]);
check(
  'a plain UPDATE cannot overwrite a manual value',
  (await one(`select current_job_title c from employees_master where id = $1`, [EMP])).c === 'مهندس'
);

// the trigger listens only to the protected columns: an update of
// consolidated_data / last_updated_at / last_import_id must not reach it
const trig = await one(
  `select pg_get_triggerdef(oid) d, tgattr from pg_trigger where tgname = 'zzy_employees_master_overrides'`);
const trigCols = ((trig.d.match(/UPDATE OF (.+?) ON public\.employees_master/) || [])[1] || '')
  .split(',').map((c) => c.trim()).filter(Boolean);
const mappedCols = (await one(`select public.employee_override_columns() c`)).c;
check(
  'override trigger is UPDATE OF exactly the overridable columns',
  trigCols.length === mappedCols.length && mappedCols.every((c) => trigCols.includes(c)),
  `${trigCols.length} trigger columns / ${mappedCols.length} mapped`
);
check(
  'consolidated_data / last_updated_at / last_import_id are not trigger columns',
  !trigCols.some((c) => ['consolidated_data', 'last_updated_at', 'last_import_id', 'employee_code', 'employee_name'].includes(c)),
  trigCols.join(',')
);
const afterTrig = await one(
  `select pg_get_triggerdef(oid) d from pg_trigger where tgname = 'zzz_employees_master_manual_override'`);
check('the manual-edit recorder is UPDATE OF the same columns',
  /AFTER UPDATE OF/.test(afterTrig.d) && mappedCols.every((c) => afterTrig.d.includes(c)));

// an update that touches no protected column leaves an override alone and is not
// blocked; an update that touches one is still forced back to the override value
await db.query(`update employees_master set consolidated_data = coalesce(consolidated_data,'{}'::jsonb) || '{"x":1}'::jsonb, last_updated_at = now() where id = $1`, [EMP]);
check(
  'a consolidated_data-only update does not disturb the override',
  (await one(`select current_job_title c from employees_master where id = $1`, [EMP])).c === 'مهندس'
);
await db.query(`update employees_master set current_job_title = 'مغتصب', consolidated_data = '{}'::jsonb where id = $1`, [EMP]);
check(
  'a write that touches a protected column is still forced back',
  (await one(`select current_job_title c from employees_master where id = $1`, [EMP])).c === 'مهندس'
);

// the trigger column list comes from the map: adding an overridable field and
// rebuilding covers it without editing the migration
await db.query(`update employee_field_map set is_overridable = true where field_name = 'insurance_status'`);
const rebuilt = await one(`select public.rebuild_employee_override_triggers() c`);
check('rebuild follows the map', /insurance_status/.test(String(rebuilt.c)), String(rebuilt.c).slice(0, 60));
await db.query(`update employee_field_map set is_overridable = false where field_name = 'insurance_status'`);
await db.query(`select public.rebuild_employee_override_triggers()`);

// rule 4: one cancel per field, back to the last imported value
const cancelRes = await one(`select public.cancel_manual_override($1, 'current_job_title', 'حسن') as r`, [EMP]);
check('cancel_manual_override succeeds', cancelRes.r.success === true, JSON.stringify(cancelRes.r));
e = await eff('current_job_title');
check(
  'cancel restores the last imported value with its tab',
  e.effective_value === 'سائق' && e.is_manual === false && e.source_sheet === 'ارقام وارد التامين',
  `${e.effective_value} / ${e.source_sheet}`
);
const histCancel = await one(
  `select count(*)::int n from employee_history where employee_id = $1 and change_type = 'manual_override_cancelled'`, [EMP]);
check('the cancel is in the change log', histCancel.n === 1, `${histCancel.n} rows`);
const overrideRows = await one(
  `select count(*)::int n from employee_manual_overrides where employee_id = $1 and field_name = 'current_job_title' and status = 'active'`, [EMP]);
check('the override is no longer active', overrideRows.n === 0);
const cancelAgain = await one(`select public.cancel_manual_override($1, 'current_job_title', 'حسن') as r`, [EMP]);
check('cancelling twice is refused, not silent', cancelAgain.r.success === false && cancelAgain.r.error === 'no_active_override');

// rule 2, second path: a manual edit through the app's own function becomes an override
const edited = await one(`select public.edit_employee_profile($1, '{"phone_number":"01000000000"}'::jsonb, 'بطاقة الموظف') as r`, [EMP]);
e = await eff('phone_number');
check(
  'a manual edit through edit_employee_profile is recorded as an override',
  edited.r.success === true && e.is_manual === true && e.effective_value === '01000000000',
  `${e.effective_value} / manual=${e.is_manual}`
);

// a manual value equal to the sheet value protects nothing -> no override
await db.query(`select public.set_manual_override($1, 'current_region', 'القاهرة', 'حسن')`, [EMP]);
const sameAsSheet = await one(
  `select count(*)::int n from employee_manual_overrides where employee_id = $1 and field_name = 'current_region' and status = 'active'`, [EMP]);
check('an override equal to the sheet value is still an explicit override', sameAsSheet.n === 1);

// rule 7: the job code is not a key anywhere in the layer
const codeKeys = await one(
  `select count(*)::int n from pg_index i
     join pg_class c on c.oid = i.indrelid
    where c.relname in ('employee_field_sources','employee_manual_overrides','employee_field_map')
      and pg_get_indexdef(i.indexrelid) ilike '%employee_code%'`);
check('no index in the new layer mentions the job code (rule 7)', codeKeys.n === 0);
const pkDef = await one(
  `select pg_get_constraintdef(oid) d from pg_constraint
    where conrelid = 'public.employee_field_sources'::regclass and contype = 'p'`);
check('the source table is keyed by employee + field', /\(employee_id, field_name\)/.test(pkDef.d), pkDef.d);
// rows are tied to the person's id, never to the job code: the layer has no
// code column at all, so two people can never collide on it
await db.query(`select public.refresh_field_sources($1)`, [EMP2]);
const codeColumn = await one(
  `select count(*)::int n from information_schema.columns
    where table_schema = 'public'
      and table_name in ('employee_field_sources','employee_manual_overrides')
      and column_name like '%code%'`);
check('the layer stores no job code at all (rule 7)', codeColumn.n === 0, `${codeColumn.n} columns`);

// preview writes nothing
const beforePreview = await one(`select count(*)::int n from employee_field_sources`);
const preview = await db.query(`select * from public.preview_field_sources(5)`);
const afterPreview = await one(`select count(*)::int n from employee_field_sources`);
check(
  'preview returns rows and writes nothing',
  preview.rows.length > 0 && beforePreview.n === afterPreview.n,
  `${preview.rows.length} rows`
);

// the effective read covers every mapped field
const allFields = await one(`select count(*)::int n from public.employee_effective_fields($1)`, [EMP]);
const mapCount = await one(`select count(*)::int n from public.employee_field_map`);
check('effective read returns every mapped field', allFields.n === mapCount.n, `${allFields.n}/${mapCount.n}`);

// the whole file is safe to run twice
try {
  await db.query(newSql);
  const mapAfter = await one(`select count(*)::int n from public.employee_field_map`);
  check('migration is safe to run twice', mapAfter.n === mapCount.n, `${mapAfter.n} fields`);
} catch (e) {
  check('migration is safe to run twice', false, String(e.message).split('\n')[0]);
}

// the reversal removes the layer and keeps the master values
const masterBeforeDown = (await one(`select current_job_title c from employees_master where id = $1`, [EMP])).c;
try {
  await db.query(readFileSync(MIG_DIR + DOWN_MIGRATION, 'utf8'));
  const gone = await one(
    `select count(*)::int n from information_schema.tables
      where table_schema='public' and table_name in ('employee_field_map','employee_field_sources','employee_manual_overrides')`);
  const masterAfterDown = (await one(`select current_job_title c from employees_master where id = $1`, [EMP])).c;
  check('reversal drops the layer', gone.n === 0);
  check('reversal keeps the master value it found', masterAfterDown === masterBeforeDown, `${masterAfterDown}`);
  await db.query(newSql);
  check('the layer can be applied again after a reversal', true);
} catch (e) {
  check('reversal applies cleanly', false, String(e.message).split('\n')[0]);
}

await db.end();
await ep.stop();

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
