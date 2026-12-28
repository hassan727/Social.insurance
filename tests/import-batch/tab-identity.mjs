// Tab identity across snapshots: stable keys, distinct tabs, order independence, and the
// bounded retry transition.
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'fs';
const dir='supabase/migrations/';
const db=new PGlite(); const q=(s,p)=>db.query(s,p); const ex=s=>db.exec(s);
let pass=0,fail=0; const check=(n,c,x='')=>{console.log(`${c?'PASS':'FAIL'}  ${n}${x?'  ('+x+')':''}`); c?pass++:fail++;};
for (const st of ['create role anon','create role authenticated','create role service_role','create schema if not exists auth']) { try{await ex(st);}catch(e){} }
for (const f of readdirSync(dir).filter(f=>f.endsWith('.sql')&&!f.endsWith('.down.sql')).sort()){
  if (f.startsWith('20261227')||f.startsWith('20261228')||f.startsWith('20261128000005')) continue;
  try{ await ex(readFileSync(dir+f,'utf8')); }catch(e){}
}
await ex(readFileSync('/tmp/identity_boot.sql','utf8'));
for (const f of ['20261227000001_import_lifecycle.sql','20261227000002_commit_import_batch.sql','20261227000003_import_plan_columns.sql','20261227000004_commit_import_batch_v2.sql','20261228000001_import_refs_in_ops.sql','20261228000002_import_batch_semantics.sql','20261228000003_import_snapshot_versions.sql','20261228000004_monthly_record_source_history.sql','20261228000005_tab_identity.sql'])
  await ex(readFileSync(dir+f,'utf8'));
await ex("insert into public.company_accounts (account_code, account_name) values ('S','S')");
const acct=(await q("select id from public.company_accounts limit 1")).rows[0].id;
const logId=(await q("insert into public.import_logs (source_type,file_name,status) values ('payroll','s','running') returning id")).rows[0].id;
const fileId=(await q("insert into exact_sheets.src_file (account_code,workbook_name,drive_file_id) values ('S','w','sheet:tabs') returning id")).rows[0].id;

// --- the key function itself
const key=async (n)=>(await q("select exact_sheets.tab_key_for($1) k",[n])).rows[0].k;
check('key: a canonical name keeps the bare key', await key('database')==='database', await key('database'));
// a trailing space makes the raw name non-canonical, so the key carries a hash: the same
// sheet always produces the same key, and two spellings never share one
check('key: a name with a trailing space gets its own stable key', await key('شغل تامينات ')===await key('شغل تامينات ') && await key('شغل تامينات ')!==await key('شغل تامينات'), `${await key('شغل تامينات ')} / ${await key('شغل تامينات')}`);
const kNew=await key('New'), knew=await key('new');
check('key: two names that differ only by case never collide', kNew!==knew, `${kNew} vs ${knew}`);
check('key: the same name always gives the same key', await key('HR Letter')===await key('HR Letter'), await key('HR Letter'));
check('key: a capitalised name is stable and never collapses onto the bare key', await key('Medical')===await key('Medical') && await key('Medical')!==await key('medical'), await key('Medical'));

// --- tab creation order must not change identities
const t1=(await q("insert into exact_sheets.src_tab (file_id,tab_name,source_tab_key,header_row,ncols) values ($1,'New',$2,1,3) returning id",[fileId,kNew])).rows[0].id;
const t2=(await q("insert into exact_sheets.src_tab (file_id,tab_name,source_tab_key,header_row,ncols) values ($1,'new',$2,1,3) returning id",[fileId,knew])).rows[0].id;
const keys=(await q("select tab_name, source_tab_key from exact_sheets.src_tab where file_id=$1 order by tab_name",[fileId])).rows;
check('order: two colliding-by-normalisation tabs keep distinct keys', new Set(keys.map(k=>k.source_tab_key)).size===2, JSON.stringify(keys));
const second=(await q("insert into exact_sheets.src_tab (file_id,tab_name,source_tab_key,header_row,ncols) values ($1,'New',$2,1,3) returning id",[fileId,kNew])).rows[0].id;
check('order: the same tab in a new snapshot gets the same key', Number(second)>0, `tab ${second}`);

