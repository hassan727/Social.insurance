// 20261215000008 measures: how long the DROP COLUMN + ADD GENERATED column + unique index
// actually hold a lock, at the production row count (20,003) and at 10x, with a concurrent
// reader and a concurrent writer to observe the wait. Real PostgreSQL (embedded), synthetic
// rows only, no production access.
//   node scripts/measure-000008-lock.mjs
import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';
import { readFileSync, readdirSync, rmSync } from 'fs';

const MIG_DIR = new URL('../supabase/migrations/', import.meta.url).pathname;
const MIG = '20261215000008_incoming_rows_keyed_by_national_id.sql';
const DDL = readFileSync(MIG_DIR + MIG, 'utf8');
const PORT = 5700 + (process.pid % 200);

const ups = readdirSync(MIG_DIR)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql') && !f.startsWith('20261128000005'))
  .sort()
  .filter((f) => f < MIG);

rmSync('/tmp/pg-lock-measure', { recursive: true, force: true });
const ep = new EmbeddedPostgres({ databaseDir: '/tmp/pg-lock-measure', user: 'postgres', password: 'postgres', port: PORT, persistent: false });
await ep.initialise();
await ep.start();

const client = (database) => new pg.Client({ host: '127.0.0.1', port: PORT, user: 'postgres', password: 'postgres', database });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ms = (n) => `${n.toFixed(0)} ms`;

async function prepare(database, rows) {
  await ep.createDatabase(database);
  const db = client(database);
  await db.connect();
  await db.query(`CREATE ROLE anon NOLOGIN`).catch(() => {});
  await db.query(`CREATE ROLE authenticated NOLOGIN`).catch(() => {});
  await db.query(`CREATE ROLE service_role NOLOGIN`).catch(() => {});
  for (const f of ups) await db.query(readFileSync(MIG_DIR + f, 'utf8'));
  const log = (await db.query(`INSERT INTO import_logs (source_type, file_name) VALUES ('monthly_insurance','m.xlsx') RETURNING id`)).rows[0].id;
  // The real register: one row per person per operation, several operations per person.
  await db.query(
    `INSERT INTO public.incoming_insurance_records
       (import_id, company_account, form_type, record_date, subscription_start_date, insurance_status,
        national_id, employee_code, employee_name)
     SELECT $1,
            CASE WHEN g % 2 = 0 THEN 'E.G' ELSE 'M.G' END,
            (ARRAY['س1','س6','برنت'])[1 + g % 3],
            DATE '2026-10-01',
            DATE '2026-09-01',
            (ARRAY['تم التوريد','تم التامين','مناقضه'])[1 + g % 3],
            lpad((29001000000000 + (g / 3))::text, 14, '0'),
            (1000 + (g / 3))::text,
            'موظف رقم ' || (g / 3)
     FROM generate_series(1, $2) g`,
    [log, rows]
  );
  await db.query('ANALYZE public.incoming_insurance_records');
  const size = (await db.query(`SELECT pg_size_pretty(pg_total_relation_size('public.incoming_insurance_records')) s,
                                       pg_total_relation_size('public.incoming_insurance_records') b`)).rows[0];
  return { db, size, count: Number((await db.query(`SELECT count(*)::int c FROM public.incoming_insurance_records`)).rows[0].c) };
}

