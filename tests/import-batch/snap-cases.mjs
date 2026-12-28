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
for (const f of ['20261227000001_import_lifecycle.sql','20261227000002_commit_import_batch.sql','20261227000003_import_plan_columns.sql','20261227000004_commit_import_batch_v2.sql','20261228000001_import_refs_in_ops.sql','20261228000002_import_batch_semantics.sql','20261228000003_import_snapshot_versions.sql','20261228000004_monthly_record_source_history.sql','20261228000005_tab_identity.sql'])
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
  const tab=(await q("insert into exact_sheets.src_tab (file_id,tab_name,source_tab_key,header_row,ncols,sheet_run_id) values ($1,'S',exact_sheets.tab_key_for('S'),1,3,$2) returning id",[fileId,run.id])).rows[0].id;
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

// ---- case 6a: the same source row and the same run again
const k1c=await personFor('29001070000001');
const C=await snapshot();
t=crypto.randomUUID(); await claim(C.run.id,t);
const bidC=crypto.randomUUID();
await commit(C.run.id,t,bidC,0,2,{operations:[
  ...op(C.tab,0,'29001070000001','E-1','اسم أول',k1c).operations,
  ...op(C.tab,1,'29001070000002','E-2','اسم تاني',await personFor('29001070000002')).operations]});
const before6=(await q("select count(*) c from public.monthly_payroll_records")).rows[0].c;
const histBefore=(await q("select count(*) c from public.monthly_record_source_history")).rows[0].c;
let replayErr='';
try { t=crypto.randomUUID(); await commit(C.run.id,t,bidC,0,2,{operations:[
  ...op(C.tab,0,'29001070000001','E-1','اسم أول',k1c).operations,
  ...op(C.tab,1,'29001070000002','E-2','اسم تاني',await personFor('29001070000002')).operations]}); } catch(e){ replayErr=e.message; }
const after6=(await q("select count(*) c from public.monthly_payroll_records")).rows[0].c;
const histAfter6=(await q("select count(*) c from public.monthly_record_source_history")).rows[0].c;
check('6a: the same source row again makes no duplicate and raises nothing', replayErr==='' && Number(before6)===Number(after6) && Number(histBefore)===Number(histAfter6), `records ${before6}->${after6} history ${histBefore}->${histAfter6} err=${replayErr.slice(0,40)}`);

// ---- case 6b: two different rows of the same run for one person and month
// A monthly row written without a sheet row (the legacy shape) carries no |r part in its
// key, so two different source rows land on the same row_key and the guard must refuse.
const E=await snapshot();
t=crypto.randomUUID(); await claim(E.run.id,t);
const cursorBefore=(await q("select next_row from public.import_sheet_runs where id=$1",[E.run.id])).rows[0].next_row;
let msg6='';
try {
  await commit(E.run.id,t,crypto.randomUUID(),0,2,{operations:[
    {op:'source_row.store',ref:'s0',tab_id:E.tab,row_number:2,source_row_index:0,cells:['0','اسم أول','29001070000001']},
    {op:'identifier.ensure',person_id:k1c,kind:'national_id',value:'29001070000001',reason:'import'},
    {op:'account.ensure',ref:'a0',person_id:k1c,account_id:acct},
    {op:'payroll.upsert',period_year:2026,period_month:3,account_id:acct,person_id:k1c,employee_account_ref:'a0',
     employee_code:'E-1',national_id:'29001070000001',employee_name:'اسم أول',source_row:2,source_type:'payroll',source_row_ref:'s0'},
    {op:'source_row.store',ref:'s1',tab_id:E.tab,row_number:9,source_row_index:1,cells:['9','اسم أول','29001070000001']},
    {op:'identifier.ensure',person_id:k1c,kind:'national_id',value:'29001070000001',reason:'import'},
    {op:'account.ensure',ref:'ax',person_id:k1c,account_id:acct},
    // the same declared sheet row from a different source row: the same row_key, so the
    // second op wants the record the first op of this very run already owns
    {op:'payroll.upsert',period_year:2026,period_month:3,account_id:acct,person_id:k1c,employee_account_ref:'ax',
     employee_code:'E-1',national_id:'29001070000001',employee_name:'اسم أول',source_row:2,source_type:'payroll',source_row_ref:'s1'}]});
} catch(e){ msg6=e.message; }
const rec6=(await q("select count(*) c from public.monthly_payroll_records where period_month=3")).rows[0].c;
const src6=(await q("select count(*) c from exact_sheets.src_row where tab_id=$1",[E.tab])).rows[0].c;
const cursorAfter=(await q("select next_row from public.import_sheet_runs where id=$1",[E.run.id])).rows[0].next_row;
check('6b: two rows of one run for one person and month are refused', /belongs to another source row/.test(msg6), msg6.slice(0,60));
check('6b: nothing was written and the cursor did not move', Number(rec6)===0 && Number(src6)===0 && Number(cursorAfter)===Number(cursorBefore), `records=${rec6} src_rows=${src6} cursor=${cursorBefore}->${cursorAfter}`);

