// 20261215000005 — the identity trigger, compared old vs new through the write paths that
// actually run it. Two databases, one fixture script, one scenario script:
//   OLD  every migration before 20261215000004 (the trigger as it is in production today)
//   NEW  every migration, so assign_employee_identity() is the rewritten one
// For each path the identity itself is compared (person_id, person_uid, account_employee_uid,
// operating_no, employee_code, history rows), not only row counts.
// Real PostgreSQL (embedded, unprivileged, synthetic fixtures, no production access).
//   node --test test/identity-trigger-protocol.test.mjs
import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';
import { readFileSync, readdirSync, rmSync } from 'fs';

const MIG_DIR = new URL('../supabase/migrations/', import.meta.url).pathname;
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

rmSync('/tmp/pg-trigger-protocol', { recursive: true, force: true });
const PORT = 5620 + (process.pid % 200);
const ep = new EmbeddedPostgres({ databaseDir: '/tmp/pg-trigger-protocol', user: 'postgres', password: 'postgres', port: PORT, persistent: false });
await ep.initialise();
await ep.start();
await ep.createDatabase('olddb');
await ep.createDatabase('newdb');

const client = (database) => new pg.Client({ host: '127.0.0.1', port: PORT, user: 'postgres', password: 'postgres', database });
const ups = readdirSync(MIG_DIR)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql') && !f.startsWith('20261128000005'))
  .sort();

async function build(database, which) {
  const db = client(database);
  await db.connect();
  await db.query(`CREATE ROLE anon NOLOGIN`).catch(() => {});
  await db.query(`CREATE ROLE authenticated NOLOGIN`).catch(() => {});
  await db.query(`CREATE ROLE service_role NOLOGIN`).catch(() => {});
  const list = which === 'old' ? ups.filter((f) => f < FOUR[0]) : ups;
  for (const f of list) await db.query(readFileSync(MIG_DIR + f, 'utf8'));
  return db;
}

const oldDb = await build('olddb', 'old');
const newDb = await build('newdb', 'new');
console.log(`OLD built from ${ups.filter((f) => f < FOUR[0]).length} migrations, NEW from ${ups.length}`);

const q = (db) => async (sql, params) => (await db.query(sql, params)).rows;
const one = (db) => async (sql, params) => (await q(db)(sql, params))[0];

// ── one scenario set, run against both databases ───────────────────────────
let seq = 0;
const nid = () => '28' + String(100000000000 + ++seq).slice(-12);

