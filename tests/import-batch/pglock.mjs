import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'fs';
const db = await PGlite.create();
const q=async s=>db.exec(s);
let pass=0, fail=0;
const check=(n,c,x='')=>{ console.log(`${c?'PASS':'FAIL'}  ${n}${x?'  ('+x+')':''}`); c?pass++:fail++; };
for (const st of ['create role anon','create role authenticated','create role service_role','create schema if not exists auth']) { try{await q(st);}catch(e){} }
const dir='supabase/migrations/';
for (const f of readdirSync(dir).filter(f=>f.endsWith('.sql')&&!f.endsWith('.down.sql')).sort()){
  if (f.startsWith('20261227')||f.startsWith('20261228')||f.startsWith('20261128000005')) continue;
  try{ await q(readFileSync(dir+f,'utf8')); }catch(e){}
}
await q(readFileSync('/tmp/identity_boot.sql','utf8'));
for (const f of ['20261227000001_import_lifecycle.sql','20261227000002_commit_import_batch.sql','20261227000003_import_plan_columns.sql','20261227000004_commit_import_batch_v2.sql','20261228000001_import_refs_in_ops.sql','20261228000002_import_batch_semantics.sql','20261228000003_import_snapshot_versions.sql','20261228000004_monthly_record_source_history.sql','20261228000005_tab_identity.sql'])
  await q(readFileSync(dir+f,'utf8'));
await q("insert into public.company_accounts (account_code, account_name) values ('SMOKE','Smoke')");
const acct=(await db.query("select id from public.company_accounts limit 1")).rows[0].id;
const log=(await db.query("insert into public.import_logs (source_type, file_name) values ('payroll','s.xlsx') returning id")).rows[0].id;
let seq=0;
async function newRun(total){
  seq++;
  const job=(await db.query("insert into public.import_jobs (file_name,storage_path,file_sha256,account_id,total_sheets) values ($1,'p',$2,$3,1) returning id",['f'+seq,'a'.repeat(64),acct])).rows[0].id;
  const run=(await db.query("insert into public.import_sheet_runs (job_id,import_log_id,sheet_name,sheet_index,total_rows) values ($1,$2,$3,0,$4) returning *",[job,log,'S'+seq,total])).rows[0];
  const file=(await db.query("insert into exact_sheets.src_file (account_code,workbook_name,drive_file_id) values ($1,$2,$3) returning id",['A'+seq,'w'+seq,'app:'+seq])).rows[0].id;
  const tab=(await db.query("insert into exact_sheets.src_tab (file_id,tab_name,source_tab_key,header_row,ncols,sheet_run_id) values ($1,$2,exact_sheets.tab_key_for($2),1,3,$3) returning id",[file,'S'+seq,run.id])).rows[0].id;
  return {job,run,tab};
}
const one=(tab,rn,ri,nid,code,extra)=>({operations:[
  {op:'source_row.store',ref:'s1',tab_id:tab,row_number:rn,source_row_index:ri,cells:['a','b','c']},
  {op:'person.create',ref:'p1'},
  {op:'identifier.ensure',person_ref:'p1',kind:'national_id',value:nid,reason:'import'},
  {op:'account.ensure',ref:'a1',person_ref:'p1',account_id:acct},
  {op:'payroll.upsert',period_year:2026,period_month:1,account_id:acct,person_ref:'p1',employee_account_ref:'a1',
   employee_code:code,national_id:nid,employee_name:'x',source_row:rn,source_type:'payroll',source_row_ref:'s1'}, ...(extra||[])]});
const claim=async(id,t)=>(await db.query("select * from public.claim_import_sheet($1,$2,240)",[id,t])).rows;
const commit=async(id,t,b,s,e,p)=>(await db.query("select * from public.commit_import_batch($1,$2,$3,$4,$5,$6)",[id,t,b,s,e,JSON.stringify(p)])).rows[0];

// T1: same batch id and range, different operations -> refused, nothing written
try {
  const {run,tab}=await newRun(400);
  let t=crypto.randomUUID(); await claim(run.id,t);
  const bid=crypto.randomUUID();
  await commit(run.id,t,bid,0,400,one(tab,2,0,'29001060000001','L-1'));
  const before=(await db.query("select count(*) c from exact_sheets.src_row where tab_id=$1",[tab])).rows[0].c;
  let msg='';
  try { t=crypto.randomUUID(); await claim(run.id,t); await commit(run.id,t,bid,0,400,one(tab,2,0,'29001060000002','L-2')); } catch(e){ msg=e.message; }
  const after=(await db.query("select count(*) c from exact_sheets.src_row where tab_id=$1",[tab])).rows[0].c;
  const second=(await db.query("select count(*) c from public.person_identifiers where value='29001060000002'")).rows[0].c;
  check('T1: the same batch id with a different plan is refused', /different plan/.test(msg), msg.slice(0,70));
  check('T1: the second plan wrote nothing', Number(before)===Number(after) && Number(second)===0, `rows ${before}->${after} nid2=${second}`);
} catch(e){ check('T1', false, e.message.slice(0,90)); }

// T2: the lease expires with nobody else claiming -> the old token cannot write
try {
  const {run,tab}=await newRun(400);
  const t=crypto.randomUUID(); await claim(run.id,t);
  await db.query("update public.import_sheet_runs set lease_expires_at = now() - interval '1 minute' where id=$1",[run.id]);
  let msg='';
  try { await commit(run.id,t,crypto.randomUUID(),0,400,one(tab,2,0,'29001060000003','L-3')); } catch(e){ msg=e.message; }
  const after=(await db.query("select next_row,last_committed_row from public.import_sheet_runs where id=$1",[run.id])).rows[0];
  const wrote=(await db.query("select count(*) c from public.import_sheet_runs where id=$1 and next_row>0",[run.id])).rows[0].c;
  check('T2: an expired lease cannot write even with no other worker', /has expired/.test(msg), msg.slice(0,60));
  check('T2: the cursor stayed put', Number(after.next_row)===0 && Number(after.last_committed_row)===-1, `next=${after.next_row} last=${after.last_committed_row}`);
} catch(e){ check('T2', false, e.message.slice(0,90)); }

// T3: the commit locks the sheet row before it checks the lease
const src=readFileSync('supabase/migrations/20261228000002_import_batch_semantics.sql','utf8');
const lockAt=src.indexOf('FOR UPDATE');
const leaseAt=src.indexOf('lease token does not own');
check('T3: the commit takes FOR UPDATE on the sheet run before the lease check', lockAt>0 && lockAt<leaseAt, `for-update at ${lockAt}, lease check at ${leaseAt}`);
const claimSrc=src.slice(src.indexOf('CREATE OR REPLACE FUNCTION public.claim_import_sheet'), src.indexOf('REVOKE ALL ON FUNCTION public.claim_import_sheet'));
check('T3: the claim is a single conditional UPDATE ... RETURNING', /UPDATE public\.import_sheet_runs[\s\S]*WHERE[\s\S]*RETURNING/.test(claimSrc) && !/SELECT[\s\S]*INTO[\s\S]*UPDATE/.test(claimSrc), 'one statement, no read-then-write');
console.log(`\n${pass} passed, ${fail} failed`);
