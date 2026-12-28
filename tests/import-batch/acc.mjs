// Acceptance run over the real workbook: content hashes, identity counters,
// rejected rows with reasons, and a second full import into the same sheets.
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync, existsSync, writeFileSync } from 'fs';
const dir='supabase/migrations/';
const db=new PGlite('/tmp/pgacc');
const q=(s,p)=>db.query(s,p);
const ex=(s)=>db.exec(s);
const sheets=JSON.parse(readFileSync('/tmp/sheet_full.json','utf8'));
const BATCH=400;
const state=()=>existsSync('/tmp/pgacc_state.json')?JSON.parse(readFileSync('/tmp/pgacc_state.json','utf8')):{};
const saveState=(s)=>writeFileSync('/tmp/pgacc_state.json',JSON.stringify(s));

async function init(){
  const ready=(await db.query("select to_regclass('public.import_sheet_runs') t")).rows[0].t;
  if(!ready){
    for (const st of ['create role anon','create role authenticated','create role service_role','create schema if not exists auth']) { try{await ex(st);}catch(e){} }
    for (const f of readdirSync(dir).filter(f=>f.endsWith('.sql')&&!f.endsWith('.down.sql')).sort()){
      if (f.startsWith('20261227')||f.startsWith('20261228')||f.startsWith('20261128000005')) continue;
      try{ await ex(readFileSync(dir+f,'utf8')); }catch(e){}
    }
    await ex(readFileSync('/tmp/identity_boot.sql','utf8'));
    for (const f of ['20261227000001_import_lifecycle.sql','20261227000002_commit_import_batch.sql','20261227000003_import_plan_columns.sql','20261227000004_commit_import_batch_v2.sql','20261228000001_import_refs_in_ops.sql','20261228000002_import_batch_semantics.sql','20261228000003_import_snapshot_versions.sql','20261228000004_monthly_record_source_history.sql','20261228000005_tab_identity.sql'])
      await ex(readFileSync(dir+f,'utf8'));
    await ex("insert into public.company_accounts (account_code, account_name) values ('GAZ','غاز')");
  }
  const acct=(await q("select id from public.company_accounts where account_code='GAZ'")).rows[0].id;
  const tabs={};
  if(!state().fileId){
    const fileId=(await q("insert into exact_sheets.src_file (account_code,workbook_name,drive_file_id) values ('GAZ','غاز - منقحة - 8 ديسمبر','sheet:1oII6') returning id")).rows[0].id;
    for (const s of sheets){
      const t=(await q("insert into exact_sheets.src_tab (file_id,tab_name,header_row,ncols) values ($1,$2,$3,6) returning id",[fileId,s.tab,s.header_row])).rows[0].id;
      tabs[s.tab]=t;
    }
    saveState({...state(),fileId,tabs});
  } else Object.assign(tabs,state().tabs);
  console.log('init ok: file', state().fileId||'?', 'tabs', Object.keys(tabs).length, 'acct', acct);
  await db.close();
}

async function newJob(label){
  const st=state();
  const logId=(await q("insert into public.import_logs (source_type, file_name, status) values ('employees','غاز - منقحة - 8 ديسمبر.xlsx','running') returning id")).rows[0].id;
  const job=(await q("insert into public.import_jobs (file_name,storage_path,file_sha256,account_id,total_sheets) values ($1,'p',$2,$3,$4) returning id",[label,'c'.repeat(64),st.acct||(await q("select id from public.company_accounts where account_code='GAZ'")).rows[0].id,sheets.length])).rows[0].id;
  for (let i=0;i<sheets.length;i++)
    await q("insert into public.import_sheet_runs (job_id,import_log_id,sheet_name,sheet_index,total_rows) values ($1,$2,$3,$4,$5)",[job,logId,sheets[i].tab,i,sheets[i].rows.length]);
  return {job,logId};
}