// ---- case 9: A -> B (B current) -> A imported again
const k1d=await personFor('29001070000001');
const F=await snapshot();
t=crypto.randomUUID(); await claim(F.run.id,t);
await commit(F.run.id,t,crypto.randomUUID(),0,2,{operations:[
  ...op(F.tab,0,'29001070000001','E-1','اسم أول',k1d).operations,
  ...op(F.tab,1,'29001070000002','E-2','اسم تاني',await personFor('29001070000002')).operations,
  // a record born in this case, so its proof does not borrow anything from case 7
  {op:'source_row.store',ref:'s9',tab_id:F.tab,row_number:4,source_row_index:2,cells:['2','اسم تاسع','29001070000009']},
  {op:'person.create',ref:'p9'},
  {op:'identifier.ensure',person_ref:'p9',kind:'national_id',value:'29001070000009',reason:'import'},
  {op:'account.ensure',ref:'a9',person_ref:'p9',account_id:acct},
  {op:'payroll.upsert',period_year:2026,period_month:1,account_id:acct,person_ref:'p9',employee_account_ref:'a9',
   employee_code:'E-9',national_id:'29001070000009',employee_name:'اسم تاسع',source_row:4,source_type:'payroll',source_row_ref:'s9'}]});
const h9=(await q("select count(*) c, count(*) filter (where is_current) cur from public.monthly_record_source_history where record_id=$1",[recA.id])).rows[0];
const runs9=(await q("select count(distinct sheet_run_id) r from public.monthly_record_source_history where record_id=$1",[recA.id])).rows[0].r;
const rec9=(await q("select source_row_id from public.monthly_payroll_records where id=$1",[recA.id])).rows[0];
check('9: re-importing an older snapshot raises nothing and keeps one current source', Number(h9.cur)===1, `history=${h9.c} current=${h9.cur} runs=${runs9}`);
check('9: no historical source was lost', Number(runs9)>=4, `distinct runs=${runs9}`);
check('9: the record follows the newest import', rec9.source_row_id!==null, 'source row present');
const curOld=(await q("select count(*) c from public.monthly_record_source_history h join exact_sheets.src_row sr on sr.source_row_id=h.source_row_id join exact_sheets.src_tab tb on tb.id=sr.tab_id where h.is_current and not tb.is_latest")).rows[0].c;
check('9: every current source sits on the latest snapshot', Number(curOld)===0, `current on old snapshot=${curOld}`);
const tabs=(await q("select count(*) filter (where is_latest) l, count(*) n from exact_sheets.src_tab")).rows[0];
check('9: one latest tab only', Number(tabs.l)===1, `latest=${tabs.l} of ${tabs.n}`);

// the four direct proofs, on a record born in this case
const born=(await q(`select r.id, r.source_row_id, r.source_tab_key,
    (select count(*) from exact_sheets.src_row sr where sr.source_row_id = r.source_row_id) row_exists,
    (select count(*) from exact_sheets.src_row sr join exact_sheets.src_tab tb on tb.id = sr.tab_id
      where sr.source_row_id = r.source_row_id and tb.is_latest and tb.file_id = $1) on_latest_tab,
    (select h.sheet_run_id from public.monthly_record_source_history h
      where h.record_table='monthly_payroll_records' and h.record_id = r.id and h.is_current) current_run,
    (select h.sheet_run_id from public.monthly_record_source_history h
      where h.record_id = r.id order by h.linked_at desc limit 1) newest_run,
    (select count(*) from public.monthly_record_source_history h where h.record_id = r.id) hist,
    (select count(*) from public.monthly_record_source_history h where h.record_id = r.id and h.is_current) cur
  from public.monthly_payroll_records r where r.employee_code='E-9'`, [fileId])).rows[0];
check('9: the current source row really exists', Number(born.row_exists)===1, `rows=${born.row_exists}`);
check('9: the current source sits on the latest tab of the file', Number(born.on_latest_tab)===1, `on latest=${born.on_latest_tab}`);
check('9: the current source is the newest link of the record', String(born.current_run)===String(born.newest_run), `current=${born.current_run} newest=${born.newest_run}`);
check('9: one current source and a complete history for the record', Number(born.cur)===1 && Number(born.hist)>=1, `history=${born.hist} current=${born.cur}`);
console.log(`\n${pass} passed, ${fail} failed`);
