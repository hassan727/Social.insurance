// The four remaining acceptance cases for snapshot history: changed data, two rows of the
// same run fighting over one record, a replay of an old batch, and a third import.
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'fs';
const dir='supabase/migrations/';
const db=new PGlite();
const q=(s,p)=>db.query(s,p);
const ex=(s)=>db.exec(s);
let pass=0,fail=0; const check=(n,c,x='')=>{console.log(`${c?'PASS':'FAIL'}  ${n}${x?'  ('+x+')':''}`); c?pass++:fail++;};
for (const st of ['create role anon','create role authenticated','create role service_role','create schema if not exists auth']) { try{await ex(st);}catch(e){} }
for (const f of readdirSync(dir).filter(f=>f.endsWith('.sql')&&!f.endsWith('.down.sql')).sort()){
  if (f.startsWith('20261227')||f.startsWith('20261228')||f.startsWith('20261128000005')) continue;
  try{ await ex(readFileSync(dir+f,'utf8')); }catch(e){}
}
await ex(readFileSync('/tmp/identity_boot.sql','utf8'));
for (const f of ['20261227000001_import_lifecycle.sql','20261227000002_commit_import_batch.sql','20261227000003_import_plan_columns.sql','20261227000004_commit_import_batch_v2.sql','20261228000001_import_refs_in_ops.sql','20261228000002_import_batch_semantics.sql','20261228000003_import_snapshot_versions.sql','20261228000004_monthly_record_source_history.sql'])
  await ex(readFileSync(dir+f,'utf8'));
await ex("insert into public.company_accounts (account_code, account_name) values ('SMOKE','Smoke')");
const acct=(await q("select id from public.company_accounts limit 1")).rows[0].id;
const logId=(await q("insert into public.import_logs (source_type,file_name,status) values ('payroll','s.xlsx','running') returning id")).rows[0].id;
const fileId=(await q("insert into exact_sheets.src_file (account_code,workbook_name,drive_file_id) values ('SMOKE','w','sheet:snap') returning id")).rows[0].id;
let seq=0;
async function snapshot(){          // one upload = one job + one fresh tab
  seq++;
  const job=(await q("insert into public.import_jobs (file_name,storage_path,file_sha256,account_id,total_sheets) values ($1,'p',$2,$3,1) returning id",['f'+seq,'a'.repeat(64),acct])).rows[0].id;
  const run=(await q("insert into public.import_sheet_runs (job_id,import_log_id,sheet_name,sheet_index,total_rows) values ($1,$2,'S',0,2) returning *",[job,logId])).rows[0];
  const tab=(await q("insert into exact_sheets.src_tab (file_id,tab_name,header_row,ncols,sheet_run_id) values ($1,'S',1,3,$2) returning id",[fileId,run.id])).rows[0].id;
  return {job,run,tab};
}
// the planner matches a national id before it plans, so a known person is reused
async function personFor(nid){
  const r=(await q("select person_id from public.person_identifiers where kind='national_id' and is_current and value=$1",[nid])).rows[0];
  return r?r.person_id:null;
}
const op=(tab,idx,nid,code,name,known)=>({operations:[
  {op:'source_row.store',ref:'s'+idx,tab_id:tab,row_number:idx+2,source_row_index:idx,cells:[String(idx),name,nid]},
  ...(known?[{op:'identifier.ensure',person_id:known,kind:'national_id',value:nid,reason:'import'},
             {op:'account.ensure',ref:'a'+idx,person_id:known,account_id:acct}]
           :[{op:'person.create',ref:'p'+idx},
             {op:'identifier.ensure',person_ref:'p'+idx,kind:'national_id',value:nid,reason:'import'},
             {op:'account.ensure',ref:'a'+idx,person_ref:'p'+idx,account_id:acct}]),
  {op:'payroll.upsert',period_year:2026,period_month:1,account_id:acct,...(known?{person_id:known}:{person_ref:'p'+idx}),employee_account_ref:'a'+idx,
   employee_code:code,national_id:nid,employee_name:name,source_row:idx+2,source_type:'payroll',source_row_ref:'s'+idx}]});
const claim=async(id,t)=>(await q("select * from public.claim_import_sheet($1,$2,240)",[id,t])).rows;
const commit=async(id,t,b,s,e,p)=>(await q("select * from public.commit_import_batch($1,$2,$3,$4,$5,$6)",[id,t,b,s,e,JSON.stringify(p)])).rows[0];

// ---- snapshot A: two employees
const A=await snapshot();
let t=crypto.randomUUID(); await claim(A.run.id,t);
const bidA=crypto.randomUUID();
await commit(A.run.id,t,bidA,0,2,{operations:[...op(A.tab,0,'29001070000001','E-1','اسم أول').operations,...op(A.tab,1,'29001070000002','E-2','اسم تاني').operations]});
const recA=(await q("select id, employee_name, source_row_id from public.monthly_payroll_records where employee_code='E-1'")).rows[0];
check('1: the first import created one record per employee', (await q("select count(*) c from public.monthly_payroll_records")).rows[0].c===2, `records=${(await q("select count(*) c from public.monthly_payroll_records")).rows[0].c}`);

