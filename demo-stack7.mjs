// LOCAL DEMO STACK — synthetic data only, no production access.
// Embedded PostgreSQL + every repo migration + PostgREST + one seeded employee,
// so the Next app can be opened and screenshotted locally.
import { createRequire } from 'node:module';
const require = createRequire('/tmp/repo/package.json');
const { default: EmbeddedPostgres } = await import('/tmp/repo/node_modules/embedded-postgres/dist/index.js');
const pg = require('pg');
import { readFileSync, readdirSync, writeFileSync } from 'fs';
import { spawn } from 'child_process';
import crypto from 'crypto';
import http from 'http';

const MIG = new URL('file:///tmp/repo/supabase/migrations/', import.meta.url).pathname;
const PG_PORT = 5571;

const ep = new EmbeddedPostgres({
  databaseDir: '/tmp/pg-demo3',
  user: 'postgres',
  password: 'postgres',
  port: PG_PORT,
  persistent: false,
  initdbFlags: ['--encoding=UTF8', '--locale=C'],
});
await ep.initialise();
await ep.start();
await ep.createDatabase('demo');
const db = new pg.Client({ host: '127.0.0.1', port: PG_PORT, user: 'postgres', password: 'postgres', database: 'demo' });
await db.connect();
await db.query(`CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN;
  CREATE ROLE service_role NOLOGIN BYPASSRLS;
  CREATE ROLE authenticator NOINHERIT LOGIN PASSWORD 'authpw';
  GRANT anon, authenticated, service_role TO authenticator;`);

for (const f of readdirSync(MIG).filter((x) => x.endsWith('.sql') && !x.endsWith('.down.sql')).sort()) {
  if (f.startsWith('20261128000005')) continue;
  await db.query(readFileSync(MIG + f, 'utf8'));
}
await db.query(`GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
  GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO service_role;
  GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO service_role;
  GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO service_role;`);

// ── one employee, production-shaped ────────────────────────────────────────
const EMP = 'c0ffee00-0000-4000-8000-000000000001';
const NID = '29001011234567';
const CODE = '1001';

await db.query(
  `INSERT INTO employees_master
     (id, company_account, account_id, employee_code, national_id, employee_name, current_status,
      current_job_title, current_region, current_department, hire_date, insurance_number,
      insurance_job_title, insurance_status, insurance_start_date, phone_number)
   VALUES ($1,'E.G',1,$2,$3,'أحمد محمد علي','Active',
      'فني','القاهرة','الإدارة الهندسية','2019-05-01','1234567',
      'فني','مؤمن عليه','2019-06-01','1277174015')`,
  [EMP, CODE, NID]
);

// ── phones from three sheets: two of them the same number, one different ─────
await db.query(`INSERT INTO employee_contacts (national_id, employee_code, employee_name, kind, value, source_sheet, source_column)
 VALUES ($1,$2,'أحمد محمد علي','phone','1277174015','غاز — Database','رقم الهاتف'),
        ($1,$2,'أحمد محمد علي','phone','01277174015','غاز — New','رقم الهاتف'),
        ($1,$2,'أحمد محمد علي','phone','1099998888','غاز — شيت المناقضات','رقم الهاتف')`,[NID,CODE]);

const sheets = Object.fromEntries(
  (await db.query(`SELECT sheet_name, id FROM dynamic_sheets`)).rows.map((r) => [r.sheet_name, r.id])
);

const log = (
  await db.query(
    `INSERT INTO import_logs (source_type, file_name, sheet_name, period_year, period_month, account_id, total_rows_read, rows_accepted, rows_rejected, notes)
     VALUES ('sheet','Database - Gas.xlsx','Database',2026,11,1,1,1,0,'demo') RETURNING id`
  )
).rows[0].id;

