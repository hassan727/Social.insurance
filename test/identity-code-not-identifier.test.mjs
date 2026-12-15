// Identity rules after 2026-12-15: the code is a value, the national ID is the key,
// the person row is the identity. Real PostgreSQL (embedded), every repo migration in
// order, synthetic fixtures only. No production access.
import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';
import { readFileSync, readdirSync, rmSync } from 'fs';

const MIG_DIR = new URL('../supabase/migrations/', import.meta.url).pathname;
let failures = 0;
const check = (name, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  (' + extra + ')' : ''}`);
  if (!cond) failures++;
};
const asJson = (r) => (typeof r === 'string' ? JSON.parse(r) : r);

rmSync('/tmp/pg-identity-code', { recursive: true, force: true });   // a second run must not find the last run's cluster
const ep = new EmbeddedPostgres({
  databaseDir: '/tmp/pg-identity-code',
  user: 'postgres',
  password: 'postgres',
  port: 5557,
  persistent: false,
});
await ep.initialise();
await ep.start();
await ep.createDatabase('identity');
const db = new pg.Client({ host: '127.0.0.1', port: 5557, user: 'postgres', password: 'postgres', database: 'identity' });
await db.connect();
await db.query(`CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN;`);

// ── Every migration in repo order ───────────────────────────────────────────
// 20261128000005 needs the owner's original Excel imports (it raises «source imports not
// found» on a fresh database); it is not part of the identity model.
const files = readdirSync(MIG_DIR)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql') && !f.startsWith('20261128000005'))
  .sort();
for (const f of files) {
  try {
    await db.query(readFileSync(MIG_DIR + f, 'utf8'));
  } catch (e) {
    console.log(`FAIL  migration ${f}: ${String(e.message).split('\n')[0]}`);
    if (process.env.VERBOSE) console.log(String(e.message));
    failures++;
    try { await db.query('ROLLBACK'); } catch { /* already clean */ }
  }
}
console.log(`applied ${files.length} migrations`);

const q = async (sql, params) => (await db.query(sql, params)).rows;
const one = async (sql, params) => (await q(sql, params))[0];

// ── Fixtures: two accounts, three people, one shared code ───────────────────
const acc = async (code) => (await one(`SELECT id FROM company_accounts WHERE account_code=$1`, [code])).id;
const EG = await acc('EG');
const MG = await acc('MG');
const D05 = await acc('D05');

const mk = async ({ account, nid, code, name }) => {
  const r = await one(
    `INSERT INTO employees_master (company_account, national_id, employee_code, employee_name, current_status)
     VALUES ($1,$2,$3,$4,'Active') RETURNING id, person_id, person_uid, operating_no, account_employee_uid, employee_code`,
    [account, nid, code, name]
  );
  return r;
};

const a = await mk({ account: 'E.G', nid: '29001011234567', code: '1001', name: 'أحمد محمد علي' });
const b = await mk({ account: 'E.G', nid: '29102022345678', code: '2002', name: 'محمد حسن سيد' });
const c = await mk({ account: 'M.G', nid: '29203033456789', code: '3003', name: 'سيد إبراهيم فؤاد' });
check('fixtures created', !!(a.id && b.id && c.id), `${a.operating_no}/${b.operating_no}/${c.operating_no}`);

// ── 1. The code may repeat inside one account ───────────────────────────────
let shared;
try {
  shared = await mk({ account: 'E.G', nid: '29304044567890', code: '1001', name: 'كريم عادل منصور' });
  check('two people share code 1001 in EG', shared.employee_code === '1001', `uid=${shared.account_employee_uid}`);
} catch (e) {
  check('two people share code 1001 in EG', false, String(e.message).split('\n')[0]);
}

// ── 2. One row per person per account ───────────────────────────────────────
try {
  await db.query(
    `INSERT INTO employees_master (person_id, company_account, national_id, employee_code, employee_name)
     VALUES ($1,'E.G','29001011234567','9999','أحمد مكرر')`,
    [a.person_id]
  );
  check('second row for the same person in the same account is rejected', false);
} catch (e) {
  check('second row for the same person in the same account is rejected', /duplicate key|unique/i.test(e.message), e.code);
}

// ── 3. The same person in two accounts is normal (the 16 real cases) ────────
const aD05 = await mk({ account: 'D05', nid: '29001011234567', code: '1001', name: 'أحمد محمد علي' });
check('same person may hold EG and D05 rows', aD05.person_uid === a.person_uid && aD05.person_id === a.person_id,
  `${a.person_uid} / ${aD05.operating_no}`);

