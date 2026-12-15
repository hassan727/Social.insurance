// Migration 20261215000004..000007, proven by behaviour and by rollback:
//   stage A  the four migrations are NOT applied  -> the old behaviour
//   stage B  applied                              -> the new behaviour
//   stage C  their .down.sql files, in reverse     -> the old behaviour again, same answers as A
//   stage D  applied again                         -> the new behaviour again, same answers as B
// Real PostgreSQL (embedded, unprivileged, synthetic fixtures only, no production access).
//   node --test test/migration-rollback.test.mjs
import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';
import { readFileSync, readdirSync, rmSync } from 'fs';

const MIG_DIR = new URL('../supabase/migrations/', import.meta.url).pathname;
const PORT = 5900 + (process.pid % 90);
const FOUR = [
  '20261215000004_edit_master_core_shared_code.sql',
  '20261215000005_master_guard_and_transfers_shared_codes.sql',
  '20261215000006_matching_stops_treating_code_as_identity.sql',
  '20261215000007_source_row_log_null_raw_data.sql',
];

let failures = 0;
const check = (name, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  (' + extra + ')' : ''}`);
  if (!cond) failures++;
};

rmSync('/tmp/pg-migration-rollback', { recursive: true, force: true });
const ep = new EmbeddedPostgres({
  databaseDir: '/tmp/pg-migration-rollback',
  user: 'postgres',
  password: 'postgres',
  port: PORT,
  persistent: false,
});
await ep.initialise();
await ep.start();
await ep.createDatabase('rollback');
const db = new pg.Client({ host: '127.0.0.1', port: PORT, user: 'postgres', password: 'postgres', database: 'rollback' });
await db.connect();
await db.query(`CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN;`);

const one = async (sql, params) => (await db.query(sql, params)).rows[0];
const all = async (sql, params) => (await db.query(sql, params)).rows;

// ── every migration before 000004 ──────────────────────────────────────────
const ups = readdirSync(MIG_DIR)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql') && !f.startsWith('20261128000005'))
  .sort();
for (const f of ups.filter((f) => f < FOUR[0])) {
  await db.query(readFileSync(MIG_DIR + f, 'utf8'));
}
console.log(`applied ${ups.filter((f) => f < FOUR[0]).length} migrations (everything before 000004)`);

const EG = (await one(`SELECT id FROM company_accounts WHERE account_code='EG'`)).id;
const MG = (await one(`SELECT id FROM company_accounts WHERE account_code='MG'`)).id;
const label = (id) => (id === EG ? 'E.G' : 'M.G');

// ── one fixture set per stage, so the stages never share rows ──────────────
let seq = 0;
const nid = () => '29' + String(100000000000 + ++seq).slice(-12);
const code = () => String(5000 + ++seq);

async function fixtures() {
  const mk = async (accountId, { nationalId, employeeCode, name }) =>
    (await one(
      `INSERT INTO employees_master (company_account, national_id, employee_code, employee_name, current_status)
       VALUES ($1,$2,$3,$4,'Active') RETURNING id, person_id, employee_code`,
      [label(accountId), nationalId, employeeCode, name]
    ));

  // p1: two people in E.G share a code
  const sharedCode = code();
  const p1a = await mk(EG, { nationalId: nid(), employeeCode: sharedCode, name: 'أحمد محمد علي' });
  const p1b = await mk(EG, { nationalId: nid(), employeeCode: code(), name: 'كريم عادل منصور' });
  // p2: a row with a filled code that an upload tries to overwrite
  const p2 = await mk(EG, { nationalId: nid(), employeeCode: code(), name: 'محمد حسن سيد' });
  // p3: a new employee with no code yet, promoted by an upload
  const p3 = await mk(EG, { nationalId: nid(), employeeCode: null, name: 'سيد إبراهيم فؤاد' });
  // p4: the same code in two accounts, two different people
  const transferCode = code();
  const p4 = await mk(EG, { nationalId: nid(), employeeCode: transferCode, name: 'منتقل بين الحسابين' });
  await mk(MG, { nationalId: nid(), employeeCode: transferCode, name: 'صاحب الكود في الشركة التانية' });
  // p5: a payroll row that carries a code and no national id
  const p5code = p1a.employee_code;
  const log = (await one(`INSERT INTO import_logs (source_type, file_name, period_year, period_month)
                           VALUES ('monthly_payroll','rollback.xlsx',2026,10) RETURNING id`)).id;
  await db.query(
    `INSERT INTO monthly_payroll_records (import_id, period_year, period_month, national_id, employee_code, employee_name, account_id)
     VALUES ($1,2026,10,NULL,$2,'أحمد محمد علي',$3)`,
    [log, p5code, EG]
  );
  // p7: a payroll row whose raw_data is JSON null
  await db.query(
    `INSERT INTO monthly_payroll_records (import_id, period_year, period_month, national_id, employee_code, employee_name, account_id, raw_data)
     VALUES ($1,2026,11,$2,$3,'صف بلا بيانات خام',$4,NULL)`,
    [log, nid(), code(), EG]
  );
  return { p1a, p1b, p2, p3, p4, p5code, log };
}