await db.query(
  `INSERT INTO sheet_data (sheet_id, employee_id, import_id, row_data, row_code, row_national_id, row_name, row_number, is_latest)
   VALUES ($1,$2,$3,$4::jsonb,$5,$6,'أحمد محمد علي',2,true)`,
  [
    sheets['Database'],
    EMP,
    log,
    JSON.stringify({
      الكود: CODE,
      'الرقم القومى': NID,
      الوظيفه: 'فني',
      المنطقه: 'القاهرة',
      الاداره: 'الإدارة الهندسية',
      'تاريخ استلام العمل': '2019-05-01',
      'رقم الهاتف': '',
    }),
    CODE,
    NID,
  ]
);

await db.query(
  `INSERT INTO sheet_data (sheet_id, employee_id, import_id, row_data, row_code, row_national_id, row_name, row_number, is_latest)
   VALUES ($1,$2,$3,$4::jsonb,$5,$6,'أحمد محمد علي',4,true)`,
  [
    sheets['ارقام وارد التامين'],
    EMP,
    log,
    JSON.stringify({
      'الرقم القومى': NID,
      'الرقم التامينى': '1234567',
      'الوظيفه في التامينات': 'فني',
      'تاريخ بدايه الاشتراك': '2019-06-01',
      'الاجر التامينى': '7000',
      'طريقه التوريد': 'مكتب التأمينات',
      'رقم CRM': 'REF-2026-118',
      'الحاله التامينيه': 'مؤمن عليه',
    }),
    CODE,
    NID,
  ]
);

await db.query(`INSERT INTO sheet_data (sheet_id, employee_id, import_id, row_data, row_national_id, row_number, is_latest)
  VALUES ($1,$2,$3,$4::jsonb,$5,5,true)`,
  [sheets['New'], EMP, log, JSON.stringify({ 'رقم الهاتف': '' }), NID]);

await db.query(
  `INSERT INTO incoming_insurance_records
     (employee_code, employee_name, national_id, company_account, form_type, record_date,
      subscription_start_date, insurance_status, insurance_number, job_title, insurance_job_title,
      supply_method, crm_number, process_id)
   VALUES ($1,'أحمد محمد علي',$2,'E.G','س1',DATE '2026-11-03',DATE '2019-06-01','مؤمن عليه','1234567','فني','فني','مكتب التأمينات','REF-2026-118','demo-s1')`,
  [CODE, NID]
);

await db.query(`INSERT INTO incoming_insurance_records (employee_code, employee_name, national_id, company_account, form_type, record_date, insurance_status, process_id)
  VALUES ($1,'أحمد محمد علي',$2,'E.G','س1','2026-11-04','تم التوريد','demo-supply')`, [CODE,NID]);

// ── case B: an exit form (س6) with a date ──────────────────────────────────
const EMPB='c0ffee00-0000-4000-8000-000000000002', NIDB='29001011234568', CODEB='1002';
await db.query(`INSERT INTO employees_master (id, company_account, account_id, employee_code, national_id, employee_name, current_status, current_job_title, current_region, current_department, hire_date, insurance_number, insurance_status, insurance_start_date)
 VALUES ($1,'E.G',1,$2,$3,'سامي عبد الله','Active','فني','القاهرة','الإدارة الهندسية','2018-03-01','7654321','غير مؤمن','2018-04-01')`,[EMPB,CODEB,NIDB]);
await db.query(`INSERT INTO incoming_insurance_records (employee_code, employee_name, national_id, company_account, form_type, record_date, subscription_start_date, subscription_end_date, insurance_status, insurance_number, process_id)
 VALUES ($1,'سامي عبد الله',$2,'E.G','س6',DATE '2026-11-14',DATE '2018-04-01',DATE '2026-11-14','غير مؤمن','7654321','demo-s6')`,[CODEB,NIDB]);
