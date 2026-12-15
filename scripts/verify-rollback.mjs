// Rollback proof: every migration up on an empty database, then every .down.sql in reverse
// order, then every up again — the round trip a deploy needs when a migration has to be undone.
//   node scripts/verify-rollback.mjs
//
// What it proves, per step, with real PostgreSQL binaries (embedded-postgres, unprivileged,
// synthetic data only, no external service):
//   1. all up migrations apply, in filename order, on an empty database;
//   2. each migration that has a .down.sql undoes itself, in reverse order;
//   3. re-applying every up migration afterwards works, so up -> down -> up is repeatable;
//   4. the public object counts (tables / functions / views) after the re-apply match the
//      first apply, so a rollback leaves no residue behind.
//
// A migration without a .down.sql is reported as NO-DOWN and counted, never skipped silently.
import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';
import { readFileSync, readdirSync, existsSync } from 'fs';

const MIG_DIR = new URL('../supabase/migrations/', import.meta.url).pathname;
const PORT = 5563;
const DB = 'roundtrip';

// Data-fill migrations need the owner's real source rows; they are not schema and are not
// part of the round trip. Same exclusion as scripts/verify-migrations.mjs.
const NEEDS_REAL_DATA = new Set(['20261128000005_fill_empty_insurance_jobs.sql']);

// Rollbacks that cannot run on a synthetic database by design, each with the precondition it
// needs. They are reported as MANUAL, never counted as passing: the reverse pass proves
// everything else, and these two need a step a human takes.
const MANUAL_ROLLBACK = new Map([
  ['20261205000028_restore_print_date.sql',
    'data restore: its down reads backup_print_date_before_restore_{incoming,master}_20261205, which the manual backup step creates'],
]);

const all = readdirSync(MIG_DIR).filter((f) => f.endsWith('.sql')).sort();
const up = all.filter((f) => !f.endsWith('.down.sql'));
const downOf = (f) => f.replace(/\.sql$/, '.down.sql');

const ep = new EmbeddedPostgres({
  databaseDir: '/tmp/pg-rollback',
  user: 'postgres',
  password: 'postgres',
  port: PORT,
  persistent: false,
});
await ep.initialise();
await ep.start();
await ep.createDatabase(DB);
const db = new pg.Client({ host: '127.0.0.1', port: PORT, user: 'postgres', password: 'postgres', database: DB });
await db.connect();
await db.query(`CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN;`);

const fns = async () => (await db.query(`select p.proname, pg_get_function_identity_arguments(p.oid) args
  from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' order by 1,2`)).rows
  .map((r) => r.proname + '(' + r.args + ')');

const counts = async () => (await db.query(`select
  (select count(*)::int from information_schema.tables where table_schema='public') as tables,
  (select count(*)::int from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public') as functions,
  (select count(*)::int from pg_views where schemaname='public') as views`)).rows[0];

let failed = 0;
const applied = [];

console.log('── 1. up, in filename order ──────────────────────────────────────────');
for (const f of up) {
  if (NEEDS_REAL_DATA.has(f)) { console.log('SKIP (data fill, needs real imports)', f); continue; }
  try {
    await db.query(readFileSync(MIG_DIR + f, 'utf8'));
    applied.push(f);
    console.log('UP   ', f);
  } catch (e) {
    failed++;
    console.log('FAIL up', f, '—', String(e.message).split('\n')[0]);
  }
}
const afterUp = await counts();
const fnsAfterUp = await fns();
console.log('objects after up:', JSON.stringify(afterUp));

console.log('\n── 2. down, in reverse order ─────────────────────────────────────────');
const noDown = [];
const manual = [];
const rolledBack = [];
for (const f of [...applied].reverse()) {
  const d = downOf(f);
  if (!existsSync(MIG_DIR + d)) { noDown.push(f); console.log('NO-DOWN', f); continue; }
  if (MANUAL_ROLLBACK.has(f)) {
    // It must REFUSE, not quietly skip: a rollback that reports success while restoring
    // nothing is the failure mode this check exists to catch.
    let refused = null;
    try { await db.query(readFileSync(MIG_DIR + d, 'utf8')); } catch (e) { refused = String(e.message).split('\n')[0]; }
    manual.push(f);
    console.log(refused ? 'MANUAL' : 'FAIL  ', d, '—', refused || 'ran without the backup tables and reported success');
    if (!refused) failed++;
    continue;
  }
  try {
    await db.query(readFileSync(MIG_DIR + d, 'utf8'));
    rolledBack.push(f);
    console.log('DOWN ', d);
  } catch (e) {
    failed++;
    console.log('FAIL down', d, '—', String(e.message).split('\n')[0]);
  }
}
const afterDown = await counts();
console.log('objects after down:', JSON.stringify(afterDown));
console.log(`migrations without a .down.sql: ${noDown.length}`);
console.log(`rollbacks needing a manual precondition: ${manual.length}${manual.length ? ' — ' + manual.join(', ') : ''}`);

console.log('\n── 3. up again (round trip) ─────────────────────────────────────────');
// Only the migrations that were actually rolled back are re-applied: the baseline ones with
// no .down.sql were never undone, and re-running a baseline CREATE POLICY is not a round trip.
for (const f of [...rolledBack].reverse()) {
  try {
    await db.query(readFileSync(MIG_DIR + f, 'utf8'));
  } catch (e) {
    failed++;
    console.log('FAIL re-up', f, '—', String(e.message).split('\n')[0]);
  }
}
const afterReUp = await counts();
console.log('objects after re-up:', JSON.stringify(afterReUp));

const fnsAfterReUp = await fns();
const extra = fnsAfterReUp.filter((f) => !fnsAfterUp.includes(f));
const missing = fnsAfterUp.filter((f) => !fnsAfterReUp.includes(f));
if (extra.length) console.log('functions only after the round trip:', extra.join(', '));
if (missing.length) console.log('functions lost by the round trip:', missing.join(', '));

const same = afterUp.tables === afterReUp.tables && afterUp.functions === afterReUp.functions && afterUp.views === afterReUp.views;
console.log(same ? 'round trip returns the same object counts' : 'MISMATCH after round trip');
if (!same) failed++;

console.log(failed === 0 ? '\nROUND TRIP PASSED' : `\n${failed} FAILURE(S)`);
await db.end();
await ep.stop();
process.exit(failed === 0 ? 0 : 1);