// ── the probes: each one asks the same question in every stage ─────────────
async function probes(f) {
  const out = {};

  // p1 — edit_master_core gives someone a code another employee already holds
  const edit = await one(`SELECT public.edit_master_core($1,$2,$3,$4,'tester','rollback probe') AS r`,
    [f.p1b.id, 'كريم عادل منصور', (await one(`SELECT national_id FROM employees_master WHERE id=$1`, [f.p1b.id])).national_id, f.p1a.employee_code]);
  out.edit_shared_code = { success: edit.r.success, error: edit.r.error ?? null, shared: Array.isArray(edit.r.code_shared_with) ? edit.r.code_shared_with.length : null };

  // p2 — an upload writes a new code over a code that already has a value
  await db.query(`UPDATE employees_master SET employee_code='9999' WHERE id=$1`, [f.p2.id]);
  const afterUpload = (await one(`SELECT employee_code FROM employees_master WHERE id=$1`, [f.p2.id])).employee_code;
  out.upload_overwrite = afterUpload === '9999' ? 'overwritten' : 'kept';

  // p3 — an upload fills the empty code of a new employee (the promotion)
  await db.query(`UPDATE employees_master SET employee_code=$2 WHERE id=$1`, [f.p3.id, '9100']);
  out.promotion_history = Number((await one(
    `SELECT count(*)::int c FROM employee_history WHERE employee_id=$1 AND change_type='code_assigned'`, [f.p3.id])).c);
  out.promotion_code = (await one(`SELECT employee_code FROM employees_master WHERE id=$1`, [f.p3.id])).employee_code;

  // p4 — a transfer into an account where someone else holds the same code
  const tr = await one(`SELECT public.confirm_account_transfer($1,'M.G',CURRENT_DATE,'account_transfer','rollback probe',NULL,'tester','E.G',NULL) AS r`, [f.p4.id]);
  out.transfer_shared_code = { success: tr.r.success ?? null, error: tr.r.error ?? null };

  // p5 — a payroll row with a code and no national id
  const mm = await one(`SELECT cls, tgt FROM public.monthly_row_match($1, NULL) mm WHERE mm.id = (
      SELECT id FROM monthly_payroll_records WHERE account_id=$1 AND period_month=10 AND employee_code=$2 LIMIT 1)`, [EG, f.p5code]);
  out.code_only_row = { cls: mm?.cls ?? null, linked: mm?.tgt != null };

  // p6 — resolve_person_without_nid for a row with a code and a name and no national id
  const rp = await one(`SELECT basis FROM public.resolve_person_without_nid($1,$2,'أحمد محمد علي',NULL)`, [EG, f.p5code]);
  out.resolve_no_nid = rp.basis;

  // p7 — an UPDATE of a row whose raw_data is JSON null
  try {
    await db.query(`UPDATE monthly_payroll_records SET employee_name='اسم متغير' WHERE account_id=$1 AND period_month=11 AND raw_data IS NULL`, [EG]);
    out.null_raw_data_update = 'ok';
  } catch (e) {
    out.null_raw_data_update = /jsonb_object_keys/.test(e.message) ? 'crash:jsonb_object_keys' : 'crash:' + String(e.message).split('\n')[0];
  }

  return out;
}

