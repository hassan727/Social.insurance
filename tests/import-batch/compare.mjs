import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync, existsSync, writeFileSync } from 'fs';

const dir='supabase/migrations/';
const db = new PGlite('/tmp/pgcmp');
const q=async (s,p)=> p ? db.query(s,p) : db.exec(s);
const t0=Date.now();

const ready=(await db.query("select to_regclass('public.import_sheet_runs') t")).rows[0].t;
if (!ready) {
  for (const st of ['create role anon','create role authenticated','create role service_role','create schema if not exists auth']) { try{await q(st);}catch(e){} }
  for (const f of readdirSync(dir).filter(f=>f.endsWith('.sql')&&!f.endsWith('.down.sql')).sort()){
    if (f.startsWith('20261227')||f.startsWith('20261228')||f.startsWith('20261128000005')) continue;
    try{ await q(readFileSync(dir+f,'utf8')); }catch(e){}
  }
  await q(readFileSync('/tmp/identity_boot.sql','utf8'));
  for (const f of ['20261227000001_import_lifecycle.sql','20261227000002_commit_import_batch.sql','20261227000003_import_plan_columns.sql','20261227000004_commit_import_batch_v2.sql','20261228000001_import_refs_in_ops.sql','20261228000002_import_batch_semantics.sql'])
    await q(readFileSync(dir+f,'utf8'));
  await q("insert into public.company_accounts (account_code, account_name) values ('GAZ','غاز')");
  console.log('schema built in', ((Date.now()-t0)/1000).toFixed(1)+'s');
}
const acct=(await db.query("select id from public.company_accounts where account_code='GAZ'")).rows[0].id;
const sheets=JSON.parse(readFileSync('/tmp/sheet_rows.json','utf8'));

const tabs=existsSync('/tmp/pgcmp_tabs.json')?JSON.parse(readFileSync('/tmp/pgcmp_tabs.json','utf8')):{};
// one file -> one job -> one import log -> 13 sheet runs
let job=(await db.query("select id from public.import_jobs where file_name='غاز - منقحة - 8 ديسمبر.xlsx'")).rows[0]?.id;
let logId;
if (!job) {
  logId=(await db.query("insert into public.import_logs (source_type, file_name, status) values ('employees','غاز - منقحة - 8 ديسمبر.xlsx','running') returning id")).rows[0].id;
  job=(await db.query("insert into public.import_jobs (file_name,storage_path,file_sha256,account_id,total_sheets) values ('غاز - منقحة - 8 ديسمبر.xlsx','p',$1,$2,$3) returning id",['b'.repeat(64),acct,sheets.length])).rows[0].id;
  for (let i=0;i<sheets.length;i++){
    const s=sheets[i];
    const file=(await db.query("insert into exact_sheets.src_file (account_code,workbook_name,drive_file_id) values ($1,$2,$3) returning id",['GAZ','غاز - منقحة - 8 ديسمبر',s.tab])).rows[0].id;
    const tab=(await db.query("insert into exact_sheets.src_tab (file_id,tab_name,header_row,ncols) values ($1,$2,$3,30) returning id",[file,s.tab,s.header_row])).rows[0].id;
    tabs[s.tab]=tab;
    await db.query("insert into public.import_sheet_runs (job_id,import_log_id,sheet_name,sheet_index,total_rows) values ($1,$2,$3,$4,$5)",[job,logId,s.tab,i,s.data_rows]);
  }
  writeFileSync('/tmp/pgcmp_tabs.json', JSON.stringify(tabs));
  console.log('job', job, 'with', sheets.length, 'sheet runs');
}
const log=(await db.query("select import_log_id from public.import_sheet_runs where job_id=$1 order by sheet_index limit 1",[job])).rows[0].import_log_id;
const personByNid=new Map();
for (const r of (await db.query("select value, person_id from public.person_identifiers where kind='national_id' and is_current")).rows) personByNid.set(r.value,r.person_id);