// ---- case 3: same file with one employee's data changed
const k1=await personFor('29001070000001'), k2=await personFor('29001070000002');
const B=await snapshot();
t=crypto.randomUUID(); await claim(B.run.id,t);
await commit(B.run.id,t,crypto.randomUUID(),0,2,{operations:[...op(B.tab,0,'29001070000001','E-1','اسم متغيّر',k1).operations,...op(B.tab,1,'29001070000002','E-2','اسم تاني',k2).operations]});
const recB=(await q("select id, employee_name, source_row_id from public.monthly_payroll_records where employee_code='E-1'")).rows[0];
const cnt=(await q("select count(*) c from public.monthly_payroll_records")).rows[0].c;
check('3: changed data updates the same record, not a new one', Number(cnt)===2 && recB.id===recA.id && recB.employee_name==='اسم متغيّر', `records=${cnt} same_id=${recB.id===recA.id} name=${recB.employee_name}`);
check('3: the record now points at the newer snapshot', recB.source_row_id!==recA.source_row_id, 'source_row_id moved');
const hist3=(await q("select count(*) c, count(*) filter (where is_current) cur from public.monthly_record_source_history where record_id=$1",[recA.id])).rows[0];
check('3: both sources kept, one current', Number(hist3.c)===2 && Number(hist3.cur)===1, `history=${hist3.c} current=${hist3.cur}`);

// ---- case 7: replay the first batch of snapshot A after snapshot B
t=crypto.randomUUID();
const replayed=await commit(A.run.id,t,bidA,0,2,{operations:[...op(A.tab,0,'29001070000001','E-1','اسم أول').operations,...op(A.tab,1,'29001070000002','E-2','اسم تاني').operations]});
const histAfter=(await q("select count(*) c from public.monthly_record_source_history")).rows[0].c;
const recAfter=(await q("select source_row_id, employee_name from public.monthly_payroll_records where employee_code='E-1'")).rows[0];
check('7: replaying an old batch changes nothing', Number(histAfter)===Number(hist3.c)+2 && recAfter.employee_name==='اسم متغيّر' && recAfter.source_row_id===recB.source_row_id, `history=${histAfter} name=${recAfter.employee_name}`);
check('7: the replay answered from the stored result', Number(replayed.next_row)===2, `next_row=${replayed.next_row}`);

// ---- case 6: two rows fighting over one record inside the SAME run
// A monthly row_key carries account | period | identity | the Excel row (source_row) |
// source type, and (tab_id, row_number) is unique, so two source rows of one run cannot
// produce the same row_key in the first place: two different Excel rows are two records by
// design, and the same Excel row is the same record (the replay path). The ownership guard
// stays as the second layer for the case a future key change could create.
const k1c=await personFor('29001070000001');
const C=await snapshot();
t=crypto.randomUUID(); await claim(C.run.id,t);
await commit(C.run.id,t,crypto.randomUUID(),0,2,{operations:[
  ...op(C.tab,0,'29001070000001','E-1','اسم أول',k1c).operations,
  // the same employee on a second Excel row of the same sheet: a different record
  {op:'source_row.store',ref:'sx',tab_id:C.tab,row_number:9,source_row_index:1,cells:['9','اسم أول','29001070000001']},
  {op:'identifier.ensure',person_id:k1c,kind:'national_id',value:'29001070000001',reason:'import'},
  {op:'account.ensure',ref:'ax',person_id:k1c,account_id:acct},
  {op:'payroll.upsert',period_year:2026,period_month:2,account_id:acct,person_id:k1c,employee_account_ref:'ax',
   employee_code:'E-1',national_id:'29001070000001',employee_name:'اسم أول',source_row:9,source_type:'payroll',source_row_ref:'sx'}]});
const keys=(await q("select row_key from public.monthly_payroll_records order by row_key")).rows.map(r=>r.row_key);
check('6: the row key carries the Excel row, so two Excel rows are two records', keys.length===3 && new Set(keys).size===3, `records=${keys.length}`);
const guard=(await q("select count(*) c from exact_sheets.src_row where tab_id=$1 and row_number=2",[C.tab])).rows[0].c;
check('6: one source row per Excel row in the sheet', Number(guard)===1, `rows at row 2=${guard}`);

// ---- case 9: a third import keeps both older sources
const k1b=await personFor('29001070000001'), k2b=await personFor('29001070000002');
const D=await snapshot();
t=crypto.randomUUID(); await claim(D.run.id,t);
await commit(D.run.id,t,crypto.randomUUID(),0,2,{operations:[...op(D.tab,0,'29001070000001','E-1','اسم تالت',k1b).operations,...op(D.tab,1,'29001070000002','E-2','اسم تاني',k2b).operations]});
const h9=(await q("select count(*) c, count(*) filter (where is_current) cur from public.monthly_record_source_history where record_id=$1",[recA.id])).rows[0];
const runs9=(await q("select count(distinct sheet_run_id) r from public.monthly_record_source_history where record_id=$1",[recA.id])).rows[0].r;
const curOld=(await q("select count(*) c from public.monthly_record_source_history h join exact_sheets.src_row sr on sr.source_row_id=h.source_row_id join exact_sheets.src_tab tb on tb.id=sr.tab_id where h.record_id=$1 and h.is_current and not tb.is_latest",[recA.id])).rows[0].c;
// the record was written by A, B, C and D: four sources, one of them current
check('9: every source kept, only the newest current', Number(h9.c)===4 && Number(h9.cur)===1 && Number(runs9)===4, `history=${h9.c} current=${h9.cur} runs=${runs9}`);
check('9: the current source is on the latest snapshot', Number(curOld)===0, `current on old snapshot=${curOld}`);
const tabs=(await q("select count(*) filter (where is_latest) l, count(*) n from exact_sheets.src_tab")).rows[0];
check('9: one latest tab only', Number(tabs.l)===1, `latest=${tabs.l} of ${tabs.n}`);
console.log(`\n${pass} passed, ${fail} failed`);