async function measure(database, rows, label) {
  const { db, size, count } = await prepare(database, rows);
  console.log(`\n── ${label}: ${count} rows, table+indexes ${size.s} ──`);

  // A) no concurrency: how long the migration takes on its own
  const t0 = Date.now();
  await db.query(DDL);
  const alone = Date.now() - t0;
  console.log(`migration alone: ${ms(alone)}`);

  // B) a reader that is inside a transaction: the migration must wait for it, and the lock
  //    it asks for is visible in pg_locks while it waits
  const reader = client(database);
  await reader.connect();
  await db.query(`DROP INDEX IF EXISTS public.uq_incoming_one_per_request`);
  await db.query(`ALTER TABLE public.incoming_insurance_records DROP COLUMN IF EXISTS row_key`);
  await reader.query('BEGIN');
  await reader.query(`SELECT count(*) FROM public.incoming_insurance_records`);
  const observer = client(database);
  await observer.connect();
  const t1 = Date.now();
  let done = false;
  const mig = db.query(DDL).then(() => { done = true; });
  const seen = new Map();
  while (!done && Date.now() - t1 < 400) {
    const r = await observer.query(
      `SELECT l.mode, l.granted FROM pg_locks l JOIN pg_class c ON c.oid = l.relation
        WHERE c.relname = 'incoming_insurance_records'`);
    for (const x of r.rows) seen.set(x.mode, x.granted);
    await sleep(2);
  }
  const waiting = Date.now() - t1;
  const locks = [...seen].map(([mode, granted]) => ({ mode, granted }));
  await reader.query('COMMIT');
  await mig;
  const readerHold = Date.now() - t1;
  console.log(`reader holding a transaction: migration waited ${ms(waiting)} for it (lock ${locks.map((l) => l.mode + (l.granted ? ' granted' : ' NOT granted')).join(', ') || 'not captured'}), finished ${ms(readerHold)} after the reader committed`);
  await observer.end();

  // C) with a concurrent writer: how long an INSERT is blocked
  const writer = client(database);
  await writer.connect();
  await db.query(`DROP INDEX IF EXISTS public.uq_incoming_one_per_request`);
  await db.query(`ALTER TABLE public.incoming_insurance_records DROP COLUMN IF EXISTS row_key`);
  const mig2 = db.query(DDL);
  const t2 = Date.now();
  await writer.query(
    `INSERT INTO public.incoming_insurance_records (import_id, company_account, form_type, national_id, employee_code, employee_name)
     VALUES ((SELECT id FROM import_logs LIMIT 1),'E.G','س1','29001999999999','9999','صف وقت الترقية')`);
  const writerWait = Date.now() - t2;
  await mig2;
  console.log(`concurrent INSERT: blocked ${ms(writerWait)}`);

  // D) the phases, timed separately on a fresh copy of the same table
  await db.query(`CREATE TABLE public.phase_copy AS SELECT * FROM public.incoming_insurance_records`);
  const phase = async (sql) => { const s = Date.now(); await db.query(sql); return Date.now() - s; };
  const p1 = await phase(`DROP INDEX IF EXISTS public.uq_incoming_one_per_request`);
  const p2 = await phase(`ALTER TABLE public.phase_copy DROP COLUMN IF EXISTS row_key`);
  const p3 = await phase(`ALTER TABLE public.phase_copy ADD COLUMN row_key TEXT GENERATED ALWAYS AS (
      (CASE WHEN NULLIF(regexp_replace(COALESCE(national_id,''),'\\D','','g'),'') IS NULL
            THEN 'row:' || id::text
            ELSE 'nid:' || COALESCE(NULLIF(regexp_replace(COALESCE(national_id,''),'\\D','','g'),''),
                                    'code:' || NULLIF(btrim(COALESCE(employee_code,'')),''),
                                    'name:' || NULLIF(btrim(COALESCE(employee_name,'')),'')) END)
      || '|' || UPPER(COALESCE(company_account,'')) || '|' || COALESCE(form_type,'')
      || '|' || COALESCE(record_date,'') || '|' || COALESCE(subscription_start_date,'')
      || '|' || COALESCE(insurance_status,'')) STORED`);
  const p4 = await phase(`CREATE UNIQUE INDEX ON public.phase_copy(row_key)`);
  await db.query(`DROP TABLE public.phase_copy`);
  console.log(`phases: drop index ${ms(p1)}, drop column ${ms(p2)}, add generated column (table rewrite) ${ms(p3)}, unique index ${ms(p4)}`);

  await reader.end();
  await writer.end();
  await db.end();
  return { alone, readerWait: waiting, writerWait, p3, p4 };
}

const at20k = await measure('m20k', 20003, 'production count');
const at200k = await measure('m200k', 200300, '10x production');

console.log('\n── summary ───────────────────────────────────────────────────────────');
console.log(`20,003 rows : migration ${ms(at20k.alone)}, reader blocked ${ms(at20k.readerWait)}, INSERT blocked ${ms(at20k.writerWait)}, rewrite ${ms(at20k.p3)}, index ${ms(at20k.p4)}`);
console.log(`200,300 rows: migration ${ms(at200k.alone)}, reader blocked ${ms(at200k.readerWait)}, INSERT blocked ${ms(at200k.writerWait)}, rewrite ${ms(at200k.p3)}, index ${ms(at200k.p4)}`);
console.log('The lock is ACCESS EXCLUSIVE on incoming_insurance_records for the whole migration: a generated column');
console.log('cannot be added without rewriting the table, and the column is dropped and re-added in the same transaction.');
console.log('Every reader and every writer of that table waits for it.');

await ep.stop();
