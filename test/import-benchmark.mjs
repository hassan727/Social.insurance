// Import cost with and without the value-source / manual-override layer.
//
// Local PostgreSQL (embedded-postgres), synthetic data shaped like the gas
// import: every employee has 3 latest sheet rows (one per tab); one import run
// does, per employee, exactly what the app does:
//   * the app's own write: employees_master.update({consolidated_data,
//     last_updated_at, last_import_id})            (lib/smartImportService.ts:1612)
//   * one new sheet_data row, which fires the per-row merge
//     (after_sheet_data_change -> smart_merge_employee_data -> UPDATE employees_master)
//
// Four databases, same fixtures:
//   A  baselines only                        (today's production shape)
//   B  + layer with the ORIGINAL triggers    (BEFORE UPDATE, no column list)
//   C  + layer as shipped                   (BEFORE UPDATE OF the protected columns)
//   D  C without the source-refresh triggers (the refresh cost on its own)
//
// Run: npm i --no-save embedded-postgres pg && node test/import-benchmark.mjs [employees]

import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';
import { readFileSync, readdirSync } from 'fs';

const N = Number(process.argv[2] || 1500);
const BATCH = 250;
const MIG_DIR = new URL('../supabase/migrations/', import.meta.url).pathname;
const NEW_MIGRATION = '20261215000001_field_sources_and_manual_overrides.sql';
const files = readdirSync(MIG_DIR).filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql')).sort();
const baseline = files.filter((f) => f < NEW_MIGRATION);
const layerSql = readFileSync(MIG_DIR + NEW_MIGRATION, 'utf8');

const ep = new EmbeddedPostgres({
  databaseDir: '/tmp/pg-bench',
  user: 'postgres',
  password: 'postgres',
  port: 5553,
  persistent: false,
  initdbFlags: ['--encoding=UTF8', '--locale=C'],
  onLog: () => {},
});
await ep.initialise();
await ep.start();

const connect = (database) =>
  new pg.Client({ host: '127.0.0.1', port: 5553, user: 'postgres', password: 'postgres', database });

async function prepare(name, { layer, oldTriggers = false, refreshTriggers = true }) {
  await ep.createDatabase(name);
  const db = connect(name);
  await db.connect();
  // roles are cluster-wide: create them once, ignore "already exists"
  for (const role of ['anon', 'authenticated', 'service_role']) {
    await db.query(`do $$ begin create role ${role} nologin; exception when duplicate_object then null; end $$;`);
  }
  for (const f of baseline) {
    try {
      await db.query(readFileSync(MIG_DIR + f, 'utf8'));
    } catch (e) {
      if (!/source imports not found/.test(e.message)) throw new Error(`${f}: ${e.message}`);
    }
  }
  await db.query(`insert into company_accounts (id, account_code, account_name) values (99,'BENCH','حساب تجريبي')`);

  // fixtures: N employees, 3 tabs each, same shape as the gas sheet rows
  const tabs = ['aaaaaaaa-0000-0000-0000-00000000000', 'bbbbbbbb-0000-0000-0000-00000000000', 'cccccccc-0000-0000-0000-00000000000'];
  const tabNames = ['ارقام وارد التامين', 'Database', 'Social.insurance'];
  for (let t = 0; t < 3; t++) {
    await db.query(
      `insert into dynamic_sheets (id, sheet_name, display_name, column_definitions, matching_keys)
       values ($1, $2, $2, '[]'::jsonb, '{}')`, [tabs[t] + t, tabNames[t]]);
  }
  for (let i = 0; i < N; i += 500) {
    const rows = [];
    const sheets = [];
    for (let j = i; j < Math.min(i + 500, N); j++) {
      rows.push(`('${String(j).padStart(8, '0')}-0000-0000-0000-000000000000','BENCH',99,'${100000 + j}','2${String(100000000000 + j)}','موظف ${j}')`);
      for (let t = 0; t < 3; t++) {
        const data = JSON.stringify({
          'الوظيفه': `وظيفة ${j % 40}`,
          'الرقم التامينى': String(2000000 + j),
          'تاريخ استلام العمل': '2019-05-01',
          'المنطقه': 'القاهرة',
          'رقم الهاتف': `0100000${j}`,
          'الاجر التامينى': String(3000 + (j % 500)),
        });
        sheets.push(`('${tabs[t] + t}','${String(j).padStart(8, '0')}-0000-0000-0000-000000000000','${data}'::jsonb,${t + 1},true)`);
      }
    }
    await db.query(`insert into employees_master (id, company_account, account_id, employee_code, national_id, employee_name) values ${rows.join(',')}`);
    await db.query(`insert into sheet_data (sheet_id, employee_id, row_data, row_number, is_latest) values ${sheets.join(',')}`);
  }

  if (layer) {
    await db.query(layerSql);
    if (oldTriggers) {
      // the version that was reviewed first: fires on every row update
      await db.query(`drop trigger if exists zzy_employees_master_overrides on employees_master`);
      await db.query(`drop trigger if exists zzz_employees_master_manual_override on employees_master`);
      await db.query(`create trigger zzy_employees_master_overrides before update on employees_master
                        for each row execute function enforce_manual_overrides()`);
      await db.query(`create trigger zzz_employees_master_manual_override after update on employees_master
                        for each row execute function record_manual_edit_as_override()`);
    }
    if (!refreshTriggers) {
      await db.query(`drop trigger if exists zzz_sheet_data_field_sources on sheet_data`);
      await db.query(`drop trigger if exists zzz_sheet_data_field_sources_upd on sheet_data`);
    }
    // a handful of real overrides, so the override lookup has rows to find
    for (let j = 0; j < 20; j++) {
      await db.query(`select set_manual_override($1,'current_job_title',$2,'bench')`,
        [`${String(j).padStart(8, '0')}-0000-0000-0000-000000000000`, `يدوي ${j}`]);
    }
  }
  return db;
}

