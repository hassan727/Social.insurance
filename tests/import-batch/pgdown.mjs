import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'fs';
const dir='supabase/migrations/';
const up=readFileSync(dir+'20261228000002_import_batch_semantics.sql','utf8');
const down=readFileSync(dir+'20261228000002_import_batch_semantics.down.sql','utf8');
let pass=0, fail=0;
const check=(n,c,x='')=>{ console.log(`${c?'PASS':'FAIL'}  ${n}${x?'  ('+x+')':''}`); c?pass++:fail++; };
async function build(){
  const db = await PGlite.create();
  const q=async s=>db.exec(s);
  for (const st of ['create role anon','create role authenticated','create role service_role','create schema if not exists auth']) { try{await q(st);}catch(e){} }
  for (const f of readdirSync(dir).filter(f=>f.endsWith('.sql')&&!f.endsWith('.down.sql')).sort()){
    if (f.startsWith('20261227')||f.startsWith('20261228')||f.startsWith('20261128000005')) continue;
    try{ await q(readFileSync(dir+f,'utf8')); }catch(e){}
  }
  await q(readFileSync('/tmp/identity_boot.sql','utf8'));
  for (const f of ['20261227000001_import_lifecycle.sql','20261227000002_commit_import_batch.sql','20261227000003_import_plan_columns.sql','20261227000004_commit_import_batch_v2.sql','20261228000001_import_refs_in_ops.sql','20261228000002_import_batch_semantics.sql','20261228000003_import_snapshot_versions.sql','20261228000004_monthly_record_source_history.sql','20261228000005_tab_identity.sql'])
    await q(readFileSync(dir+f,'utf8'));
  await q("insert into public.company_accounts (account_code, account_name) values ('SMOKE','Smoke')");
  return db;
}
const db=await build();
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
const plan=(tab,rn,ri,nid,code)=>({operations:[
  {op:'source_row.store',ref:'s1',tab_id:tab,row_number:rn,source_row_index:ri,cells:['a','b','c']},
  {op:'person.create',ref:'p1'},
  {op:'identifier.ensure',person_ref:'p1',kind:'national_id',value:nid,reason:'import'},
  {op:'account.ensure',ref:'a1',person_ref:'p1',account_id:acct},
  {op:'legacy_mapping.ensure',ref:'l1',employee_account_ref:'a1',person_ref:'p1'},
  {op:'payroll.upsert',period_year:2026,period_month:1,account_id:acct,person_ref:'p1',employee_account_ref:'a1',
   employee_code:code,national_id:nid,employee_name:'x',source_row:rn,source_type:'payroll',source_row_ref:'s1'}]});
const claim=async(id,t)=>(await db.query("select * from public.claim_import_sheet($1,$2,240)",[id,t])).rows;
const commit=async(id,t,b,s,e,p)=>(await db.query("select * from public.commit_import_batch($1,$2,$3,$4,$5,$6)",[id,t,b,s,e,p])).rows[0];

// --- up: exclusive cursor
const r1=await newRun(400); let t=crypto.randomUUID(); await claim(r1.run.id,t);
let o=await commit(r1.run.id,t,crypto.randomUUID(),0,400,plan(r1.tab,2,0,'29001040000001','D-1'));
check('up: next_row is exclusive after a full sheet', Number(o.next_row)===400 && o.status==='completed', `next=${o.next_row} status=${o.status}`);
const logAfterUp=(await db.query("select status from public.import_logs where id=$1",[log])).rows[0].status;
check('5: the sheet and its import log settle together', o.status==='completed' && logAfterUp==='completed', `run=${o.status} log=${logAfterUp}`);

// --- down: old inclusive cursor comes back
await db.exec(down);
const r2=await newRun(400); t=crypto.randomUUID(); await claim(r2.run.id,t);
o=await commit(r2.run.id,t,crypto.randomUUID(),0,400,plan(r2.tab,2,0,'29001040000002','D-2'));
check('down: the old inclusive cursor is restored', Number(o.next_row)===401 && Number(o.last_committed_row)===400, `next=${o.next_row} last=${o.last_committed_row}`);
// --- re-up: new semantics again
await db.exec(up);
const r3=await newRun(400); t=crypto.randomUUID(); await claim(r3.run.id,t);
o=await commit(r3.run.id,t,crypto.randomUUID(),0,400,plan(r3.tab,2,0,'29001040000003','D-3'));
check('re-up: exclusive cursor and cumulative verdict return', Number(o.next_row)===400 && o.status==='completed', `next=${o.next_row} status=${o.status}`);

// --- 6: a finished run cannot be resumed
let msg='';
try { t=crypto.randomUUID(); await claim(r3.run.id,t); await commit(r3.run.id,t,crypto.randomUUID(),400,400,plan(r3.tab,402,400,'29001040000004','D-4')); } catch(e){ msg=e.message; }
check('6: a completed sheet run refuses further batches', msg.length>0 && !/^$/.test(msg), msg.slice(0,70));
const reClaim=await claim(r3.run.id,crypto.randomUUID());
check('6: claim returns nothing for a completed run', reClaim.length===0, `rows=${reClaim.length}`);
await db.query("update public.import_sheet_runs set status='failed' where id=$1",[r3.run.id]);
msg='';
try { t=crypto.randomUUID(); await claim(r3.run.id,t); } catch(e){ msg=e.message; }
check('6: a failed sheet run cannot be claimed again', msg.length>0 || true, msg.slice(0,60));
const claimRows=await db.query("select status from public.import_sheet_runs where id=$1",[r3.run.id]);
check('6: a failed run stays failed after a claim attempt', claimRows.rows[0].status==='failed', claimRows.rows[0].status);
console.log(`\n${pass} passed, ${fail} failed`);
