import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'fs';
const db = await PGlite.create();
const q = async (s,p) => p ? db.query(s,p) : db.exec(s);
let pass=0, fail=0;
const check=(n,c,extra='')=>{ console.log(`${c?'PASS':'FAIL'}  ${n}${extra?'  ('+extra+')':''}`); c?pass++:fail++; };
for (const st of ['create role anon','create role authenticated','create role service_role','create schema if not exists auth']) { try { await q(st); } catch(e){} }
const dir='supabase/migrations/';
for (const f of readdirSync(dir).filter(f=>f.endsWith('.sql')&&!f.endsWith('.down.sql')).sort()) {
  if (f.startsWith('20261227')||f.startsWith('20261228')||f.startsWith('20261128000005')) continue;
  try { await q(readFileSync(dir+f,'utf8')); } catch(e){}
}
await q(readFileSync('/tmp/identity_boot.sql','utf8'));
for (const f of ['20261227000001_import_lifecycle.sql','20261227000002_commit_import_batch.sql','20261227000003_import_plan_columns.sql','20261227000004_commit_import_batch_v2.sql','20261228000001_import_refs_in_ops.sql','20261228000002_import_batch_semantics.sql','20261228000003_import_snapshot_versions.sql','20261228000004_monthly_record_source_history.sql','20261228000005_tab_identity.sql'])
  await q(readFileSync(dir+f,'utf8'));
await q("insert into public.company_accounts (account_code, account_name) values ('SMOKE','Smoke')");
const log=(await db.query("insert into public.import_logs (source_type, file_name) values ('payroll','s.xlsx') returning id")).rows[0].id;
const acct=(await db.query("select id from public.company_accounts limit 1")).rows[0].id;
let seq=0;
async function newRun(total){
  seq++;
  const job=(await db.query("insert into public.import_jobs (file_name,storage_path,file_sha256,account_id,total_sheets) values ($1,'p',$2,$3,1) returning id",['f'+seq,'a'.repeat(64),acct])).rows[0].id;
  const run=(await db.query("insert into public.import_sheet_runs (job_id,import_log_id,sheet_name,sheet_index,total_rows) values ($1,$2,$3,0,$4) returning *",[job,log,'S'+seq,total])).rows[0];
  const file=(await db.query("insert into exact_sheets.src_file (account_code,workbook_name,drive_file_id) values ($1,$2,$3) returning id",['A'+seq,'w'+seq,'app:'+seq])).rows[0].id;
  const tab=(await db.query("insert into exact_sheets.src_tab (file_id,tab_name,source_tab_key,header_row,ncols,sheet_run_id) values ($1,$2,exact_sheets.tab_key_for($2),1,3,$3) returning id",[file,'S'+seq,run.id])).rows[0].id;
  return {job,run,tab};
}
const plan=(tab,rowNumber,rowIndex,nid,code,extra=[])=>({operations:[
  {op:'source_row.store',ref:'s1',tab_id:tab,row_number:rowNumber,source_row_index:rowIndex,cells:['a','b','c']},
  {op:'person.create',ref:'p1'},
  {op:'identifier.ensure',person_ref:'p1',kind:'national_id',value:nid,reason:'import'},
  {op:'account.ensure',ref:'a1',person_ref:'p1',account_id:acct},
  {op:'legacy_mapping.ensure',ref:'l1',employee_account_ref:'a1',person_ref:'p1'},
  {op:'profile.upsert',employee_account_ref:'a1',legacy_employee_ref:'l1',employee_name:'x',employee_code:code,legacy_row:{a:1}},
  {op:'payroll.upsert',period_year:2026,period_month:1,account_id:acct,person_ref:'p1',employee_account_ref:'a1',
   employee_code:code,national_id:nid,employee_name:'x',source_row:rowNumber,source_type:'payroll',source_row_ref:'s1'},
  {op:'link.store',source_row_ref:'s1',basis:'nid_current',nid_seen:nid},...extra]});
const commit=async(runId,token,batch,start,end,p)=>(await db.query("select * from public.commit_import_batch($1,$2,$3,$4,$5,$6)",[runId,token,batch,start,end,p])).rows[0];
const claim=async(runId,token)=>(await db.query("select * from public.claim_import_sheet($1,$2,240)",[runId,token])).rows;

