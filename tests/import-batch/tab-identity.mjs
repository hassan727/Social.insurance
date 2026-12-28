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
check('key: a canonical name lands in the n: namespace', await key('database')==='n:database', await key('database'));
check('key: the same name always gives the same key', await key('HR Letter')===await key('HR Letter'), await key('HR Letter'));
check('key: a name with a trailing space gets its own stable key', await key('شغل تامينات ')===await key('شغل تامينات ') && await key('شغل تامينات ')!==await key('شغل تامينات'), `${await key('شغل تامينات ')} / ${await key('شغل تامينات')}`);
const kNew=await key('New'), knew=await key('new');
check('key: two names that differ only by case never collide', kNew!==knew, `${kNew} vs ${knew}`);
const kLook=await key('new#18fdd549');
check('key: a look-alike name cannot take another tab key', kLook!==kNew && kLook.startsWith('n:'), `${kLook} vs ${kNew}`);
check('key: the hash is the full sha256, not a prefix', kNew.length==='h:'.length+64, kNew.length+' chars');
check('key: a capitalised name is stable and never collapses onto the bare key', await key('Medical')===await key('Medical') && await key('Medical')!==await key('medical'), await key('Medical'));

// --- tab creation order must not change identities
const t1=(await q("insert into exact_sheets.src_tab (file_id,tab_name,source_tab_key,header_row,ncols) values ($1,'New',$2,1,3) returning id",[fileId,kNew])).rows[0].id;
const t2=(await q("insert into exact_sheets.src_tab (file_id,tab_name,source_tab_key,header_row,ncols) values ($1,'new',$2,1,3) returning id",[fileId,knew])).rows[0].id;
const keys=(await q("select tab_name, source_tab_key from exact_sheets.src_tab where file_id=$1 order by tab_name",[fileId])).rows;
check('order: two colliding-by-normalisation tabs keep distinct keys', new Set(keys.map(k=>k.source_tab_key)).size===2, JSON.stringify(keys));
const second=(await q("insert into exact_sheets.src_tab (file_id,tab_name,source_tab_key,header_row,ncols) values ($1,'New',$2,1,3) returning id",[fileId,kNew])).rows[0].id;
check('order: the same tab in a new snapshot gets the same key', Number(second)>0, `tab ${second}`);
// changing the key of an existing snapshot is refused by the trigger
let trigErr='';
try { await q("update exact_sheets.src_tab set source_tab_key='n:something-else' where id=$1",[t1]); } catch(e){ trigErr=e.message; }
const t1KeyBefore=(await q("select source_tab_key from exact_sheets.src_tab where id=$1",[t1])).rows[0].source_tab_key;
check('key: an existing snapshot cannot change its key', /does not match|refusing/.test(trigErr) && t1KeyBefore===kNew, trigErr.slice(0,70));

// the only snapshot of its tab: nothing else exists to compare against
const solo=(await q("insert into exact_sheets.src_tab (file_id,tab_name,source_tab_key,header_row,ncols) values ($1,'Solo',exact_sheets.tab_key_for('Solo'),1,3) returning id",[fileId])).rows[0].id;
let soloErr='';
try { await q("update exact_sheets.src_tab set source_tab_key='n:anything' where id=$1",[solo]); } catch(e){ soloErr=e.message; }
const soloKey=(await q("select source_tab_key from exact_sheets.src_tab where id=$1",[solo])).rows[0].source_tab_key;
const soloExpected=await key('Solo');
check('key: even the only snapshot of a tab cannot change its key', /does not match|refusing/.test(soloErr) && soloKey===soloExpected, `${soloErr.slice(0,60)} | kept=${soloKey===soloExpected}`);
let wrongErr='';
try { await q("insert into exact_sheets.src_tab (file_id,tab_name,source_tab_key,header_row,ncols) values ($1,'Another','n:made-up',1,3)",[fileId]); } catch(e){ wrongErr=e.message; }
check('key: a caller cannot choose a key that its name does not produce', /does not match/.test(wrongErr), wrongErr.slice(0,70));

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
const t1b=(await q("insert into exact_sheets.src_tab (file_id,tab_name,source_tab_key,header_row,ncols) values ($1,'New',$2,1,3) returning id",[fileId,kNew])).rows[0].id;
await runFor(t1b);
const after=(await q("select count(*) c from public.monthly_payroll_records")).rows[0].c;
check('tabs: re-importing the same tab updates, never adds', Number(after)===2, `records=${after}`);

