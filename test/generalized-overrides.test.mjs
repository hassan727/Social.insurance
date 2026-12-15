// REAL Postgres test for 20261215000013_generalized_manual_overrides.sql
//
// Embedded Postgres (real binaries, local, unprivileged, synthetic fixtures only,
// production never contacted).
//
// What it proves, one assertion each:
//   * the registry is employee_field_map extended in place (no second table),
//   * every field the map marks override_enabled accepts a manual edit, including
//     fields with no master column (overlaid at read time, nothing written to a
//     source table),
//   * a form-scoped edit applies to that form only, and the employee-wide value
//     is untouched,
//   * cancelling a form-scoped edit brings the scoped value back, and cancelling
//     an employee-wide edit restores the imported/master baseline,
//   * the national id cannot be changed without its seven controls: 14 digits,
//     conflict check, explicit confirmation, reason, audit, link report, rollback,
//     and employees_master.id never changes,
//   * up / down / up.
//
// Run: node test/generalized-overrides.test.mjs

import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';
import { readFileSync, readdirSync, rmSync } from 'fs';

const MIG_DIR = new URL('../supabase/migrations/', import.meta.url).pathname;
const NEW_MIGRATION = '20261215000013_generalized_manual_overrides.sql';
const DOWN_MIGRATION = '20261215000013_generalized_manual_overrides.down.sql';

let failures = 0;
const check = (name, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  (' + extra + ')' : ''}`);
  if (!cond) failures++;
};
const j = (r) => (typeof r === 'string' ? JSON.parse(r) : r);

const port = Number(process.env.OVERRIDE_TEST_PORT || 5561);
rmSync(`/tmp/pg-generalized-overrides-${port}`, { recursive: true, force: true });
const ep = new EmbeddedPostgres({
  databaseDir: `/tmp/pg-generalized-overrides-${port}`,
  user: 'postgres',
  password: 'postgres',
  port,
  persistent: false,
  initdbFlags: ['--encoding=UTF8', '--locale=C'],
});
await ep.initialise();
await ep.start();
await ep.createDatabase('overrides');
const db = new pg.Client({ host: '127.0.0.1', port, user: 'postgres', password: 'postgres', database: 'overrides' });
await db.connect();
await db.query('CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN;');

