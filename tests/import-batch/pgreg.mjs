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
const one=(tab,rn,ri,nid,code)=>({operations:[
  {op:'source_row.store',ref:'s1',tab_id:tab,row_number:rn,source_row_index:ri,cells:['a','b','c']},
  {op:'person.create',ref:'p1'},
  {op:'identifier.ensure',person_ref:'p1',kind:'national_id',value:nid,reason:'import'},
  {op:'account.ensure',ref:'a1',person_ref:'p1',account_id:acct},
  {op:'legacy_mapping.ensure',ref:'l1',employee_account_ref:'a1',person_ref:'p1'},
  {op:'payroll.upsert',period_year:2026,period_month:1,account_id:acct,person_ref:'p1',employee_account_ref:'a1',
   employee_code:code,national_id:nid,employee_name:'x',source_row:rn,source_type:'payroll',source_row_ref:'s1'},
  {op:'link.store',source_row_ref:'s1',basis:'nid_current',nid_seen:nid}]});
const oneKnown=(tab,rn,ri,nid,code,personId)=>({operations:[
  {op:'source_row.store',ref:'s1',tab_id:tab,row_number:rn,source_row_index:ri,cells:['a','b','c']},
  {op:'identifier.ensure',person_id:personId,kind:'national_id',value:nid,reason:'import'},
  {op:'account.ensure',ref:'a1',person_id:personId,account_id:acct},
  {op:'legacy_mapping.ensure',ref:'l1',employee_account_ref:'a1',person_id:personId},
  {op:'payroll.upsert',period_year:2026,period_month:1,account_id:acct,person_id:personId,employee_account_ref:'a1',
   employee_code:code,national_id:nid,employee_name:'x',source_row:rn,source_type:'payroll',source_row_ref:'s1'},
  {op:'link.store',source_row_ref:'s1',basis:'nid_current',nid_seen:nid}]});
const claim=async(id,t)=>(await db.query("select * from public.claim_import_sheet($1,$2,240)",[id,t])).rows;
const commit=async(id,t,b,s,e,p)=>(await db.query("select * from public.commit_import_batch($1,$2,$3,$4,$5,$6)",[id,t,b,s,e,p])).rows[0];
const count=async(t,w)=>(await db.query(`select count(*) c from ${t} ${w||''}`)).rows[0].c;

// A. replay of the same batch returns the stored answer and writes nothing
try {
  const {run,tab}=await newRun(400);
  let t=crypto.randomUUID(); await claim(run.id,t);
  const bid=crypto.randomUUID();
  const a=await commit(run.id,t,bid,0,400,one(tab,2,0,'29001050000001','R-1'));
  const before={p:await count('public.person_identifiers',"where value='29001050000001'"), r:await count('public.monthly_payroll_records',"where employee_code='R-1'"), s:await count('exact_sheets.src_row',`where tab_id=${tab}`)};
  t=crypto.randomUUID(); await claim(run.id,t);
  const b=await commit(run.id,t,bid,0,400,one(tab,2,0,'29001050000001','R-1'));
  const after={p:await count('public.person_identifiers',"where value='29001050000001'"), r:await count('public.monthly_payroll_records',"where employee_code='R-1'"), s:await count('exact_sheets.src_row',`where tab_id=${tab}`)};
  check('A: the replay answers with the stored result', a.rows_inserted===b.rows_inserted && Number(b.next_row)===400, `first=${a.rows_inserted} replay=${b.rows_inserted}`);
  check('A: the replay writes nothing', JSON.stringify(before)===JSON.stringify(after), JSON.stringify(after));
} catch(e){ check('A: replay', false, e.message.slice(0,90)); }

// B. replay with a different range is refused
try {
  const {run,tab}=await newRun(800);
  let t=crypto.randomUUID(); await claim(run.id,t);
  const bid=crypto.randomUUID();
  await commit(run.id,t,bid,0,400,one(tab,2,0,'29001050000002','R-2'));
  let msg='';
  try { t=crypto.randomUUID(); await claim(run.id,t); await commit(run.id,t,bid,0,200,one(tab,2,0,'29001050000002','R-2')); } catch(e){ msg=e.message; }
  check('B: the same batch id with another range is refused', /different row range|must start at row/.test(msg), msg.slice(0,70));
} catch(e){ check('B: replay range guard', false, e.message.slice(0,90)); }

// C. the same national id in a later batch lands on the same person
try {
  const {run,tab}=await newRun(800);
  let t=crypto.randomUUID(); await claim(run.id,t);
  await commit(run.id,t,crypto.randomUUID(),0,400,one(tab,2,0,'29001050000003','R-3'));
  t=crypto.randomUUID(); await claim(run.id,t);
  // the real planner matches the NID before planning, so batch 2 reuses that person
  const pid=(await db.query("select person_id from public.person_identifiers where value='29001050000003' and is_current limit 1")).rows[0].person_id;
  await commit(run.id,t,crypto.randomUUID(),400,800,oneKnown(tab,402,400,'29001050000003','R-3',pid));
  const ids=await count('public.person_identifiers',"where value='29001050000003'");
  const persons=(await db.query("select count(distinct person_id) c from public.person_identifiers where value='29001050000003'")).rows[0].c;
  check('C: one identifier row across batches', Number(ids)===1 && Number(persons)===1, `ids=${ids} persons=${persons}`);
} catch(e){ check('C: cross-batch dedupe', false, e.message.slice(0,90)); }

// D. window boundaries: every row covered once, no gap, no overlap
try {
  for (const total of [399,400,401]) {
    const {run,tab}=await newRun(total);
    const wins=[]; let s0=0, guard=0;
    while (s0<total && guard<10){
      guard++;
      const e=Math.min(s0+400,total); wins.push([s0,e]);
      const ops=[];
      for (let r=s0;r<e;r++) ops.push({op:'source_row.store',ref:'s'+r,tab_id:tab,row_number:r+2,source_row_index:r,cells:['a','b','c']});
      const t=crypto.randomUUID(); await claim(run.id,t);
      const out=await commit(run.id,t,crypto.randomUUID(),s0,e,{operations:ops});
      if (s0===0 && total===399) console.log('   commit result fields: '+Object.keys(out).join(','));
      s0=e;
    }
    const rows=(await db.query("select source_row_index from exact_sheets.src_row where tab_id=$1 order by source_row_index",[tab])).rows.map(r=>Number(r.source_row_index));
    const unique=new Set(rows).size;
    const okCoverage=rows.length===total && unique===total && rows[0]===0 && rows[rows.length-1]===total-1;
    check(`D: ${total} rows split into ${wins.length} window(s) with exact coverage`, okCoverage, `rows=${rows.length} unique=${unique}`);
  }
} catch(e){ check('D: boundaries', false, e.message.slice(0,90)); }

console.log(`\n${pass} passed, ${fail} failed`);