async function runScenarios(db) {
  const row = one(db);
  const rows = q(db);
  const acc = async (code) => (await row(`SELECT id FROM company_accounts WHERE account_code=$1`, [code])).id;
  const EG = await acc('EG');
  const MG = await acc('MG');
  const out = {};

  const mk = async (accountText, { nationalId, employeeCode, name }) =>
    (await row(
      `INSERT INTO employees_master (company_account, national_id, employee_code, employee_name, current_status)
       VALUES ($1,$2,$3,$4,'Active') RETURNING id, person_id, person_uid, account_employee_uid, operating_no, employee_code`,
      [accountText, nationalId, employeeCode, name]
    ));

  // 1 — INSERT with a national id and a code
  const s1 = await mk('E.G', { nationalId: nid(), employeeCode: '1001', name: 'أحمد محمد علي' });
  out.insert_with_nid_and_code = { has_person: !!s1.person_id, uid: s1.account_employee_uid, code: s1.employee_code };

  // 2 — INSERT with no code (the new employee)
  const s2 = await mk('E.G', { nationalId: nid(), employeeCode: null, name: 'سيد إبراهيم فؤاد' });
  out.insert_no_code = { has_person: !!s2.person_id, code: s2.employee_code, uid: s2.account_employee_uid };

  // 3 — a repeated national id joins the same person
  const s3 = await mk('M.G', { nationalId: (await row(`SELECT national_id FROM employees_master WHERE id=$1`, [s1.id])).national_id, employeeCode: '3003', name: 'أحمد محمد علي' });
  out.repeat_nid_same_person = s3.person_id === s1.person_id && s3.person_uid === s1.person_uid;

  // 4 — an upload writes a new code over a code that already has a value
  await db.query(`UPDATE employees_master SET employee_code='9999' WHERE id=$1`, [s1.id]);
  out.upload_overwrite = (await row(`SELECT employee_code FROM employees_master WHERE id=$1`, [s1.id])).employee_code;

  // 5 — an upload fills the empty code of the new employee
  await db.query(`UPDATE employees_master SET employee_code='9100' WHERE id=$1`, [s2.id]);
  out.promotion = {
    code: (await row(`SELECT employee_code FROM employees_master WHERE id=$1`, [s2.id])).employee_code,
    code_assigned_history: Number((await row(`SELECT count(*)::int c FROM employee_history WHERE employee_id=$1 AND change_type='code_assigned'`, [s2.id])).c),
    uid: (await row(`SELECT account_employee_uid FROM employees_master WHERE id=$1`, [s2.id])).account_employee_uid,
  };

  // 6 — a manual edit (the one path allowed to change a filled code)
  await db.query(`SELECT public.edit_master_core($1,'أحمد محمد علي',$2,'7001','tester','protocol')`,
    [s1.id, (await row(`SELECT national_id FROM employees_master WHERE id=$1`, [s1.id])).national_id]);
  out.manual_edit_code = (await row(`SELECT employee_code FROM employees_master WHERE id=$1`, [s1.id])).employee_code;

  // 7 — the national id changes to one nobody holds
  const fresh = nid();
  await db.query(`SELECT public.edit_master_core($1,'أحمد محمد علي',$2,'7001','tester','protocol')`, [s1.id, fresh]);
  out.nid_change_new = {
    nid: (await row(`SELECT national_id FROM employees_master WHERE id=$1`, [s1.id])).national_id === fresh,
    person_kept: (await row(`SELECT person_id FROM employees_master WHERE id=$1`, [s1.id])).person_id === s1.person_id,
    nid_rows: Number((await row(`SELECT count(*)::int c FROM person_identifiers WHERE person_id=$1 AND kind='national_id' AND is_current`, [s1.person_id])).c),
  };

  // 8 — the national id changes to one another person holds: refused
  const other = await mk('E.G', { nationalId: nid(), employeeCode: '8001', name: 'محمد حسن سيد' });
  const stolen = (await row(`SELECT national_id FROM employees_master WHERE id=$1`, [other.id])).national_id;
  const theft = await row(`SELECT public.edit_master_core($1,'أحمد محمد علي',$2,'7001','tester','protocol') AS r`, [s1.id, stolen]);
  out.nid_change_taken = { error: theft.r.error ?? null, holder_named: !!theft.r.holder_name };

  // 9 — re-uploading the same row changes nothing about identity
  const before = await row(`SELECT person_id, person_uid, account_employee_uid, operating_no FROM employees_master WHERE id=$1`, [other.id]);
  await db.query(`UPDATE employees_master SET employee_name='محمد حسن سيد', employee_code='8001' WHERE id=$1`, [other.id]);
  const after = await row(`SELECT person_id, person_uid, account_employee_uid, operating_no FROM employees_master WHERE id=$1`, [other.id]);
  out.reupload_stable = JSON.stringify(before) === JSON.stringify(after);

  // 10 — an account change, no shared code involved
  const mv = await mk('E.G', { nationalId: nid(), employeeCode: '8100', name: 'منتقل بلا كود مشترك' });
  const tr = await row(`SELECT public.confirm_account_transfer($1,'M.G',CURRENT_DATE,'account_transfer','protocol',NULL,'tester','E.G',NULL) AS r`, [mv.id]);
  out.account_change = {
    success: tr.r.success ?? null,
    error: tr.r.error ?? null,
    account_now: (await row(`SELECT company_account FROM employees_master WHERE id=$1`, [mv.id])).company_account,
    person_kept: (await row(`SELECT person_id FROM employees_master WHERE id=$1`, [mv.id])).person_id === mv.person_id,
  };

  // 11 — an account change where the target account already has that code
  const sharedCode = '8200';
  const mover = await mk('E.G', { nationalId: nid(), employeeCode: sharedCode, name: 'صاحب كود مشترك' });
  await mk('M.G', { nationalId: nid(), employeeCode: sharedCode, name: 'صاحب نفس الكود في م.ج' });
  const tr2 = await row(`SELECT public.confirm_account_transfer($1,'M.G',CURRENT_DATE,'account_transfer','protocol',NULL,'tester','E.G',NULL) AS r`, [mover.id]);
  out.account_change_shared_code = { success: tr2.r.success ?? null, error: tr2.r.error ?? null };

  // 12 — a mid-transaction failure leaves no trace
  const victim = await mk('E.G', { nationalId: nid(), employeeCode: '8300', name: 'موظف معاملة فاشلة' });
  const historyBefore = Number((await row(`SELECT count(*)::int c FROM employee_history WHERE employee_id=$1`, [victim.id])).c);
  await db.query('BEGIN');
  try {
    await db.query(`UPDATE employees_master SET employee_code='8301' WHERE id=$1`, [victim.id]);
    await db.query(`INSERT INTO employees_master (person_id, company_account, national_id, employee_code, employee_name)
                    VALUES ($1,'E.G',$2,'8400','صف مكرر عمدًا')`, [victim.person_id, nid()]);
    await db.query('COMMIT');
  } catch {
    await db.query('ROLLBACK');
  }
  out.mid_transaction_failure = {
    code: (await row(`SELECT employee_code FROM employees_master WHERE id=$1`, [victim.id])).employee_code,
    history_rows: Number((await row(`SELECT count(*)::int c FROM employee_history WHERE employee_id=$1`, [victim.id])).c) - historyBefore,
  };

  // 13 — the invariants that must hold in both databases
  out.invariants = (await rows(`SELECT
      (SELECT count(*)::int FROM employees_master WHERE person_id IS NULL) AS rows_without_person,
      (SELECT count(*)::int FROM employees_master m JOIN persons p ON p.id = m.person_id WHERE p.id IS NULL) AS dangling_person,
      (SELECT count(*)::int FROM (SELECT person_id, account_id FROM employees_master WHERE person_id IS NOT NULL
                                   GROUP BY 1,2 HAVING count(*) > 1) d) AS two_rows_one_person_one_account,
      (SELECT count(*)::int FROM (SELECT value FROM person_identifiers WHERE kind='national_id' AND is_current
                                   GROUP BY 1 HAVING count(DISTINCT person_id) > 1) d) AS nid_two_people`))[0];

  return out;
}