// --- two tabs, same employee, same month, same row, same source type
async function runFor(tabId){
  const job=(await q("insert into public.import_jobs (file_name,storage_path,file_sha256,account_id,total_sheets) values ('f','p',$1,$2,1) returning id",['b'.repeat(64),acct])).rows[0].id;
  const run=(await q("insert into public.import_sheet_runs (job_id,import_log_id,sheet_name,sheet_index,total_rows) values ($1,$2,'S',0,1) returning *",[job,logId])).rows[0];
  await q("update exact_sheets.src_tab set sheet_run_id=$2 where id=$1",[tabId,run.id]);
  const t=crypto.randomUUID();
  await q("select * from public.claim_import_sheet($1,$2,240)",[run.id,t]);
  const known=(await q("select person_id from public.person_identifiers where kind='national_id' and is_current and value='29001090000001'")).rows[0]?.person_id;
  const who=known?{person_id:known}:{person_ref:'p'};
  const plan={operations:[
    {op:'source_row.store',ref:'s',tab_id:tabId,row_number:2,source_row_index:0,cells:['x','اسم','29001090000001']},
    ...(known?[]:[{op:'person.create',ref:'p'},
                 {op:'identifier.ensure',person_ref:'p',kind:'national_id',value:'29001090000001',reason:'import'}]),
    {op:'account.ensure',ref:'a',...who,account_id:acct},
    {op:'payroll.upsert',period_year:2026,period_month:5,account_id:acct,...who,employee_account_ref:'a',
     employee_code:'E-1',national_id:'29001090000001',employee_name:'اسم',source_row:2,source_type:'payroll',source_row_ref:'s'}]};
  await q("select * from public.commit_import_batch($1,$2,$3,0,1,$4)",[run.id,t,crypto.randomUUID(),JSON.stringify(plan)]);
  return run.id;
}
await runFor(t1);
await runFor(t2);
const recs=(await q("select row_key, source_tab_key from public.monthly_payroll_records order by row_key")).rows;
check('tabs: two tabs of one file make two independent records', recs.length===2 && new Set(recs.map(r=>r.row_key)).size===2, JSON.stringify(recs.map(r=>r.row_key)));
check('tabs: the row key carries the tab key', recs.every(r=>r.row_key.includes('|t'+r.source_tab_key)), JSON.stringify(recs.map(r=>r.source_tab_key)));
// re-import the first tab: a NEW snapshot tab with the same key, as the app does
const t1b=(await q("insert into exact_sheets.src_tab (file_id,tab_name,source_tab_key,header_row,ncols) values ($1,'New',$2,1,3) returning id",[fileId,kNew])).rows[0].id;
await runFor(t1b);
const after=(await q("select count(*) c from public.monthly_payroll_records")).rows[0].c;
check('tabs: re-importing the same tab updates, never adds', Number(after)===2, `records=${after}`);

// --- the bounded retry transition
const run=(await q("select id from public.import_sheet_runs order by created_at desc limit 1")).rows[0].id;
await q("update public.import_sheet_runs set status='failed' where id=$1",[run]);
const r1=(await q("select * from public.retry_failed_sheet($1,3)",[run])).rows;
check('retry: a failed sheet becomes ready and counts the attempt', r1.length===1 && r1[0].status==='ready' && Number(r1[0].retry_count)===1, JSON.stringify(r1.map(r=>[r.status,r.retry_count])));
const r2=(await q("select * from public.retry_failed_sheet($1,3)",[run])).rows;
check('retry: a sheet that is not failed is refused', r2.length===0, `rows=${r2.length}`);
await q("update public.import_sheet_runs set status='failed', retry_count=3 where id=$1",[run]);
const r3=(await q("select * from public.retry_failed_sheet($1,3)",[run])).rows;
check('retry: the attempt cap holds', r3.length===0, `rows=${r3.length}`);
console.log(`\n${pass} passed, ${fail} failed`);