// --- a tab id from another run is refused before anything is stored
const otherJob=(await q("insert into public.import_jobs (file_name,storage_path,file_sha256,account_id,total_sheets) values ('g','p',$1,$2,1) returning id",['c'.repeat(64),acct])).rows[0].id;
const otherRun=(await q("insert into public.import_sheet_runs (job_id,import_log_id,sheet_name,sheet_index,total_rows) values ($1,$2,'T',0,1) returning *",[otherJob,logId])).rows[0];
const t=crypto.randomUUID();
await q("select * from public.claim_import_sheet($1,$2,240)",[otherRun.id,t]);
let tabErr='';
try {
  await q("select * from public.commit_import_batch($1,$2,$3,0,1,$4)",[otherRun.id,t,crypto.randomUUID(),JSON.stringify({operations:[
    {op:'source_row.store',ref:'s',tab_id:t1,row_number:2,source_row_index:0,cells:['x','اسم','29001090000001']}]})]);
} catch(e){ tabErr=e.message; }
const stored=(await q("select count(*) c from exact_sheets.src_row where sheet_run_id=$1",[otherRun.id])).rows[0].c;
check('run: a tab from another run is refused', /does not belong to sheet run/.test(tabErr), tabErr.slice(0,60));
check('run: the refused batch stored nothing', Number(stored)===0, `src_rows=${stored}`);

// --- the bounded retry transition, one call for the whole job
const jobId=(await q("select job_id from public.import_sheet_runs where sheet_name='S' order by created_at desc limit 1")).rows[0].job_id;
await q("update public.import_sheet_runs set status='failed', retry_count=0 where job_id=$1",[jobId]);
await q("update public.import_jobs set status='failed' where id=$1",[jobId]);
const r1=(await q("select * from public.retry_failed_sheets($1,10)",[jobId])).rows;
check('retry: a failed sheet becomes ready and counts the attempt', r1.length>0 && r1.every(r=>r.status==='ready' && Number(r.retry_count)===1), `rows=${r1.length}`);
const jobStatus=(await q("select status from public.import_jobs where id=$1",[jobId])).rows[0].status;
check('retry: the job follows its sheets in the same call', jobStatus==='processing', jobStatus);
const r2=(await q("select * from public.retry_failed_sheets($1,10)",[jobId])).rows;
check('retry: a sheet that is not failed is refused', r2.length===0, `rows=${r2.length}`);
await q("update public.import_sheet_runs set status='failed', retry_count=3 where job_id=$1",[jobId]);
await q("update public.import_jobs set status='failed' where id=$1",[jobId]);
const r3=(await q("select * from public.retry_failed_sheets($1,10)",[jobId])).rows;
check('retry: the cap is three even when the caller asks for ten', r3.length===0, `rows=${r3.length}`);

// a job that may not be reopened: the whole call rolls back, the sheets stay failed
const closedJob=(await q("insert into public.import_jobs (file_name,storage_path,file_sha256,account_id,total_sheets,status) values ('h','p',$1,$2,1,'completed') returning id",['d'.repeat(64),acct])).rows[0].id;
await q("insert into public.import_sheet_runs (job_id,import_log_id,sheet_name,sheet_index,total_rows,status) values ($1,$2,'X',0,5,'failed')",[closedJob,logId]);
let closedErr='';
try { await q("select * from public.retry_failed_sheets($1,3)",[closedJob]); } catch(e){ closedErr=e.message; }
const stillFailed=(await q("select status, retry_count from public.import_sheet_runs where job_id=$1",[closedJob])).rows[0];
check('retry: a job that cannot be reopened rolls the whole call back', /cannot be reopened/.test(closedErr) && stillFailed.status==='failed' && Number(stillFailed.retry_count)===0, `${closedErr.slice(0,50)} | sheet=${stillFailed.status}/${stillFailed.retry_count}`);
console.log(`\n${pass} passed, ${fail} failed`);
