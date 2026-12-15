// REAL Postgres test for 20261215000011_field_sources_and_manual_overrides.sql
//
// Embedded Postgres (actual PostgreSQL binaries, unprivileged local instance,
// synthetic fixtures only, no external service, production never contacted).
//
// Shape of the test follows the upgrade path that will actually happen:
//   1. every baseline migration in repo order,
//   2. a populated fixture (employees with sheet rows, like production),
//   3. the new migration VERBATIM,
//   4. the rules, one assertion each — including the cancel example:
//      imported 0100 -> hand edit 0111 -> new import 0122 -> cancel restores 0122.
//
// Run: npm i --no-save embedded-postgres pg && node test/field-sources-override.test.mjs

import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';
import { readFileSync, readdirSync, rmSync } from 'fs';

const MIG_DIR = new URL('../supabase/migrations/', import.meta.url).pathname;
const NEW_MIGRATION = '20261215000011_field_sources_and_manual_overrides.sql';
const DOWN_MIGRATION = '20261215000011_field_sources_and_manual_overrides.down.sql';

let failures = 0;
const check = (name, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  (' + extra + ')' : ''}`);
  if (!cond) failures++;
};

rmSync('/tmp/pg-field-sources', { recursive: true, force: true });   // a second run must not find the last run's cluster
const ep = new EmbeddedPostgres({
  databaseDir: '/tmp/pg-field-sources',
  user: 'postgres',
  password: 'postgres',
  port: 5551,
  persistent: false,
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
await db.query(`insert into company_accounts (id, account_code, account_name) values (99, 'BENCH', 'حساب تجريبي') on conflict (id) do nothing`);
await db.query(
  `insert into employees_master (id, company_account, account_id, employee_code, national_id, employee_name)
   values ($1, 'E.G', 99, '100', '29001011201234', 'موظف تجريبي'),
          ($2, 'E.G', 99, '200', '29505051201235', 'موظف تاني')`,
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
await db.query(
  `insert into import_logs (id, import_type, file_name, records_processed, records_imported, status)
   values ('99999999-9999-9999-9999-999999999999', 'sheet', 'gas.xlsx', 3, 3, 'completed')
   on conflict (id) do nothing`
).catch(() => {}); // import_logs shape differs per baseline; the id is optional evidence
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
const computed = async (field) =>
  one(`select * from public.computed_field_sources($1::uuid) c where c.field_name = $2`, [EMP, field]);

// ── 4. the rules ─────────────────────────────────────────────────────────────

// nothing stored, nothing to keep in step
const sourceTable = await one(
  `select count(*)::int n from information_schema.tables
    where table_schema = 'public' and table_name = 'employee_field_sources'`);
check('no stored source table — sources are computed', sourceTable.n === 0);
const layerTriggersOnSheets = await one(
  `select count(*)::int n from pg_trigger
    where not tgisinternal and tgrelid = 'public.sheet_data'::regclass
      and tgname like 'zzz_sheet_data_field_sources%'`);
check('no import-time source trigger on sheet_data', layerTriggersOnSheets.n === 0);

check(
  'spelling variants are one key',
  (await one(`select public.norm_sheet_key('الوظيفة') a, public.norm_sheet_key('الوظيفه') b`)).a ===
    (await one(`select public.norm_sheet_key('الوظيفه') b`)).b
);

let c = await computed('current_job_title');
check('last imported value + its tab, computed on read', c.imported_value === 'فني' && !!c.imported_sheet, `${c.imported_value} / ${c.imported_sheet}`);
check('agreement across tabs is not a disagreement', c.has_disagreement === false);

let e = await eff('current_job_title');
check(
  'effective value comes from the sheet while the master column is empty',
  e.effective_value === 'فني' && e.value_origin === 'sheet' && e.source_sheet === c.imported_sheet,
  `${e.effective_value} / ${e.value_origin} / ${e.source_sheet}`
);

// rule 1: the label is the tab that carried the value the master holds
await db.query(`update employees_master set current_job_title = 'فني' where id = $1`, [EMP]);
e = await eff('current_job_title');
check('master value is labelled with the tab that carried it',
  e.value_origin === 'master' && e.source_sheet === c.imported_sheet, `${e.value_origin} / ${e.source_sheet}`);

// rule 1: no sheet carries it -> no label, never a guess
await db.query(`update employees_master set current_job_title = 'محاسب' where id = $1`, [EMP]);
e = await eff('current_job_title');
check('a value no sheet carries gets no source line (no guessing)',
  e.value_origin === 'master' && e.source_sheet === null, `${e.value_origin} / ${String(e.source_sheet)}`);

// rule 2 + 5: the manual edit is stored with what the sheet said at that moment
const setRes = await one(`select public.set_manual_override($1, 'current_job_title', 'مهندس', 'حسن', 'تصحيح يدوي') as r`, [EMP]);
check('set_manual_override succeeds', setRes.r.success === true, JSON.stringify(setRes.r));
e = await eff('current_job_title');
check('manual value is effective and labelled as manual',
  e.effective_value === 'مهندس' && e.is_manual === true && e.value_origin === 'manual' && e.source_sheet === null,
  `${e.effective_value} / ${e.value_origin}`);
check('manual value is in the master column',
  (await one(`select current_job_title c from employees_master where id = $1`, [EMP])).c === 'مهندس');
const ovr = await one(`select * from public.employee_manual_overrides where employee_id = $1 and field_name = 'current_job_title' and status = 'active'`, [EMP]);
check('the override keeps the sheet value of the moment it was set',
  ovr.imported_value_when_set === 'فني' && !!ovr.imported_sheet_when_set && ovr.origin === 'manual_edit',
  `${ovr.imported_value_when_set} / ${ovr.imported_sheet_when_set}`);
check('the manual edit is in the change log',
  (await one(`select count(*)::int n from employee_history where employee_id = $1 and change_type = 'manual_override'`, [EMP])).n === 1);

// rule 3: a newer sheet value never wins, and the manual value is not touched
await db.query(
  `insert into sheet_data (sheet_id, employee_id, row_data, row_number, is_latest, created_at)
   values ($1, $2, '{"الوظيفه":"سائق"}'::jsonb, 11, true, now())`, [S_WARAD, EMP]);
e = await eff('current_job_title');
check('manual value still wins after an import (rule 3)',
  e.effective_value === 'مهندس' && e.is_manual === true, e.effective_value);
check('import did not touch the master column (rule 3)',
  (await one(`select current_job_title c from employees_master where id = $1`, [EMP])).c === 'مهندس');
check('the newer sheet value is visible as the last imported value (rule 5)',
  (await computed('current_job_title')).imported_value === 'سائق');

// rule 6: a blank cell never erases
const beforeBlank = (await computed('current_job_title')).imported_value;
await db.query(
  `insert into sheet_data (sheet_id, employee_id, row_data, row_number, is_latest, created_at)
   values ($1, $2, '{"الوظيفه":""}'::jsonb, 12, true, now() + interval '1 hour')`, [S_WARAD, EMP]);
check('a blank cell does not erase the last imported value (rule 6)',
  (await computed('current_job_title')).imported_value === beforeBlank,
  (await computed('current_job_title')).imported_value);

// rule 3, second path: any other write is refused the field
await db.query(`update employees_master set current_job_title = 'مغتصب' where id = $1`, [EMP]);
check('a plain UPDATE cannot overwrite a manual value',
  (await one(`select current_job_title c from employees_master where id = $1`, [EMP])).c === 'مهندس');

// the trigger listens only to the protected columns
const trig = await one(`select pg_get_triggerdef(oid) d from pg_trigger where tgname = 'zzy_employees_master_overrides'`);
const trigCols = ((trig.d.match(/UPDATE OF (.+?) ON public\.employees_master/) || [])[1] || '').split(',').map((x) => x.trim()).filter(Boolean);
const mappedCols = (await one(`select public.employee_override_columns() c`)).c;
check('override trigger is UPDATE OF exactly the overridable columns',
  trigCols.length === mappedCols.length && mappedCols.every((x) => trigCols.includes(x)),
  `${trigCols.length} trigger / ${mappedCols.length} mapped`);
check('consolidated_data / last_updated_at / last_import_id are not trigger columns',
  !trigCols.some((x) => ['consolidated_data', 'last_updated_at', 'last_import_id', 'employee_code', 'employee_name'].includes(x)));
await db.query(`update employees_master set consolidated_data = coalesce(consolidated_data,'{}'::jsonb) || '{"x":1}'::jsonb, last_updated_at = now() where id = $1`, [EMP]);
check('a consolidated_data-only update does not disturb the override',
  (await one(`select current_job_title c from employees_master where id = $1`, [EMP])).c === 'مهندس');
await db.query(`update employee_field_map set is_overridable = true where field_name = 'insurance_status'`);
const rebuilt = await one(`select public.rebuild_employee_override_triggers() c`);
check('rebuild follows the map', /insurance_status/.test(String(rebuilt.c)));
await db.query(`update employee_field_map set is_overridable = false where field_name = 'insurance_status'`);
await db.query(`select public.rebuild_employee_override_triggers()`);

// rule 4, the exact example: imported 0100 -> hand edit 0111 -> import 0122 -> cancel = 0122
await db.query(`select public.set_manual_override($1, 'phone_number', '0100', 'حسن')`, [EMP2]).catch(() => {});
await db.query(`insert into sheet_data (sheet_id, employee_id, row_data, row_number, is_latest, created_at)
                values ($1, $2, '{"رقم الهاتف":"0100"}'::jsonb, 21, true, now() - interval '2 hours')`, [S_DB, EMP2]);
await db.query(`select public.set_manual_override($1, 'phone_number', '0111', 'حسن')`, [EMP2]);
await db.query(`insert into sheet_data (sheet_id, employee_id, row_data, row_number, is_latest, created_at)
                values ($1, $2, '{"رقم الهاتف":"0122"}'::jsonb, 22, true, now() - interval '1 hour')`, [S_DB, EMP2]);
const cancelEx = await one(`select public.cancel_manual_override($1, 'phone_number', 'حسن') as r`, [EMP2]);
check('cancel restores the last imported value as it is now (0100 -> 0111 -> 0122 => 0122)',
  cancelEx.r.success === true && cancelEx.r.restored_value === '0122',
  JSON.stringify(cancelEx.r));
check('the override still remembers what the sheet said when the edit was made',
  cancelEx.r.imported_value_when_set === '0100', String(cancelEx.r.imported_value_when_set));

// the same cancel on the job field: restores the current sheet value with its tab
const cancelRes = await one(`select public.cancel_manual_override($1, 'current_job_title', 'حسن') as r`, [EMP]);
e = await eff('current_job_title');
check('cancel restores the last imported value with its tab',
  cancelRes.r.success === true && e.effective_value === 'سائق' && e.source_sheet === 'ارقام وارد التامين',
  `${e.effective_value} / ${e.source_sheet}`);
check('the cancel is in the change log',
  (await one(`select count(*)::int n from employee_history where employee_id = $1 and change_type = 'manual_override_cancelled'`, [EMP])).n === 1);
check('the cancelled override keeps what it restored',
  (await one(`select restored_value, restored_sheet from employee_manual_overrides where employee_id = $1 and field_name = 'current_job_title' and status = 'cancelled' order by set_at desc limit 1`, [EMP])).restored_value === 'سائق');
check('cancelling twice is refused, not silent',
  (await one(`select public.cancel_manual_override($1, 'current_job_title', 'حسن') as r`, [EMP])).r.error === 'no_active_override');

// rule 2, second path: a manual edit through the app's own function becomes an override
const edited = await one(`select public.edit_employee_profile($1, '{"current_region":"الجيزة"}'::jsonb, 'بطاقة الموظف') as r`, [EMP]);
e = await eff('current_region');
check('a manual edit through edit_employee_profile is recorded as an override',
  edited.r.success === true && e.is_manual === true && e.effective_value === 'الجيزة',
  `${e.effective_value} / manual=${e.is_manual}`);

// the conflict screen: an approval is a new manual edit that beats the previous one
await db.query(`insert into field_conflicts (employee_id, field_name, current_value, current_source, proposed_value, proposed_source)
                values ($1, 'current_region', 'الجيزة', 'Database', 'الإسكندرية', 'Social.insurance')`, [EMP]);
const cfId = (await one(`select id from field_conflicts where employee_id = $1 and status = 'pending' limit 1`, [EMP])).id;
const applied = await one(`select public.apply_conflict_decision($1, 'approved', null, 'حسن') as ok`, [cfId]);
const afterConflict = await eff('current_region');
const conflictOverride = await one(
  `select * from employee_manual_overrides where employee_id = $1 and field_name = 'current_region' and status = 'active'`, [EMP]);
check('approving a conflict value applies it to the card',
  applied.ok === true && afterConflict.effective_value === 'الإسكندرية' && afterConflict.is_manual === true,
  `${afterConflict.effective_value}`);
check('the conflict approval is recorded as its own kind of manual edit',
  conflictOverride.origin === 'conflict_decision' && conflictOverride.conflict_id === cfId,
  `${conflictOverride.origin} / ${conflictOverride.conflict_id}`);
check('it replaced the previous manual edit and points at it',
  conflictOverride.replaces_override_id !== null,
  String(conflictOverride.replaces_override_id));
const conflictLog = await one(
  `select old_values->>'current_region' as old_v,
          new_values->>'current_region' as new_v,
          new_values->>'conflict_id' as cid,
          confirmed_by
     from employee_history
    where employee_id = $1 and change_type = 'conflict_decision_override'
    order by created_at desc limit 1`, [EMP]);
check('the change log keeps previous value, approved value, conflict ref and who approved',
  !!conflictLog && conflictLog.old_v === 'الجيزة' && conflictLog.new_v === 'الإسكندرية'
    && conflictLog.cid === cfId && conflictLog.confirmed_by === 'حسن',
  conflictLog ? JSON.stringify(conflictLog) : 'no row');

// a conflict on an identity field keeps the plain behaviour
await db.query(`insert into field_conflicts (employee_id, field_name, current_value, current_source, proposed_value, proposed_source)
                values ($1, 'employee_code', '100', 'Database', '101', 'Social.insurance')`, [EMP]);
const cfCode = (await one(`select id from field_conflicts where employee_id = $1 and field_name = 'employee_code' and status = 'pending'`, [EMP])).id;
await db.query(`select public.apply_conflict_decision($1, 'approved', null, 'حسن')`, [cfCode]);
check('an identity field conflict keeps the plain write + conflict_resolved row',
  (await one(`select employee_code c from employees_master where id = $1`, [EMP])).c === '101'
    && (await one(`select count(*)::int n from employee_history where employee_id = $1 and change_type = 'conflict_resolved'`, [EMP])).n === 1);

// the import record stays queryable: every value the field ever carried
const history = await db.query(`select * from public.employee_field_import_history($1, 'current_job_title')`, [EMP]);
check('the import history of a field is queryable, superseded rows included',
  history.rows.length >= 3 && history.rows.some((r) => r.value === 'فني') && history.rows.some((r) => r.value === 'سائق'),
  `${history.rows.length} rows`);

// preview writes nothing
const before = await one(`select count(*)::int n from employee_manual_overrides`);
const preview = await db.query(`select * from public.preview_field_sources(5)`);
const after = await one(`select count(*)::int n from employee_manual_overrides`);
check('preview returns rows and writes nothing', preview.rows.length > 0 && before.n === after.n, `${preview.rows.length} rows`);

const allFields = await one(`select count(*)::int n from public.employee_effective_fields($1)`, [EMP]);
const mapCount = await one(`select count(*)::int n from public.employee_field_map`);
check('effective read returns every mapped field', allFields.n === mapCount.n, `${allFields.n}/${mapCount.n}`);

const codeCols = await one(
  `select count(*)::int n from information_schema.columns
    where table_schema = 'public' and table_name = 'employee_manual_overrides' and column_name like '%code%'`);
check('the layer stores no job code (rule 7)', codeCols.n === 0);
const pk = await one(`select pg_get_constraintdef(oid) d from pg_constraint where conrelid = 'public.employee_manual_overrides'::regclass and contype = 'p'`);
check('the override table is keyed by its own id, not by a code', /PRIMARY KEY \(id\)/.test(pk.d), pk.d);

// the whole file is safe to run twice
try {
  await db.query(newSql);
  check('migration is safe to run twice', (await one(`select count(*)::int n from public.employee_field_map`)).n === mapCount.n);
} catch (err) {
  check('migration is safe to run twice', false, String(err.message).split('\n')[0]);
}

// the reversal removes the layer, keeps the master values, and puts the old
// conflict behaviour back
const masterBeforeDown = (await one(`select current_job_title c from employees_master where id = $1`, [EMP])).c;
try {
  await db.query(readFileSync(MIG_DIR + DOWN_MIGRATION, 'utf8'));
  const gone = await one(`select count(*)::int n from information_schema.tables
    where table_schema='public' and table_name in ('employee_field_map','employee_field_key','employee_manual_overrides')`);
  const masterAfterDown = (await one(`select current_job_title c from employees_master where id = $1`, [EMP])).c;
  const sheetRows = await one(`select count(*)::int n from sheet_data where employee_id = $1`, [EMP]);
  check('reversal drops the layer', gone.n === 0);
  check('reversal keeps the master value it found', masterAfterDown === masterBeforeDown, masterAfterDown);
  check('reversal deletes no import rows', sheetRows.n >= 5, `${sheetRows.n} rows`);
  await db.query(newSql);
  check('the layer can be applied again after a reversal', true);
} catch (err) {
  check('reversal applies cleanly', false, String(err.message).split('\n')[0]);
}

await db.end();
await ep.stop();

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