// ── 4. One national ID, one person ──────────────────────────────────────────
// A row repeating a known national ID joins THAT person (never a second person)…
const repeat = await mk({ account: 'M.G', nid: '29001011234567', code: '7777', name: 'أحمد محمد علي' });
check('a repeated national ID resolves to the same person', repeat.person_id === a.person_id && repeat.person_uid === a.person_uid,
  `${repeat.person_uid} / ${repeat.operating_no}`);
// …and a different person can never be given it.
try {
  await db.query(
    `INSERT INTO employees_master (person_id, company_account, national_id, employee_code, employee_name)
     VALUES ($1,'M.G','29001011234567','7778','شخص تاني بنفس الرقم القومي')`,
    [b.person_id]
  );
  check('a national ID cannot be given to a second person', false);
} catch (e) {
  check('a national ID cannot be given to a second person', /identity_conflict|duplicate/i.test(e.message), e.code);
}

// ── 5. The person_uid mirror is enforced ────────────────────────────────────
const fk = await q(`SELECT conname FROM pg_constraint WHERE conname='employees_master_person_uid_fkey' AND conrelid='public.employees_master'::regclass`);
check('employees_master.person_uid is a foreign key to persons', fk.length === 1);
try {
  await db.query(`UPDATE employees_master SET person_uid='P-9999999' WHERE id=$1`, [b.id]);
  check('person_uid is immutable', false);
} catch (e) {
  check('person_uid is immutable', /person_uid_immutable/.test(e.message), e.code);
}

// ── 6. edit_master_core: a shared code is allowed and reported ──────────────
const share = asJson((await one(`SELECT public.edit_master_core($1,NULL,NULL,'1001','instinct-test','share code') AS r`, [b.id])).r);
check('edit_master_core accepts a code already used in the account', share.success === true && share.changed === true, JSON.stringify(share.changed_fields));
check('edit_master_core reports the other holders', Array.isArray(share.code_shared_with) && share.code_shared_with.length >= 2,
  JSON.stringify((share.code_shared_with || []).map((h) => h.operating_no)));

// ── 7. edit_master_core: another person's national ID is still refused ──────
const steal = asJson((await one(`SELECT public.edit_master_core($1,NULL,'29001011234567',NULL,'instinct-test','steal nid') AS r`, [b.id])).r);
check('edit_master_core refuses a national ID held by another person',
  steal.success === false && steal.error === 'national_id_taken', JSON.stringify(steal));

// ── 8. An edit touches only the row it was asked for ────────────────────────
const before = await one(`SELECT employee_name, employee_code FROM employees_master WHERE id=$1`, [a.id]);
const editOther = asJson((await one(`SELECT public.edit_master_core($1,'محمد حسن سيد المعدل',NULL,NULL,'instinct-test','rename') AS r`, [b.id])).r);
const after = await one(`SELECT employee_name, employee_code FROM employees_master WHERE id=$1`, [a.id]);
check('an edit of B leaves A untouched', editOther.success === true && before.employee_name === after.employee_name && before.employee_code === after.employee_code,
  `${after.employee_name} / ${after.employee_code}`);

// ── 9. Promotion: an upload fills an empty code on the same record ──────────
const p = await mk({ account: 'E.G', nid: '29405055678901', code: null, name: 'موظف نيو بدون كود' });
await db.query(`UPDATE employees_master SET employee_code='5150' WHERE id=$1`, [p.id]);   // upload path, no app.manual_edit
const promoted = await one(
  `SELECT employee_code, account_employee_uid, person_uid,
          (SELECT count(*) FROM employee_history h WHERE h.employee_id=$1 AND h.change_type='code_assigned') promoted_rows,
          (SELECT count(*) FROM person_identifiers pi WHERE pi.person_id=$2 AND pi.kind='employee_code' AND pi.value='5150' AND pi.is_current) ident_rows
     FROM employees_master WHERE id=$1`,
  [p.id, p.person_id]
);
check('promotion keeps the same row and the same person', promoted.person_uid === p.person_uid, promoted.person_uid);
check('promotion fills the code', promoted.employee_code === '5150', promoted.account_employee_uid);
check('promotion is written to history', Number(promoted.promoted_rows) === 1);
check('promotion is written to the code history', Number(promoted.ident_rows) === 1);

