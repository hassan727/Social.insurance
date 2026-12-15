// 20261215000008: does the rollback really restore the old row_key, and does it fail loudly
// when it cannot? Real PostgreSQL (embedded), synthetic rows only.
//   node test/incoming-row-key-rollback.test.mjs
import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';
import { readFileSync, readdirSync, rmSync } from 'fs';

const MIG_DIR = new URL('../supabase/migrations/', import.meta.url).pathname;
const MIG = '20261215000008_incoming_rows_keyed_by_national_id.sql';
const DOWN = MIG.replace(/\.sql$/, '.down.sql');
const PORT = 5600 + (process.pid % 300);

let failures = 0;
const check = (name, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  (' + extra + ')' : ''}`);
  if (!cond) failures++;
};

rmSync('/tmp/pg-incoming-key', { recursive: true, force: true });
const ep = new EmbeddedPostgres({
  databaseDir: '/tmp/pg-incoming-key',
  user: 'postgres',
  password: 'postgres',
  port: PORT,
  persistent: false,
});
await ep.initialise();
await ep.start();
await ep.createDatabase('k');

const connect = (database) => new pg.Client({ host: '127.0.0.1', port: PORT, user: 'postgres', password: 'postgres', database });
const db = connect('k');
await db.connect();
await db.query(`CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN;`);

const ups = readdirSync(MIG_DIR)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql') && !f.startsWith('20261128000005'))
  .sort();
for (const f of ups.filter((f) => f < MIG)) await db.query(readFileSync(MIG_DIR + f, 'utf8'));

const rows = async () => (await db.query(`SELECT id, row_key FROM public.incoming_insurance_records ORDER BY id`)).rows.map((r) => r.id + '=' + r.row_key);
const keys = async () => (await db.query(`SELECT row_key FROM public.incoming_insurance_records ORDER BY row_key`)).rows.map((r) => r.row_key);

// ── fixtures: every shape the old key can take ─────────────────────────────
const log = (await db.query(`INSERT INTO import_logs (source_type, file_name) VALUES ('monthly_insurance','k.xlsx') RETURNING id`)).rows[0].id;
const person = (await db.query(`INSERT INTO persons DEFAULT VALUES RETURNING id`)).rows[0].id;
const ins = (cols, vals) => db.query(
  `INSERT INTO public.incoming_insurance_records (import_id, company_account, form_type, record_date, subscription_start_date, insurance_status${cols})
   VALUES ($1,'E.G','س1','2026-10-01','2026-09-01','تم التوريد'${vals})`, [log]);

await ins(', person_id, national_id, employee_code, employee_name', `, '${person}', '29001011234567', '1001', 'أحمد محمد علي'`);
await ins(', national_id, employee_code, employee_name', `, '290 0101 1234568', '1002', 'محمد حسن سيد'`);
await ins(', employee_code, employee_name', `, '1003', 'سيد إبراهيم فؤاد'`);
await ins(', employee_name', `, 'اسم بس من غير كود'`);
await ins('', '');
await ins(', national_id, employee_code, employee_name', `, '29001011234569', '1001', 'أحمد محمد علي'`);
const seeded = await rows();
console.log(`seeded ${seeded.length} incoming rows`);

// ── 1. the up changes the key ──────────────────────────────────────────────
await db.query(readFileSync(MIG_DIR + MIG, 'utf8'));
const afterUp = await rows();
check('the up migration changes the key for the normalised national ID',
  afterUp.filter((k) => !seeded.includes(k)).length >= 1, `${seeded.length} -> ${afterUp.length} rows`);

// ── 2. the down restores the exact baseline key ────────────────────────────
await db.query(readFileSync(MIG_DIR + DOWN, 'utf8'));
const afterDown = await rows();
check('the down restores every row_key byte for byte', JSON.stringify(afterDown) === JSON.stringify(seeded),
  JSON.stringify(afterDown) === JSON.stringify(seeded) ? '' : JSON.stringify(afterDown.slice(0, 3)));

// ── 3. and the down is a real expression, not a copy: a row written AFTER the
//      rollback gets the old key too (the column is generated, not filled once) ──
await ins(', national_id, employee_code, employee_name', `, '290-0101-1234570', '1004', 'صف بعد الرجوع'`);
const fresh = (await db.query(`SELECT row_key FROM public.incoming_insurance_records ORDER BY created_at DESC LIMIT 1`)).rows[0].row_key;
check('a row inserted after the rollback gets the OLD key shape (raw national ID, nid: prefix)',
  fresh.startsWith('nid:290-0101-1234570'), fresh);

// ── 4. the collision case: the down must fail, not merge two rows into one key ──
await db.query(`DELETE FROM public.incoming_insurance_records`);
await db.query(readFileSync(MIG_DIR + MIG, 'utf8'));   // back to the new key
const log2 = (await db.query(`INSERT INTO import_logs (source_type, file_name) VALUES ('monthly_insurance','c.xlsx') RETURNING id`)).rows[0].id;
const person2 = (await db.query(`INSERT INTO persons DEFAULT VALUES RETURNING id`)).rows[0].id;
// One person, one operation, two national IDs: the old key collapses them (person_id first),
// the new key keeps them apart (normalised national ID).
for (const n of ['29001011234771', '29001011234772']) {
  await db.query(
    `INSERT INTO public.incoming_insurance_records (import_id, person_id, company_account, form_type, record_date,
       subscription_start_date, insurance_status, national_id, employee_code, employee_name)
     VALUES ($1,$2,'E.G','س1','2026-10-01','2026-09-01','تم التوريد',$3,'1005','أحمد محمد علي')`,
    [log2, person2, n]
  );
}
let downErr = null;
try {
  await db.query(readFileSync(MIG_DIR + DOWN, 'utf8'));
} catch (e) {
  downErr = String(e.message).split('\n')[0];
  await db.query('ROLLBACK').catch(() => {});   // the failed down leaves its BEGIN open
}
check('the down fails loudly instead of merging two rows into one key', /duplicate key|unique/i.test(String(downErr)), String(downErr));
const stillTwo = (await db.query(`SELECT count(*)::int c FROM public.incoming_insurance_records`)).rows[0].c;
check('and no row was lost when it failed', stillTwo === 2, String(stillTwo));

console.log(failures === 0 ? '\nROW-KEY ROLLBACK PASSED' : `\n${failures} FAILURE(S)`);
await db.end();
await ep.stop();
process.exit(failures === 0 ? 0 : 1);