const stageA = await probes(await fixtures());
console.log('\nstage A (000004..000007 not applied):', JSON.stringify(stageA));

for (const f of FOUR) await db.query(readFileSync(MIG_DIR + f, 'utf8'));
const stageB = await probes(await fixtures());
console.log('stage B (applied):                    ', JSON.stringify(stageB));

for (const f of [...FOUR].reverse()) {
  await db.query(readFileSync(MIG_DIR + f.replace(/\.sql$/, '.down.sql'), 'utf8'));
}
const stageC = await probes(await fixtures());
console.log('stage C (after every down):           ', JSON.stringify(stageC));

for (const f of FOUR) await db.query(readFileSync(MIG_DIR + f, 'utf8'));
const stageD = await probes(await fixtures());
console.log('stage D (re-applied):                 ', JSON.stringify(stageD));

// ── the four migrations do what they claim ─────────────────────────────────
check('A: a shared code is refused before 000004', stageA.edit_shared_code.error === 'code_taken', JSON.stringify(stageA.edit_shared_code));
check('B: a shared code is allowed after 000004, and the holders are reported',
  stageB.edit_shared_code.success === true && stageB.edit_shared_code.shared >= 1, JSON.stringify(stageB.edit_shared_code));
check('A: an upload overwrites a filled code before 000005', stageA.upload_overwrite === 'overwritten', String(stageA.upload_overwrite));
check('B: an upload can no longer overwrite a filled code', stageB.upload_overwrite === 'kept', String(stageB.upload_overwrite));
check('A: a promotion writes no code_assigned history', stageA.promotion_history === 0, String(stageA.promotion_history));
check('B: a promotion writes one code_assigned history row', stageB.promotion_history === 1, String(stageB.promotion_history));
check('A: a transfer is blocked by uid_collision before 000005', stageA.transfer_shared_code.error === 'uid_collision', JSON.stringify(stageA.transfer_shared_code));
check('B: a shared code no longer blocks the transfer', stageB.transfer_shared_code.error === null, JSON.stringify(stageB.transfer_shared_code));
check('A: a code-only row is classified code_only and linked before 000006',
  stageA.code_only_row.cls === 'code_only' && stageA.code_only_row.linked === true, JSON.stringify(stageA.code_only_row));
check('B: a code-only row is review_code_only and links nothing',
  stageB.code_only_row.cls === 'review_code_only' && stageB.code_only_row.linked === false, JSON.stringify(stageB.code_only_row));
check('A: code + name resolves a person before 000006', stageA.resolve_no_nid === 'code_and_name', String(stageA.resolve_no_nid));
check('B: code + name no longer resolves a person', stageB.resolve_no_nid === 'review', String(stageB.resolve_no_nid));
check('A: a NULL raw_data update crashes before 000007', stageA.null_raw_data_update === 'crash:jsonb_object_keys', stageA.null_raw_data_update);
check('B: a NULL raw_data update succeeds after 000007', stageB.null_raw_data_update === 'ok', stageB.null_raw_data_update);

// ── the rollback returns the old behaviour, answer for answer ──────────────
check('C: every down restores the old answers exactly', JSON.stringify(stageC) === JSON.stringify(stageA),
  JSON.stringify(stageC));
check('D: re-applying restores the new answers exactly', JSON.stringify(stageD) === JSON.stringify(stageB),
  JSON.stringify(stageD));

console.log(failures === 0 ? '\nMIGRATION ROLLBACK PASSED' : `\n${failures} FAILURE(S)`);
await db.end();
await ep.stop();
process.exit(failures === 0 ? 0 : 1);