// ── 10. An upload never overwrites a code that has a value ──────────────────
await db.query(`UPDATE employees_master SET employee_code='8888' WHERE id=$1`, [promoted.person_uid ? p.id : p.id]);
const kept = await one(`SELECT employee_code, account_employee_uid FROM employees_master WHERE id=$1`, [p.id]);
check('upload cannot overwrite a filled code', kept.employee_code === '5150' && kept.account_employee_uid === 'EG-5150',
  `${kept.employee_code} / ${kept.account_employee_uid}`);

// ── 11. A manual edit may change a filled code ─────────────────────────────
const manual = asJson((await one(`SELECT public.edit_master_core($1,NULL,NULL,'5151','instinct-test','company re-issued') AS r`, [p.id])).r);
const manualRow = await one(`SELECT employee_code, account_employee_uid FROM employees_master WHERE id=$1`, [p.id]);
check('a manual edit changes a filled code', manual.success === true && manualRow.employee_code === '5151' && manualRow.account_employee_uid === 'EG-5151',
  `${manualRow.employee_code} / ${manualRow.account_employee_uid}`);

// ── 12. A transfer is blocked by the person, not by a shared code ──────────
// c (M.G, code 3003) moves to E.G where someone else already uses a different code:
const move = asJson((await one(
  `SELECT public.confirm_account_transfer($1,'E.G',CURRENT_DATE,'account_transfer','test move',NULL,'instinct-test') AS r`, [c.id]
)).r);
check('a transfer is not blocked by a code collision', move.success === true, JSON.stringify(move));

// same person already in the target account is refused
const dupMove = asJson((await one(
  `SELECT public.confirm_account_transfer($1,'D05',CURRENT_DATE,'account_transfer','test move',NULL,'instinct-test') AS r`, [a.id]
)).r);
check('a transfer to an account where the person already has a row is refused',
  dupMove.success === false && dupMove.error === 'person_already_in_account', JSON.stringify(dupMove));

// ── 13. The official identity accessor ─────────────────────────────────────
const ident = asJson((await one(`SELECT public.person_official_identity($1) AS r`, [a.id])).r);
check('person_official_identity returns the official numbers',
  ident.person_uid === a.person_uid && ident.national_id === '29001011234567' && ident.operating_no === a.operating_no,
  JSON.stringify(ident));

// ── 14. Matching: a code alone never links ─────────────────────────────────
const log = (await one(`INSERT INTO import_logs (source_type, file_name, period_year, period_month) VALUES ('monthly_payroll','identity test.xlsx',2026,11) RETURNING id`)).id;
await db.query(
  `INSERT INTO monthly_payroll_records (import_id, account_id, period_year, period_month, national_id, employee_code, employee_name, raw_data)
   VALUES ($1,$2,2026,11,'29999999999999','1001','حد تاني بنفس الكود','{}'::jsonb)`,
  [log, EG]
);
const match = await one(`SELECT * FROM public.monthly_row_match($1, 2026) WHERE src='payroll'`, [EG]);
check('a code-only row is classified review_code_only with no target', match && match.cls === 'review_code_only' && match.tgt === null,
  `${match?.cls} / tgt=${match?.tgt}`);
check('a code never names a person (codep is always null)', match && match.codep === null, `codep=${match?.codep}`);
check('the code is reported as evidence only (holders in the account)', match && Number(match.code_holders) >= 2,
  `holders=${match?.code_holders}`);
const relink = asJson((await one(`SELECT public.relink_monthly_rows($1, 2026) AS r`, [EG])).r);
const stillUnlinked = await one(`SELECT person_id, match_key FROM monthly_payroll_records WHERE import_id=$1`, [log]);
check('relink does not link by code', stillUnlinked.person_id === null && stillUnlinked.match_key === 'review_code_only',
  `${stillUnlinked.person_id} / ${stillUnlinked.match_key}`);
check('relink reports the code-only rows', Number(relink.code_only_left) >= 1, JSON.stringify(relink));