// 1. window sequencing
try {
  const {run,tab}=await newRun(800);
  let t=crypto.randomUUID(); await claim(run.id,t);
  await commit(run.id,t,crypto.randomUUID(),0,400,plan(tab,2,0,'29001030000001','W-1'));
  t=crypto.randomUUID(); await claim(run.id,t);
  let msg='';
  try { await commit(run.id,t,crypto.randomUUID(),500,800,plan(tab,502,500,'29001030000002','W-2')); } catch(e){ msg=e.message; }
  const after=(await db.query("select next_row,last_committed_row from public.import_sheet_runs where id=$1",[run.id])).rows[0];
  const written=(await db.query("select count(*) c from public.monthly_payroll_records where employee_code='W-2'")).rows[0].c;
  check('1: a window that skips rows is refused', /must start at row/.test(msg), msg.slice(0,60));
  check('1: the cursor did not move and nothing was written', Number(after.next_row)===400 && Number(written)===0, `next=${after.next_row} written=${written}`);
} catch(e){ check('1: window sequencing', false, e.message.slice(0,90)); }

// 2. concurrency and the lease
try {
  const {run,tab}=await newRun(800);
  const a=crypto.randomUUID(), b=crypto.randomUUID();
  const gotA=await claim(run.id,a);
  const gotB=await claim(run.id,b);            // A holds a live lease: B must get nothing
  check('2: a second worker cannot claim a sheet with a live lease', gotA.length===1 && gotB.length===0, `A=${gotA.length} B=${gotB.length}`);
  await commit(run.id,a,crypto.randomUUID(),0,400,plan(tab,2,0,'29001030000003','C-1'));
  const gotB2=await claim(run.id,b);           // lease released at the end of the batch
  let msg='';
  try { await commit(run.id,a,crypto.randomUUID(),400,800,plan(tab,402,400,'29001030000004','C-2')); } catch(e){ msg=e.message; }
  const after=(await db.query("select next_row from public.import_sheet_runs where id=$1",[run.id])).rows[0];
  check('2: the old worker cannot write after losing the lease', /lease token does not own/.test(msg), msg.slice(0,60));
  check('2: the cursor moved once', Number(after.next_row)===400 && gotB2.length===1, `next=${after.next_row} B2=${gotB2.length}`);
} catch(e){ check('2: concurrency', false, e.message.slice(0,90)); }

// 3. cumulative review verdict
try {
  const {run,tab}=await newRun(800);
  let t=crypto.randomUUID(); await claim(run.id,t);
  const p1=plan(tab,2,0,'29001030000005','V-1');
  p1.operations.push({op:'review.enqueue',source_row_ref:'s1',reason:'no_nid_has_data',detail:'first batch'});
  await commit(run.id,t,crypto.randomUUID(),0,400,p1);
  t=crypto.randomUUID(); await claim(run.id,t);
  const out=await commit(run.id,t,crypto.randomUUID(),400,800,plan(tab,402,400,'29001030000006','V-2'));
  check('3: review in an earlier batch still marks the sheet', out.status==='completed_with_errors', `status=${out.status}`);
} catch(e){ check('3: cumulative review verdict', false, e.message.slice(0,90)); }

// 4. a failing write rolls the whole batch back
try {
  const {run,tab}=await newRun(10);
  const t=crypto.randomUUID(); await claim(run.id,t);
  const p=plan(tab,2,0,'29001030000007','F-1');
  p.operations[6].not_a_column = 1;   // refused by the column whitelist, last in the batch
  let msg='';
  try { await commit(run.id,t,crypto.randomUUID(),0,10,p); } catch(e){ msg=e.message; }
  const after=(await db.query("select next_row,last_committed_row,status from public.import_sheet_runs where id=$1",[run.id])).rows[0];
  const persons=(await db.query("select count(*) c from public.person_identifiers where value='29001030000007'")).rows[0].c;
  const pay=(await db.query("select count(*) c from public.monthly_payroll_records where employee_code='F-1'")).rows[0].c;
  check('4: a failed batch writes nothing', /is not allowed/.test(msg) && Number(persons)===0 && Number(pay)===0, `msg=${msg.slice(0,40)} persons=${persons} pay=${pay}`);
  check('4: a failed batch leaves the cursor alone', Number(after.next_row)===0 && Number(after.last_committed_row)===-1 && after.status==='processing', `next=${after.next_row} last=${after.last_committed_row} status=${after.status}`);
} catch(e){ check('4: rollback', false, e.message.slice(0,90)); }

console.log(`\n${pass} passed, ${fail} failed`);