const BATCH=400;
async function runSheet(idx){
  const s=sheets[idx];
  const run=(await db.query("select * from public.import_sheet_runs where job_id=$1 and sheet_index=$2",[job,idx])).rows[0];
  const tabId=tabs[s.tab];
  // a lease left behind by an interrupted attempt expires; clear it like the reaper does
  await db.query("update public.import_sheet_runs set lease_token=null, lease_expires_at=null where id=$1 and (lease_expires_at is null or lease_expires_at < now())",[run.id]);
  let next=Number(run.next_row);
  let batches=0; const started=Date.now();
  while (next < s.data_rows) {
    const end=Math.min(next+BATCH, s.data_rows);
    const ops=[];
    const inBatch=new Map();   // nid -> ref of the person this window already planned
    for (let r=next;r<end;r++){
      const nid=s.nids[r]||'';
      ops.push({op:'source_row.store',ref:'s'+r,tab_id:tabId,row_number:s.header_row+r+1,source_row_index:r,cells:[nid,'x','x']});
      if (nid.length===14){
        const known=personByNid.get(nid);
        if (known){
          ops.push({op:'identifier.ensure',person_id:known,kind:'national_id',value:nid,reason:'import'});
          ops.push({op:'account.ensure',ref:'a'+r,person_id:known,account_id:acct});
        } else if (inBatch.has(nid)) {
          // the same national id twice in one window: the second row uses the first row's person
          const ref=inBatch.get(nid);
          ops.push({op:'identifier.ensure',person_ref:ref,kind:'national_id',value:nid,reason:'import'});
          ops.push({op:'account.ensure',ref:'a'+r,person_ref:ref,account_id:acct});
        } else {
          ops.push({op:'person.create',ref:'p'+r});
          ops.push({op:'identifier.ensure',person_ref:'p'+r,kind:'national_id',value:nid,reason:'import'});
          ops.push({op:'account.ensure',ref:'a'+r,person_ref:'p'+r,account_id:acct});
          inBatch.set(nid,'p'+r);
        }
      }
    }
    const t=crypto.randomUUID();
    const got=await q("select * from public.claim_import_sheet($1,$2,240)",[run.id,t]);
    if (got.rows.length===0) throw new Error('claim returned nothing for '+s.tab+' at '+next);
    await q("select * from public.commit_import_batch($1,$2,$3,$4,$5,$6)",[run.id,t,crypto.randomUUID(),next,end,JSON.stringify({operations:ops})]);
    for (const r of (await db.query("select value, person_id from public.person_identifiers where kind='national_id' and is_current and value = ANY($1)",[s.nids.slice(next,end).filter(x=>x.length===14)])).rows) personByNid.set(r.value,r.person_id);
    next=end; batches++;
  }
  const after=(await db.query("select status,next_row,last_committed_row from public.import_sheet_runs where id=$1",[run.id])).rows[0];
  const committed=(await db.query("select count(*) c, count(distinct source_row_index) d, min(source_row_index) mn, max(source_row_index) mx from exact_sheets.src_row where tab_id=$1",[tabId])).rows[0];
  const res={tab:s.tab,index:idx,data_rows:s.data_rows,batches,committed:Number(committed.c),distinct:Number(committed.d),min:Number(committed.mn),max:Number(committed.mx),status:after.status,next_row:Number(after.next_row),last:Number(after.last_committed_row),secs:Number(((Date.now()-started)/1000).toFixed(1))};
  res.missing=res.data_rows-res.distinct;
  res.dupes=res.committed-res.distinct;
  console.log(JSON.stringify(res));
  return res;
}

const want=process.argv.slice(2).map(Number);
const results=[];
for (const i of want) { try { results.push(await runSheet(i)); } catch(e){ console.log('ERROR tab '+i+': '+e.message); } }
const path='/tmp/cmp_results.json';
const all=existsSync(path)?JSON.parse(readFileSync(path,'utf8')):[];
for (const r of results){ const k=all.findIndex(x=>x.index===r.index); if(k>=0) all[k]=r; else all.push(r); }
writeFileSync(path, JSON.stringify(all.sort((a,b)=>a.index-b.index),null,1));
console.log('elapsed', ((Date.now()-t0)/1000).toFixed(1)+'s');
await db.close();