// ── 14b. The national ID decides even when the code belongs to someone else ──
const log2 = (await one(`INSERT INTO import_logs (source_type, file_name, period_year, period_month) VALUES ('monthly_payroll','identity test 2.xlsx',2026,12) RETURNING id`)).id;
await db.query(
  `INSERT INTO monthly_payroll_records (import_id, account_id, period_year, period_month, national_id, employee_code, employee_name, raw_data)
   VALUES ($1,$2,2026,12,'29001011234567','1001','أحمد محمد علي','{}'::jsonb),
          ($1,$2,2026,10,'29001011234567','2002','أحمد محمد علي','{}'::jsonb)`,
  [log2, EG]
);
const matches = await q(`SELECT * FROM public.monthly_row_match($1, 2026) WHERE src='payroll' AND y=2026 AND m IN (10,12) ORDER BY code`, [EG]);
const withOwnCode = matches.find((r) => r.code === '1001');
const withOtherCode = matches.find((r) => r.code === '2002');
check('a known national ID links the person even when the code is shared', withOwnCode && withOwnCode.tgt === a.person_id && withOwnCode.cls === 'both',
  `${withOwnCode?.cls} / tgt=${withOwnCode?.tgt}`);
check('a known national ID with a foreign code links by national ID, no conflict',
  withOtherCode && withOtherCode.tgt === a.person_id && withOtherCode.cls === 'nid_only', `${withOtherCode?.cls} / tgt=${withOtherCode?.tgt}`);
check('no conflict class can be produced by a shared code', matches.every((r) => r.cls !== 'conflict'));

// ── 15. A unique name is not a key ────────────────────────────────────────
const byName = await one(`SELECT * FROM public.resolve_person_without_nid($1, NULL, 'سيد إبراهيم فؤاد')`, [EG]);
check('a name alone does not resolve a person', byName && byName.basis === 'review', JSON.stringify(byName));
const byCodeName = await one(`SELECT * FROM public.resolve_person_without_nid($1, '1001', 'أحمد محمد علي')`, [EG]);
check('code + exact name no longer resolves a person', byCodeName && byCodeName.basis === 'review' && byCodeName.national_id === null,
  JSON.stringify(byCodeName));
const byOwnNid = await one(`SELECT * FROM public.resolve_person_without_nid($1, NULL, NULL, '29001011234567')`, [EG]);
check('a valid 14-digit national ID is the only resolution', byOwnNid && byOwnNid.basis === 'national_id' && byOwnNid.national_id === '29001011234567',
  JSON.stringify(byOwnNid));
const byShortNid = await one(`SELECT * FROM public.resolve_person_without_nid($1, '1001', 'أحمد محمد علي', '2900101123456')`, [EG]);
check('a 13-digit national ID is not an identity', byShortNid && byShortNid.basis === 'review', JSON.stringify(byShortNid));

// ── 15b. Incoming insurance rows: keyed by the national ID, one row per operation ──
const insInsert = `INSERT INTO incoming_insurance_records
   (import_id, employee_code, employee_name, national_id, company_account, form_type, record_date, insurance_status)
   VALUES ($1,$2,$3,$4,'E.G','س1','2026-12-01',$5)
   ON CONFLICT (row_key) DO UPDATE SET insurance_status = EXCLUDED.insurance_status`;
await db.query(insInsert, [log, '1001', 'أحمد محمد علي', '29001011234567', 'مؤمن عليه']);
await db.query(insInsert, [log, '1001', 'أحمد محمد علي', '29001011234567', 'مؤمن عليه']);
const sameOp = await one(`SELECT count(*) n FROM incoming_insurance_records WHERE import_id=$1 AND national_id='29001011234567'`, [log]);
check('a re-uploaded incoming operation updates the same row', Number(sameOp.n) === 1, `rows=${sameOp.n}`);
await db.query(insInsert, [log, '1001', 'كريم عادل منصور', '29304044567890', 'مؤمن عليه']);
const sharedCodeRows = await one(`SELECT count(*) n FROM incoming_insurance_records WHERE import_id=$1 AND employee_code='1001'`, [log]);
check('two people who share a code keep two incoming rows', Number(sharedCodeRows.n) === 2, `rows=${sharedCodeRows.n}`);
const keyShape = await one(`SELECT row_key FROM incoming_insurance_records WHERE import_id=$1 AND national_id='29001011234567'`, [log]);
check('the incoming row key carries the national ID, not the code', String(keyShape.row_key).startsWith('nid:29001011234567'), String(keyShape.row_key).slice(0, 40));

// ── 15c. Incoming operations: one process id, a status timeline, no row merging ──
const batch = (rows) => one(`SELECT public.upsert_incoming_batch($1, $2::jsonb, 'import') AS r`, [log, JSON.stringify(rows)]).then((x) => asJson(x.r));
const opRow = (status, extra = {}) => ({
  employee_code: '1001', employee_name: 'أحمد محمد علي', national_id: '29001011234567',
  company_account: 'E.G', form_type: 'س1', record_date: '2027-01-05', subscription_start_date: '2027-01-01',
  insurance_status: status, insurance_number: extra.insurance_number ?? null, raw_data: {},
});