// case B also gets sheet rows, so the profile page renders end to end
await db.query(
  `INSERT INTO sheet_data (sheet_id, employee_id, import_id, row_data, row_code, row_national_id, row_name, row_number, is_latest)
   VALUES ($1,$2,$3,$4::jsonb,$5,$6,'سامي عبد الله',2,true)`,
  [sheets['Database'], EMPB, log, JSON.stringify({ 'الكود': CODEB, 'الرقم القومى': NIDB, 'الوظيفه': 'فني', 'المنطقه': 'القاهرة', 'تاريخ استلام العمل': '2018-03-01' }), CODEB, NIDB]
);
await db.query(
  `INSERT INTO sheet_data (sheet_id, employee_id, import_id, row_data, row_code, row_national_id, row_name, row_number, is_latest)
   VALUES ($1,$2,$3,$4::jsonb,$5,$6,'سامي عبد الله',4,true)`,
  [sheets['ارقام وارد التامين'], EMPB, log, JSON.stringify({ 'الرقم القومى': NIDB, 'الرقم التامينى': '7654321', 'نوع الاستماره': 'س6', 'تاريخ بدايه الاشتراك': '2018-04-01', 'تاريخ نهايه الاشتراك': '2026-11-14', 'الحاله التامينيه': 'غير مؤمن' }), CODEB, NIDB]
);

// ── case C: no form on record at all ──────────────────────────────────────
const EMPC='c0ffee00-0000-4000-8000-000000000003', NIDC='29001011234569', CODEC='1003';
await db.query(`INSERT INTO employees_master (id, company_account, account_id, employee_code, national_id, employee_name, current_status, current_job_title, current_region, current_department, hire_date, insurance_status)
 VALUES ($1,'E.G',1,$2,$3,'هشام محمود','Active','عامل','الجيزة','الإدارة الهندسية','2020-01-15','تم التوريد')`,[EMPC,CODEC,NIDC]);
await db.query(`INSERT INTO incoming_insurance_records (employee_code, employee_name, national_id, company_account, form_type, record_date, insurance_status, process_id)
 VALUES ($1,'هشام محمود',$2,'E.G',NULL,DATE '2026-10-20','تم التوريد','demo-noform')`,[CODEC,NIDC]);

// ── case D: the one-day shift this repair exists for ──────────────────────
const EMPD='c0ffee00-0000-4000-8000-000000000004', NIDD='29001011234570', CODED='1004';
await db.query(`INSERT INTO employees_master (id, company_account, account_id, employee_code, national_id, employee_name, current_status, current_job_title, hire_date)
 VALUES ($1,'E.G',1,$2,$3,'سعد محمد شحاتة محمد','Active','براد منتج',DATE '2018-07-31')`,[EMPD,CODED,NIDD]);
const logD=(await db.query(`INSERT INTO import_logs (source_type, file_name, sheet_name, period_year, period_month, account_id, total_rows_read, rows_accepted, rows_rejected, notes)
 VALUES ('sheet','Database - Gas.xlsx','Database',2026,11,1,1,1,0,'demo-shift') RETURNING id`)).rows[0].id;
await db.query(`INSERT INTO sheet_data (sheet_id, employee_id, import_id, row_data, row_code, row_national_id, row_name, row_number, is_latest)
 VALUES ($1,$2,$3,$4::jsonb,$5,$6,'سعد محمد شحاتة محمد',3,true)`,
 [sheets['Database'], EMPD, logD, JSON.stringify({ 'الكود': CODED, 'الرقم القومى': NIDD, 'تاريخ استلام العمل': '2018-08-01' }), CODED, NIDD]);

const pay = (
  await db.query(
    `INSERT INTO import_logs (source_type, file_name, sheet_name, period_year, period_month, account_id, total_rows_read, rows_accepted, rows_rejected, notes)
     VALUES ('monthly_payroll','EG NOV.xlsx','مرتبات نوفمبر',2026,11,1,1,1,0,'demo') RETURNING id`
  )
).rows[0].id;

