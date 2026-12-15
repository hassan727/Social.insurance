// Fresh-database proof: every repo migration, in filename order, on an empty PostgreSQL.
//   npm i --no-save embedded-postgres pg && node scripts/verify-migrations.mjs
//
// Checks two things a deploy depends on: no two migration files share a version
// prefix (Supabase keys applied migrations by that prefix), and every migration
// applies, in order, on an empty database.
import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';
import { readFileSync, readdirSync } from 'fs';

const MIG_DIR = new URL('../supabase/migrations/', import.meta.url).pathname;
const all = readdirSync(MIG_DIR).filter((f) => f.endsWith('.sql')).sort();
const up = all.filter((f) => !f.endsWith('.down.sql'));
const down = all.filter((f) => f.endsWith('.down.sql'));

// 1. no duplicate version prefix between up and down files
const versions = {};
for (const f of all) {
  const v = f.split('_')[0];
  (versions[v] ||= []).push(f);
}
const dupes = Object.entries(versions).filter(([, fs]) => new Set(fs.map((f) => f.replace('.down.sql', '.sql'))).size > 1);
console.log(`migrations: ${up.length} up, ${down.length} down`);
console.log(`duplicate version prefixes: ${dupes.length}`);
for (const [v, fs] of dupes) console.log('  DUPLICATE', v, fs.join(' | '));

// 2. apply every up migration, in order, on an empty database
const ep = new EmbeddedPostgres({ databaseDir: '/tmp/pg-verify', user: 'postgres', password: 'postgres', port: 5561, persistent: false });
await ep.initialise(); await ep.start(); await ep.createDatabase('fresh');
const db = new pg.Client({ host: '127.0.0.1', port: 5561, user: 'postgres', password: 'postgres', database: 'fresh' });
await db.connect();
await db.query(`CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN;`);

let failed = 0, skipped = 0;
for (const f of up) {
  if (f.startsWith('20261128000005')) { console.log('SKIP (data fill, needs the owner\'s source imports):', f); skipped++; continue; }
  try {
    await db.query(readFileSync(MIG_DIR + f, 'utf8'));
    console.log('OK  ', f);
  } catch (e) {
    failed++;
    console.log('FAIL', f, '—', String(e.message).split('\n')[0]);
  }
}
const counts = await db.query(`select
  (select count(*) from information_schema.tables where table_schema='public') as tables,
  (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public') as functions,
  (select count(*) from pg_views where schemaname='public') as views`);
console.log(`\napplied ${up.length - skipped - failed}/${up.length - skipped}, failed ${failed}, skipped ${skipped}`);
console.log('public objects:', JSON.stringify(counts.rows[0]));
await db.end(); await ep.stop();
process.exit(failed || dupes.length ? 1 : 0);
