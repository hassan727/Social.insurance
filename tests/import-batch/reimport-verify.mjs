import { PGlite } from '@electric-sql/pglite';
const db=new PGlite('/tmp/pgacc');
const q=(s,p)=>db.query(s,p);
let pass=0,fail=0; const check=(n,c,x='')=>{console.log(`${c?'PASS':'FAIL'}  ${n}${x?'  ('+x+')':''}`); c?pass++:fail++;};
const c=(await q(`select (select count(*) from exact_sheets.src_row) src,
 (select count(*) from public.persons) persons,(select count(*) from public.person_identifiers where kind='national_id' and is_current) nids,
 (select count(*) from public.employee_accounts) accounts,(select count(*) from public.employee_account_profiles) profiles,
 (select count(*) from public.legacy_employee_mapping) mappings,(select count(*) from public.monthly_payroll_records) payroll,
 (select count(*) from public.monthly_record_source_history) hist,
 (select count(*) from public.monthly_record_source_history where is_current) hist_current,
 (select count(*) from exact_sheets.src_tab where is_latest) latest,
 (select count(*) from exact_sheets.src_tab) tabs`)).rows[0];
console.log(JSON.stringify(c));
check('1+2: no duplicate monthly record after a second upload', Number(c.payroll)===43016, `payroll=${c.payroll}`);
check('2: no new people, ids, accounts, profiles, mappings', Number(c.persons)===6537 && Number(c.nids)===6537 && Number(c.accounts)===6537 && Number(c.profiles)===6537 && Number(c.mappings)===6537, `persons=${c.persons} accounts=${c.accounts}`);
check('4+5: every record keeps both sources, one current', Number(c.hist)===86032 && Number(c.hist_current)===43016, `hist=${c.hist} current=${c.hist_current}`);
check('3: source rows of both snapshots are kept', Number(c.src)===86680, `src=${c.src}`);
check('9a: one latest snapshot per tab', Number(c.latest)===13, `latest=${c.latest} tabs=${c.tabs}`);
// per-record history shape
const dist=(await q("select n, count(*) c from (select record_id, count(*) n from public.monthly_record_source_history group by 1) x group by 1 order by 1")).rows;
console.log('history rows per record:', JSON.stringify(dist));
const cur=(await q("select count(*) c from (select record_table, record_id from public.monthly_record_source_history where is_current group by 1,2 having count(*)>1) d")).rows[0].c;
check('4: exactly one current source per record', Number(cur)===0, `records with two current=${cur}`);
const old=(await q("select count(*) c from public.monthly_record_source_history h join exact_sheets.src_row sr on sr.source_row_id=h.source_row_id join exact_sheets.src_tab t on t.id=sr.tab_id where h.is_current and not t.is_latest")).rows[0].c;
check('5: the current source of every record belongs to a latest snapshot', Number(old)===0, `current rows on old snapshots=${old}`);
console.log(`\n${pass} passed, ${fail} failed`);
await db.close();