async function runImport(db) {
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < N; i += BATCH) {
    const ids = [];
    for (let j = i; j < Math.min(i + BATCH, N); j++) ids.push(`${String(j).padStart(8, '0')}-0000-0000-0000-000000000000`);
    // the app's own write for every matched employee
    await db.query(
      `update employees_master
          set consolidated_data = coalesce(consolidated_data,'{}'::jsonb) || '{"last_import":"bench"}'::jsonb,
              last_updated_at = now(),
              last_import_id = null
        where id = any($1::uuid[])`, [ids]);
    // the new sheet row per employee (fires the per-row merge)
    const rows = ids.map((id, k) =>
      `('aaaaaaaa-0000-0000-0000-000000000000','${id}','{"الوظيفه":"وظيفة ${(i + k) % 40}","الرقم التامينى":"${2000000 + i + k}","تاريخ استلام العمل":"2019-05-01","المنطقه":"القاهرة","رقم الهاتف":"0100000${i + k}","الاجر التامينى":"${3000 + ((i + k) % 500)}"}'::jsonb,${100 + k},true)`);
    await db.query(`insert into sheet_data (sheet_id, employee_id, row_data, row_number, is_latest) values ${rows.join(',')}`);
  }
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  return ms;
}

const results = {};
const variants = [
  ['bench_a', { layer: false }],
  ['bench_b', { layer: true, oldTriggers: true }],
  ['bench_c', { layer: true }],
  ['bench_d', { layer: true, refreshTriggers: false }],
  ['bench_e', { layer: true, oldTriggers: true, refreshTriggers: false }],
];

for (const [name, opts] of variants) {
  const db = await prepare(name, opts);
  await runImport(db); // warm-up, not measured
  const ms = await runImport(db);
  results[name] = ms;
  console.log(`${name}: ${ms.toFixed(0)} ms for ${N} rows  (${(ms / N).toFixed(2)} ms/row, ${(N / (ms / 1000)).toFixed(0)} rows/s)`);
  await db.end();
}

const a = results.bench_a, b = results.bench_b, c = results.bench_c, d = results.bench_d, e = results.bench_e;
console.log('\n── summary ──────────────────────────────────────────────');
console.log(`A  baselines only                 ${a.toFixed(0)} ms  (baseline)`);
console.log(`B  layer, old triggers            ${b.toFixed(0)} ms  (+${(b - a).toFixed(0)} ms, +${(((b - a) / a) * 100).toFixed(1)}%)`);
console.log(`C  layer, narrowed triggers       ${c.toFixed(0)} ms  (+${(c - a).toFixed(0)} ms, +${(((c - a) / a) * 100).toFixed(1)}%)`);
console.log(`D  C without source refresh       ${d.toFixed(0)} ms  (+${(d - a).toFixed(0)} ms, +${(((d - a) / a) * 100).toFixed(1)}%)`);
console.log(`   source refresh alone costs     ${(c - d).toFixed(0)} ms  (${((c - d) / N).toFixed(2)} ms/row)`);
console.log(`   override triggers, old form    ${(e - a).toFixed(0)} ms over baseline  (+${(((e - a) / a) * 100).toFixed(1)}%)`);
console.log(`   override triggers, narrowed    ${(d - a).toFixed(0)} ms over baseline  (+${(((d - a) / a) * 100).toFixed(1)}%)`);
console.log(`   narrowing saved on triggers    ${(e - d).toFixed(0)} ms  (${(e > d ? (((e - d) / e) * 100).toFixed(1) : '0.0')}% of the trigger cost)`);
console.log(`   whole layer: B ${b.toFixed(0)} ms vs C ${c.toFixed(0)} ms (${(b - c).toFixed(0)} ms saved)`);
// This run is the worst case: every row is a different employee, so the refresh
// runs for every row. The gas sheet has ~45,000 rows but ~10,300 distinct
// employees, so the refresh part scales with employees, not rows.
const EMP = 10300;
console.log(`   worst case, 45,000 rows = 45,000 employees:  A ${((a / N) * 45000 / 1000).toFixed(1)} s | C ${((c / N) * 45000 / 1000).toFixed(1)} s`);
console.log(`   gas sheet shape, 45,000 rows = 10,300 employees:  A ${((a / N) * 45000 / 1000).toFixed(1)} s | C ${(((a / N) * 45000 + (c - a) / N * EMP) / 1000).toFixed(1)} s`);

await ep.stop();