const files = readdirSync(MIG_DIR).filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql')).sort();
for (const f of files.filter((x) => x < NEW_MIGRATION)) {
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

// ── fixture: two employees in one account, one sheet row for an imported value ─
const EMP = '11111111-1111-4111-8111-111111111111';
const EMP2 = '22222222-2222-4222-8222-222222222222';
await db.query(`insert into company_accounts (id, account_code, account_name) values (99, 'BENCH', 'حساب تجريبي') on conflict (id) do nothing`);
await db.query(
  `insert into employees_master (id, company_account, account_id, employee_code, national_id, employee_name, current_job_title)
   values ($1, 'E.G', 99, '100', '29001011201234', 'موظف تجريبي', 'فني'),
          ($2, 'E.G', 99, '200', '29505051201235', 'موظف تاني', 'محاسب')`,
  [EMP, EMP2]
);

// ── apply the new migration ───────────────────────────────────────────────────
try {
  await db.query(readFileSync(MIG_DIR + NEW_MIGRATION, 'utf8'));
  check('20261215000013 applies', true);
} catch (e) {
  check('20261215000013 applies', false, String(e.message).split('\n')[0]);
}

// ── 1. the registry is the same table, extended ───────────────────────────────
const cols = (await db.query(
  `select column_name from information_schema.columns
    where table_schema='public' and table_name='employee_field_map'
      and column_name in ('data_type','editable','override_enabled','scope','sensitive')`
)).rows.map((r) => r.column_name).sort();
check('registry carries data_type/editable/override_enabled/scope/sensitive',
  cols.join(',') === 'data_type,editable,override_enabled,scope,sensitive', cols.join(','));
check('no second registry table was created',
  (await db.query(`select 1 from information_schema.tables where table_schema='public' and table_name='employee_field_registry'`)).rowCount === 0);

const nameRow = (await db.query(`select override_enabled, editable, sensitive from employee_field_map where field_name='employee_name'`)).rows[0];
const codeRow = (await db.query(`select override_enabled from employee_field_map where field_name='employee_code'`)).rows[0];
const nidRow = (await db.query(`select override_enabled, sensitive from employee_field_map where field_name='national_id'`)).rows[0];
check('the name is editable in the same layer', nameRow?.override_enabled === true && nameRow?.editable === true);
check('the code is editable in the same layer', codeRow?.override_enabled === true);
check('the national id is not overridable here, it is sensitive',
  nidRow?.override_enabled === false && nidRow?.sensitive === true);

// ── 2. a field with no master column is overlaid at read time ────────────────
// A field the owner adds to the map — with no master column — must take the
// same manual-edit behaviour with no code change. That is the whole point of
// extending the registry instead of adding a second table.
const overlayField = 'test_overlay_field';
await db.query(
  `insert into employee_field_map (field_name, label_ar, master_column, sheet_key_norms, sort_order)
   values ($1, 'خانة بدون عمود', null, array['test_overlay_field'], 999)
   on conflict (field_name) do update set master_column = null`,
  [overlayField]
);
check('a field added to the map with no master column is override-enabled by the map itself',
  (await db.query(`select override_enabled from employee_field_map where field_name=$1`, [overlayField])).rows[0]?.override_enabled === true);
if (overlayField) {
  const set = j((await db.query(`select public.set_manual_override($1,$2,$3,$4) as r`, [EMP, overlayField, 'قيمة يدوية', 'اختبار'])).rows[0].r);
  check('a field without a master column accepts a manual edit', set.success === true, set.error || '');
  const eff = (await db.query(
    `select effective_value, value_origin, is_manual from public.employee_effective_fields($1,'employee',null) where field_name=$2`,
    [EMP, overlayField]
  )).rows[0];
  check('the overlay is what the card reads', eff?.effective_value === 'قيمة يدوية' && eff?.is_manual === true, `${eff?.effective_value} / ${eff?.value_origin}`);
  const masterCol = (await db.query(`select master_column from employee_field_map where field_name=$1`, [overlayField])).rows[0].master_column;
  check('that field really has no master column', masterCol === null);
  const cancel = j((await db.query(`select public.cancel_manual_override($1,$2,$3) as r`, [EMP, overlayField, 'اختبار'])).rows[0].r);
  check('cancelling the overlay edit succeeds', cancel.success === true, cancel.error || '');
}

// ── 3. a form-scoped edit applies to that form only ─────────────────────────
const masterField = 'current_job_title';
const atForm1 = (await db.query(
  `select effective_value from public.employee_effective_fields($1,'form','S6-1') where field_name=$2`, [EMP, masterField]
)).rows[0]?.effective_value;
const formSet = j((await db.query(
  `select public.set_manual_override($1,$2,$3,$4,$5,'form','S6-1','تصحيح استمارة') as r`,
  [EMP, masterField, 'كهربائي', 'اختبار', null]
)).rows[0].r);
check('a form-scoped edit is accepted', formSet.success === true && formSet.wrote_master === false, formSet.error || '');

const empScopeValue = (await db.query(
  `select effective_value from public.employee_effective_fields($1,'employee',null) where field_name=$2`, [EMP, masterField]
)).rows[0]?.effective_value;
const form1Value = (await db.query(
  `select effective_value, override_scope from public.employee_effective_fields($1,'form','S6-1') where field_name=$2`, [EMP, masterField]
)).rows[0];
const form2Value = (await db.query(
  `select effective_value from public.employee_effective_fields($1,'form','S6-2') where field_name=$2`, [EMP, masterField]
)).rows[0]?.effective_value;
const masterNow = (await db.query(`select current_job_title from employees_master where id=$1`, [EMP])).rows[0].current_job_title;
check('the form edit shows on that form', form1Value?.effective_value === 'كهربائي' && form1Value?.override_scope === 'form');
check('the form edit does not leak into another form', form2Value !== 'كهربائي', `${form2Value}`);
check('the form edit does not change the employee-level value', empScopeValue !== 'كهربائي', `${empScopeValue}`);
check('the form edit does not write the master column', masterNow === 'فني', String(masterNow));

const formCancel = j((await db.query(
  `select public.cancel_manual_override($1,$2,$3,'form','S6-1') as r`, [EMP, masterField, 'اختبار']
)).rows[0].r);
const form1After = (await db.query(
  `select effective_value from public.employee_effective_fields($1,'form','S6-1') where field_name=$2`, [EMP, masterField]
)).rows[0]?.effective_value;
check('cancelling the form edit brings the scoped value back', formCancel.success === true && form1After === atForm1, `${form1After}`);

// ── 4. an employee-wide edit still writes the master, and cancel restores it ─
const empSet = j((await db.query(
  `select public.set_manual_override($1,$2,$3,$4) as r`, [EMP, masterField, 'مشرف', 'اختبار']
)).rows[0].r);
const masterAfterSet = (await db.query(`select current_job_title from employees_master where id=$1`, [EMP])).rows[0].current_job_title;
check('an employee-wide edit writes the master column', empSet.success === true && masterAfterSet === 'مشرف', `${masterAfterSet}`);
const empCancel = j((await db.query(`select public.cancel_manual_override($1,$2,$3) as r`, [EMP, masterField, 'اختبار'])).rows[0].r);
const masterAfterCancel = (await db.query(`select current_job_title from employees_master where id=$1`, [EMP])).rows[0].current_job_title;
check('cancelling restores the baseline instead of leaving the edit',
  empCancel.success === true && masterAfterCancel === 'فني', `${masterAfterCancel}`);

// ── 5. the national id: seven controls ──────────────────────────────────────
const nid = async (args) => j((await db.query(
  `select public.change_employee_national_id($1,$2,$3,$4,$5) as r`, args
)).rows[0].r);

check('no confirmation, no change', (await nid([EMP, '29901011201234', 'اختبار', 'تصحيح رقم', false])).error === 'confirmation_required');
check('a reason is required', (await nid([EMP, '29901011201234', 'اختبار', '', true])).error === 'reason_required');
check('13 digits is refused', (await nid([EMP, '2990101120123', 'اختبار', 'تصحيح', true])).error === 'invalid_national_id');
check('letters are refused', (await nid([EMP, '2990101120123X', 'اختبار', 'تصحيح', true])).error === 'invalid_national_id');
check('the same number is refused', (await nid([EMP, '29001011201234', 'اختبار', 'تصحيح', true])).error === 'same_national_id');
const taken = await nid([EMP, '29505051201235', 'اختبار', 'تصحيح', true]);
check('a number held by another employee is refused, and the error names the holder',
  taken.error === 'national_id_taken' && taken.holder_employee_id === EMP2, taken.message || '');

const before = (await db.query(`select id, national_id from employees_master where id=$1`, [EMP])).rows[0];
const okChange = await nid([EMP, '29901011201234', 'اختبار', 'تصحيح الرقم من البطاقة', true]);
const after = (await db.query(`select id, national_id from employees_master where id=$1`, [EMP])).rows[0];
check('a valid confirmed change is saved', okChange.success === true, okChange.error || '');
check('the employee keeps the same row id', after.id === before.id);
check('the national id itself changed', after.national_id === '29901011201234' && before.national_id === '29001011201234');
check('the change is audited with old, new and reason',
  (await db.query(
    `select 1 from employee_national_id_changes where id=$1 and old_national_id='29001011201234'
       and new_national_id='29901011201234' and reason is not null and changed_by is not null`, [okChange.change_id]
  )).rowCount === 1);
check('the link recheck is reported before and after', !!okChange.links_before && !!okChange.links_after);
check('the history log carries the change',
  (await db.query(
    `select 1 from employee_history where employee_id=$1 and change_type='national_id_change'`, [EMP]
  )).rowCount >= 1);

const rollback = j((await db.query(`select public.restore_employee_national_id($1,$2) as r`, [okChange.change_id, 'اختبار'])).rows[0].r);
const afterRollback = (await db.query(`select national_id from employees_master where id=$1`, [EMP])).rows[0].national_id;
check('the change can be rolled back', rollback.success === true && afterRollback === '29001011201234', `${afterRollback}`);
check('a second rollback of the same change is refused',
  (j((await db.query(`select public.restore_employee_national_id($1,$2) as r`, [okChange.change_id, 'اختبار'])).rows[0].r)).error === 'already_restored');

// ── 6. up / down / up ───────────────────────────────────────────────────────
try {
  await db.query(readFileSync(MIG_DIR + DOWN_MIGRATION, 'utf8'));
  const gone = (await db.query(
    `select count(*)::int as n from information_schema.columns
      where table_schema='public' and table_name='employee_field_map'
        and column_name in ('data_type','editable','override_enabled','scope','sensitive')`
  )).rows[0].n;
  const fnGone = (await db.query(`select count(*)::int as n from pg_proc where proname='change_employee_national_id'`)).rows[0].n;
  check('down removes the new columns', gone === 0, `${gone} left`);
  check('down removes the guarded functions', fnGone === 0);
  const oldShape = (await db.query(`select count(*)::int as n from pg_proc where proname='employee_effective_fields'`)).rows[0].n;
  check('down restores the previous card function', oldShape >= 1);
  await db.query(readFileSync(MIG_DIR + NEW_MIGRATION, 'utf8'));
  const back = (await db.query(
    `select count(*)::int as n from information_schema.columns
      where table_schema='public' and table_name='employee_field_map'
        and column_name in ('data_type','editable','override_enabled','scope','sensitive')`
  )).rows[0].n;
  check('up again after down', back === 5, `${back}/5`);
} catch (e) {
  check('up / down / up', false, String(e.message).split('\n')[0]);
}

await db.end().catch(() => {});
await ep.stop().catch(() => {});
rmSync(`/tmp/pg-generalized-overrides-${port}`, { recursive: true, force: true });
console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