const A = await runScenarios(oldDb);
const B = await runScenarios(newDb);
console.log('\nOLD:', JSON.stringify(A, null, 0));
console.log('NEW:', JSON.stringify(B, null, 0));

// ── what must be the same in both ──────────────────────────────────────────
check('an INSERT with a national id creates the person in both', A.insert_with_nid_and_code.has_person && B.insert_with_nid_and_code.has_person);
check('a repeated national id joins the same person in both', A.repeat_nid_same_person && B.repeat_nid_same_person);
check('a national id held by someone else is refused in both', A.nid_change_taken.error === 'national_id_taken' && B.nid_change_taken.error === 'national_id_taken',
  `${A.nid_change_taken.error} / ${B.nid_change_taken.error}`);
check('the holder is named in both', A.nid_change_taken.holder_named && B.nid_change_taken.holder_named);
check('a manual edit may change a filled code in both', A.manual_edit_code === '7001' && B.manual_edit_code === '7001', `${A.manual_edit_code} / ${B.manual_edit_code}`);
check('a national id change keeps the person and leaves one current national id in both',
  A.nid_change_new.nid && A.nid_change_new.person_kept && A.nid_change_new.nid_rows === 1 &&
  B.nid_change_new.nid && B.nid_change_new.person_kept && B.nid_change_new.nid_rows === 1,
  `${JSON.stringify(A.nid_change_new)} / ${JSON.stringify(B.nid_change_new)}`);
check('re-uploading the same row changes no identity field in both', A.reupload_stable && B.reupload_stable);
check('an account change with no shared code works in both',
  A.account_change.success === true && B.account_change.success === true, `${JSON.stringify(A.account_change)} / ${JSON.stringify(B.account_change)}`);