async function runTabs(jobIdx, idxs){
  const st=state();
  const acct=(await q("select id from public.company_accounts where account_code='GAZ'")).rows[0].id;
  const jobs=st.jobs||[];
  const job=jobs[jobIdx];
  const personByNid=new Map();
  for (const r of (await q("select value, person_id from public.person_identifiers where kind='national_id' and is_current")).rows) personByNid.set(r.value,r.person_id);
  let planned={person:0,identifier:0,account:0,review:0,payroll:0};
  for (const idx of idxs){
    const s=sheets[idx]; const tabId=(st.jobTabs&&st.jobTabs[jobIdx]&&st.jobTabs[jobIdx][s.tab])||st.tabs[s.tab];
    const run=(await q("select * from public.import_sheet_runs where job_id=$1 and sheet_index=$2",[job,idx])).rows[0];
    // this harness is a single worker: it clears the lease an interrupted attempt left behind,
    // exactly what the reaper does once the lease is dead. A real second worker would wait it out.
    await q("update public.import_sheet_runs set lease_token=null, lease_expires_at=null where id=$1",[run.id]);
    let next=Number(run.next_row); const total=s.rows.length;
    while(next<total){
      const end=Math.min(next+BATCH,total);
      // resolve every national id in this window against the database before planning:
      // the map must never lag behind what earlier windows committed.
      const winNids=s.rows.slice(next,end).map(c=>(c[s.nid_idx]||'').replace(/\D/g,'')).filter(x=>x.length===14);
      if(winNids.length){
        const found=await q("select value, person_id from public.person_identifiers where kind='national_id' and is_current and value = ANY($1::text[])",[winNids]);
        for(const r of found.rows) personByNid.set(r.value,r.person_id);
      }
      const ops=[]; const inBatch=new Map();
      for(let r=next;r<end;r++){
        const cells=s.rows[r]; const nid=(cells[s.nid_idx]||'').replace(/\D/g,'');
        const nm=s.name_idx==null?'':(cells[s.name_idx]||'');
        const codeRaw=(cells[Math.max(0,(s.name_idx??1)-1)]||'').trim();
        const code=/^[0-9]+$/.test(codeRaw)?codeRaw:('row'+(s.header_row+r+1));
        ops.push({op:'source_row.store',ref:'s'+r,tab_id:tabId,row_number:s.header_row+r+1,source_row_index:r,cells});
        if(nid.length===14){
          const known=personByNid.get(nid);
          let ref=null;
          if(known){ ops.push({op:'identifier.ensure',person_id:known,kind:'national_id',value:nid,reason:'import'}); planned.identifier++; }
          else if(inBatch.has(nid)){ ref=inBatch.get(nid); ops.push({op:'identifier.ensure',person_ref:ref,kind:'national_id',value:nid,reason:'import'}); planned.identifier++; }
          else { ref='p'+r; ops.push({op:'person.create',ref}); ops.push({op:'identifier.ensure',person_ref:ref,kind:'national_id',value:nid,reason:'import'}); planned.person++; planned.identifier++; inBatch.set(nid,ref); }
          const accRef='a'+r;
          if(known){ ops.push({op:'account.ensure',ref:accRef,person_id:known,account_id:acct}); }
          else { ops.push({op:'account.ensure',ref:accRef,person_ref:ref,account_id:acct}); }
          planned.account++;
          const who = known ? {person_id:known} : {person_ref:ref};
          ops.push({op:'legacy_mapping.ensure',ref:'l'+r,employee_account_ref:accRef,...who});
          ops.push({op:'profile.upsert',employee_account_ref:accRef,legacy_employee_ref:'l'+r,employee_name:nm,employee_code:code});
          ops.push({op:'payroll.upsert',period_year:2026+Math.floor(idx/12),period_month:(idx%12)+1,account_id:acct,...who,
                    employee_account_ref:accRef,employee_code:code,national_id:nid,employee_name:nm,source_row:s.header_row+r+1,source_type:'payroll',source_row_ref:'s'+r});
          planned.payroll++;
        } else {
          ops.push({op:'review.enqueue',source_row_ref:'s'+r,reason:(nid?'nid_invalid_format':'no_nid_has_data'),detail:nid||'empty'});
          planned.review++;
        }
      }
      const t=crypto.randomUUID();
      const got=await q("select * from public.claim_import_sheet($1,$2,240)",[run.id,t]);
      if(got.rows.length===0) throw new Error('claim empty '+s.tab+' at '+next);
      await q("select * from public.commit_import_batch($1,$2,$3,$4,$5,$6)",[run.id,t,crypto.randomUUID(),next,end,JSON.stringify({operations:ops})]);
      for(const r of (await q("select value, person_id from public.person_identifiers where kind='national_id' and is_current and value = ANY($1)",[s.rows.slice(next,end).map(c=>(c[2]||'').replace(/\D/g,'')).filter(x=>x.length===14)])).rows) personByNid.set(r.value,r.person_id);
      next=end;
    }
    console.log('tab',idx,s.tab,'done',total);
  }
  st.planned=st.planned||{};
  for(const k of Object.keys(planned)) st.planned[k]=(st.planned[k]||0)+planned[k];
  saveState(st);
  console.log('planned so far', JSON.stringify(st.planned));
  await db.close();
}

async function mkJob(label){
  const st=state(); const {job,logId}=await newJob(label);
  st.jobs=st.jobs||[]; st.jobs.push(job);
  // every upload reads the workbook again: a fresh src_tab per sheet, never the old one
  const idx=st.jobs.length-1;
  const runs=(await q("select id, sheet_name, sheet_index from public.import_sheet_runs where job_id=$1 order by sheet_index",[job])).rows;
  const tabs={};
  for (const r of runs){
    const sheet=sheets[r.sheet_index];
    const id=(await q("insert into exact_sheets.src_tab (file_id,tab_name,source_tab_key,header_row,ncols,sheet_run_id) values ($1,$2,exact_sheets.tab_key_for($2),$3,6,$4) returning id",[st.fileId,sheet.tab,sheet.header_row,r.id])).rows[0].id;
    tabs[sheet.tab]=id;
  }
  st.jobTabs=st.jobTabs||{}; st.jobTabs[idx]=tabs;
  saveState(st);
  console.log('job', idx, job, 'tabs', Object.keys(tabs).length);
  await db.close();
}

const cmd=process.argv[2];
try{
  if(cmd==='init') await init();
  else if(cmd==='job') await mkJob(process.argv[3]);
  else if(cmd==='run') await runTabs(Number(process.argv[3]), process.argv.slice(4).map(Number));
  else if(cmd==='verify') await (await import('./acc-verify.mjs')).default(db,sheets,state());
}catch(e){ console.log('ERROR:', e.message); try{await db.close();}catch(_){} }