const first = await batch([opRow('جارى التامين')]);
const afterFirst = await one(
  `SELECT count(*) rows, count(*) FILTER (WHERE keyed_by='process') process_rows,
          min(process_id) pid,
          (SELECT count(*) FROM incoming_status_events e WHERE e.process_id = min(i.process_id)) events
     FROM incoming_insurance_records i WHERE i.import_id=$1 AND i.record_date='2027-01-05'`, [log]);
check('a new operation creates one row and one status event', first.created === 1 && Number(afterFirst.rows) === 1 && Number(afterFirst.events) === 1,
  `${JSON.stringify(first)} / rows=${afterFirst.rows} events=${afterFirst.events}`);
check('a new operation row is keyed by process', Number(afterFirst.process_rows) === 1 && String(afterFirst.pid).startsWith('nid:29001011234567'));

const again = await batch([opRow('جارى التامين')]);
const afterAgain = await one(
  `SELECT count(*) rows, (SELECT count(*) FROM incoming_status_events e WHERE e.process_id = min(i.process_id)) events
     FROM incoming_insurance_records i WHERE i.import_id=$1 AND i.record_date='2027-01-05'`, [log]);
check('re-importing the same status writes no duplicate event', again.unchanged === 1 && Number(afterAgain.rows) === 1 && Number(afterAgain.events) === 1,
  `${JSON.stringify(again)} / events=${afterAgain.events}`);

const changed = await batch([opRow('تم التامين', { insurance_number: '99988877' })]);
const afterChange = await one(
  `SELECT count(*) rows, min(insurance_status) st,
          (SELECT count(*) FROM incoming_status_events e WHERE e.process_id = min(i.process_id)) events,
          (SELECT to_status FROM incoming_status_events e WHERE e.process_id = min(i.process_id) ORDER BY e.changed_at DESC, e.id DESC LIMIT 1) latest
     FROM incoming_insurance_records i WHERE i.import_id=$1 AND i.record_date='2027-01-05'`, [log]);
check('a status change updates the same row', changed.status_changed === 1 && Number(afterChange.rows) === 1 && afterChange.st === 'تم التامين',
  `${JSON.stringify(changed)} / ${afterChange.st}`);
check('a status change is recorded as an event', Number(afterChange.events) === 2 && afterChange.latest === 'تم التامين',
  `events=${afterChange.events} latest=${afterChange.latest}`);

const currentStatus = await one(`SELECT * FROM v_incoming_current_status WHERE process_id = $1`, [afterFirst.pid]);
check('the current-status view reports one line per operation', currentStatus && currentStatus.current_status === 'تم التامين' && Number(currentStatus.status_events) === 2,
  JSON.stringify(currentStatus));

// legacy shape: two rows of one operation (the 310 real groups) are linked, never merged
const pidLegacy = 'legacy:test-group';
await db.query(
  `INSERT INTO incoming_insurance_records (import_id, employee_code, employee_name, national_id, company_account, form_type, record_date, subscription_start_date, insurance_status, process_id, keyed_by)
   VALUES ($1,'2002','محمد حسن سيد','29102022345678','E.G','س1','2027-02-05','2027-02-01','جارى التامين',$2,'row_key'),
          ($1,'2002','محمد حسن سيد','29102022345678','E.G','س1','2027-02-05','2027-02-01','تم التامين',$2,'row_key')`,
  [log, pidLegacy]
);
const legacyRows = await one(`SELECT count(*) n FROM incoming_insurance_records WHERE process_id=$1`, [pidLegacy]);
const legacyCurrent = await q(`SELECT * FROM v_incoming_current WHERE process_id=$1`, [pidLegacy]);
check('legacy rows of one operation are kept, not merged', Number(legacyRows.n) === 2, `rows=${legacyRows.n}`);
check('the current view returns exactly one row for that operation', legacyCurrent.length === 1 && legacyCurrent[0].insurance_status === 'تم التامين',
  `view rows=${legacyCurrent.length}`);