await db.query(
  `INSERT INTO monthly_payroll_records
     (import_id, period_year, period_month, national_id, employee_code, employee_name, job_title, account_id, raw_data)
   VALUES ($1,2026,11,$2,$3,'أحمد محمد علي','فني',1,$4::jsonb)`,
  [pay, NID, CODE, JSON.stringify({ 'صافي التحويل': 9200, insurance_job_title: 'مراقب سلامة', status: 'Active', الشهر: 11, السنه: 2026 })]
);

const official = (await db.query(`INSERT INTO official_print_imports (file_name,sheet_name)
 VALUES ('Official-demo.xlsx','برنت العمالة') RETURNING id`)).rows[0].id;
await db.query(`INSERT INTO official_print_rows (import_id,national_id,insurance_number,insurance_job_title,company_account)
 VALUES ($1,$2,'5551212','مراقب سلامة','E.G')`, [official,NID]);

// a hand edit on one field: the card must show «تعديل يدوي» under it
const manual = (
  await db.query(`SELECT public.set_manual_override($1,'current_job_title','مهندس أول','حسن') AS r`, [EMP])
).rows[0].r;

if (process.env.DEMO_OVERRIDE_PHONE === '1') {
  await db.query(`SELECT public.set_manual_override($1,'phone_number','01212121212','حسن')`, [EMP]);
}

const eff = (
  await db.query(`SELECT field_name, effective_value, value_origin, source_sheet, is_manual FROM public.employee_effective_fields($1) ORDER BY field_name`, [EMP])
).rows;

writeFileSync('/tmp/demo-emp.txt', EMP);

const JWT_SECRET = 'demo-local-stack-secret-0123456789abcdef';
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const head = b64({ alg: 'HS256', typ: 'JWT' });
const body = b64({ role: 'service_role', iss: 'supabase-demo', exp: Math.floor(Date.now() / 1000) + 86400 });
const sig = crypto.createHmac('sha256', JWT_SECRET).update(head + '.' + body).digest('base64url');
writeFileSync('/tmp/demo-token.txt', head + '.' + body + '.' + sig);

writeFileSync(
  '/tmp/postgrest-demo.conf',
  `db-uri = "postgres://authenticator:authpw@127.0.0.1:${PG_PORT}/demo"
db-schemas = "public"
db-anon-role = "service_role"
jwt-secret = "${JWT_SECRET}"
server-host = "127.0.0.1"
server-port = 3011
`
);

const pr = spawn('/tmp/postgrest', ['/tmp/postgrest-demo.conf'], { stdio: ['ignore', 'pipe', 'pipe'] });
pr.stdout.on('data', (d) => process.stdout.write('[postgrest] ' + d));
pr.stderr.on('data', (d) => process.stdout.write('[postgrest-err] ' + d));
await new Promise((r) => setTimeout(r, 2500));

// supabase-js prefixes every call with /rest/v1 — strip it and forward to PostgREST.
http
  .createServer((req, res) => {
    const target = req.url.replace(/^\/rest\/v1/, '');
    const p = http.request(
      { host: '127.0.0.1', port: 3011, path: target, method: req.method, headers: req.headers },
      (r) => {
        res.writeHead(r.statusCode, r.headers);
        r.pipe(res);
      }
    );
    p.on('error', () => {
      res.statusCode = 502;
      res.end();
    });
    req.pipe(p);
  })
  .listen(3017, '127.0.0.1');

console.log('EMPLOYEE_ID=' + EMP);
console.log('EMP_B=' + EMPB + ' EMP_C=' + EMPC);
console.log('manual override:', JSON.stringify(manual));
console.log('effective fields:');
for (const e of eff) console.log('  ', JSON.stringify(e));
const probe = await fetch(`http://127.0.0.1:3011/employees_master?select=id,employee_name&id=eq.${EMP}`).then((r) => r.text());
console.log('postgrest probe:', probe);
console.log('STACK READY');
await new Promise(() => {});