check('an account change keeps the person in both', A.account_change.person_kept && B.account_change.person_kept);
check('a mid-transaction failure rolls the identity back in both',
  A.mid_transaction_failure.code === '8300' && A.mid_transaction_failure.history_rows === 0 &&
  B.mid_transaction_failure.code === '8300' && B.mid_transaction_failure.history_rows === 0,
  `${JSON.stringify(A.mid_transaction_failure)} / ${JSON.stringify(B.mid_transaction_failure)}`);
check('the invariants hold in both (no personless row, no two rows for one person in an account, one person per national id)',
  JSON.stringify(A.invariants) === JSON.stringify(B.invariants) &&
  A.invariants.rows_without_person === 0 && A.invariants.two_rows_one_person_one_account === 0 && A.invariants.nid_two_people === 0,
  `${JSON.stringify(A.invariants)} / ${JSON.stringify(B.invariants)}`);

// ── what must differ, and in which direction ───────────────────────────────
check('OLD: an upload overwrites a filled code', A.upload_overwrite === '9999', String(A.upload_overwrite));
check('NEW: an upload cannot overwrite a filled code', B.upload_overwrite !== '9999', String(B.upload_overwrite));
check('OLD: the promotion writes no code_assigned history', A.promotion.code_assigned_history === 0, JSON.stringify(A.promotion));
check('NEW: the promotion writes one code_assigned history row', B.promotion.code_assigned_history === 1, JSON.stringify(B.promotion));
check('the promotion still ends with the code in both', A.promotion.code === '9100' && B.promotion.code === '9100', `${A.promotion.code} / ${B.promotion.code}`);
check('OLD: a shared code blocks the transfer with uid_collision', A.account_change_shared_code.error === 'uid_collision', JSON.stringify(A.account_change_shared_code));
check('NEW: a shared code does not block the transfer', B.account_change_shared_code.success === true && B.account_change_shared_code.error === null,
  JSON.stringify(B.account_change_shared_code));

// ── the concurrent write, on the new database ──────────────────────────────
const c1 = client('newdb');
const c2 = client('newdb');
await c1.connect();
await c2.connect();
const target = (await one(newDb)(`SELECT id, employee_code FROM employees_master WHERE employee_code='8100' LIMIT 1`));
await c1.query('BEGIN');
await c1.query(`UPDATE employees_master SET employee_name='اسم من الجلسة الأولى' WHERE id=$1`, [target.id]);
const started = Date.now();
let blocked = false;
const second = c2.query(`UPDATE employees_master SET employee_name='اسم من الجلسة التانية' WHERE id=$1`, [target.id]);
const race = await Promise.race([
  second.then(() => 'finished'),
  new Promise((r) => setTimeout(() => r('blocked'), 400)),
]);
blocked = race === 'blocked';
await c1.query('COMMIT');
await second;
const waited = Date.now() - started;
check('a concurrent write to the same row waits for the open transaction', blocked, `waited ${waited} ms`);
const finalName = (await one(newDb)(`SELECT employee_name FROM employees_master WHERE id=$1`, [target.id])).employee_name;
check('and the last writer wins, with one row and one person', finalName === 'اسم من الجلسة التانية', finalName);

// two sessions creating the same new national id at once: exactly one person
const raceNid = '29999999999991';
const ins = (c, name) => c.query(
  `INSERT INTO employees_master (company_account, national_id, employee_code, employee_name) VALUES ('E.G',$1,$2,$3) RETURNING person_id`,
  [raceNid, '8600', name]
);
const [r1, r2] = await Promise.allSettled([ins(c1, 'سباق أول'), ins(c2, 'سباق تاني')]);
const personsWithNid = Number((await one(newDb)(
  `SELECT count(DISTINCT person_id)::int c FROM person_identifiers WHERE kind='national_id' AND is_current AND value=$1`, [raceNid])).c);
check('two sessions writing the same new national id produce exactly one person', personsWithNid === 1,
  `settled: ${r1.status}/${r2.status}, persons=${personsWithNid}`);

await c1.end();
await c2.end();

console.log(failures === 0 ? '\nIDENTITY TRIGGER PROTOCOL PASSED' : `\n${failures} FAILURE(S)`);
await oldDb.end();
await newDb.end();
await ep.stop();
process.exit(failures === 0 ? 0 : 1);