// ── 15d. The status split: raw values untouched, meaning in the new columns ──
const rawRow = async (status, st, day) => one(
  `INSERT INTO incoming_insurance_records (import_id, employee_code, employee_name, national_id, company_account, form_type, record_date, insurance_status, status, raw_data)
   VALUES ($1,'1001','أحمد محمد علي','29001011234567','E.G','س1',$2,$3,$4,'{}'::jsonb)
   RETURNING insurance_status, status, insurance_state, procedure_status, supply_status, activity_state,
             has_contradiction, contradiction_reason, status_raw`,
  [log, `2027-03-${day}`, status, st]
);

let r1 = await rawRow('مؤمن عليه', 'Active', '01');
check('«مؤمن عليه» becomes insurance_state=مؤمن and the raw value stays', r1.insurance_state === 'مؤمن' && r1.insurance_status === 'مؤمن عليه',
  `${r1.insurance_state} / ${r1.insurance_status}`);
check('a work status is normalised for display only', r1.activity_state === 'نشط' && r1.status === 'Active' && r1.status_raw === 'Active',
  `${r1.activity_state} / ${r1.status_raw}`);

let r2 = await rawRow('جارى التامين', 'Not Active', '02');
check('«جارى التامين» becomes procedure_status=جاري التأمين', r2.procedure_status === 'جاري التأمين' && r2.insurance_state === null,
  `${r2.procedure_status} / ins=${r2.insurance_state}`);
check('«Not Active» becomes غير نشط', r2.activity_state === 'غير نشط');

let r3 = await rawRow('تم التجهيز', 'not Active', '03');
check('«تم التجهيز» is a procedure state', r3.procedure_status === 'تم التجهيز', String(r3.procedure_status));
check('«not Active» normalises the same as «Not Active»', r3.activity_state === 'غير نشط');

let r4 = await rawRow('تم التوريد', '0', '04');
check('«تم التوريد» becomes supply_status=تم التوريد', r4.supply_status === 'تم التوريد', String(r4.supply_status));
check('status «0» becomes غير محددة', r4.activity_state === 'غير محددة');

let r5 = await rawRow('مناقضه', 'Salary 9', '05');
check('«مناقضه» is not a status: kept as text, flag stays false',
  r5.has_contradiction === false && r5.contradiction_reason === 'مناقضه' && r5.insurance_state === null && r5.procedure_status === null,
  `${r5.has_contradiction} / ${r5.contradiction_reason}`);
check('«Salary 9» is غير مصنفة, never a work state', r5.activity_state === 'غير مصنفة' && r5.status === 'Salary 9');

let r6 = await rawRow('', '', '06');
check('an empty raw status leaves the insured/procedure states empty and supply غير محدد',
  r6.insurance_state === null && r6.procedure_status === null && r6.supply_status === 'غير محدد', JSON.stringify(r6));
check('an empty work status is غير معروف', r6.activity_state === 'غير معروف');

// a verified contradiction survives a re-import that does not change the raw value
await db.query(`UPDATE incoming_insurance_records SET has_contradiction = TRUE, contradiction_reason = 'اتأكدت من الشيت: بطاقة منتهية' WHERE national_id='29001011234567' AND insurance_status='مناقضه'`);
await db.query(`UPDATE incoming_insurance_records SET insurance_status='مناقضه' WHERE national_id='29001011234567' AND insurance_status='مناقضه'`);
const verified = await one(`SELECT has_contradiction, contradiction_reason FROM incoming_insurance_records WHERE national_id='29001011234567' AND insurance_status='مناقضه' LIMIT 1`);
check('a verified contradiction is not reset by a same-value re-import', verified.has_contradiction === true && String(verified.contradiction_reason).includes('بطاقة'),
  JSON.stringify(verified));

const splitView = await one(`SELECT * FROM v_incoming_current_status WHERE process_id=$1`, [afterFirst.pid]);
check('the current-status view exposes the split and the optional CRM reference',
  splitView && 'insurance_state' in splitView && 'procedure_status' in splitView && 'supply_status' in splitView
    && 'activity_state' in splitView && 'crm_reference' in splitView, Object.keys(splitView || {}).join(','));

// ── 16. The unique indexes that must NOT exist anymore ────────────────────
const uniq = await q(
  `SELECT indexname FROM pg_indexes WHERE schemaname='public' AND indexdef ILIKE '%UNIQUE%' AND indexdef ILIKE '%employee_code%'`
);
check('no unique index covers employee_code', uniq.length === 0, uniq.map((r) => r.indexname).join(','));

console.log(`\n${failures === 0 ? 'ALL PASS' : failures + ' FAILURE(S)'}`);
await db.end();
await ep.stop();
process.exit(failures === 0 ? 0 : 1);
