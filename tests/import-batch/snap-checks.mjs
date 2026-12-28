import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'fs';
const db=new PGlite('/tmp/pgacc');
const q=(s,p)=>db.query(s,p);
let pass=0,fail=0; const check=(n,c,x='')=>{console.log(`${c?'PASS':'FAIL'}  ${n}${x?'  ('+x+')':''}`); c?pass++:fail++;};
const st=JSON.parse(readFileSync('/tmp/pgacc_state.json','utf8'));
const jobs=st.jobs||[];
const job0=jobs[0], job1=jobs[1];
// 1. a run that died before its last batch promoted nothing
const latestFrom=(await q(`select t.tab_name, r.job_id from exact_sheets.src_tab t join public.import_sheet_runs r on r.id=t.sheet_run_id where t.is_latest`)).rows;
check('1: every latest snapshot still belongs to the first run', latestFrom.length>0 && latestFrom.every(r=>r.job_id===job0), `latest=${latestFrom.length} from job0=${latestFrom.filter(r=>r.job_id===job0).length}`);
// 2. the unique index refuses a second latest for the same key
let msg='';
try{ await q("insert into exact_sheets.src_tab (file_id,tab_name,header_row,ncols,is_latest) select file_id,tab_name,header_row,ncols,true from exact_sheets.src_tab where is_latest limit 1"); }catch(e){ msg=e.message; }
check('2: a second latest for the same key is refused', /idx_src_tab_one_latest|duplicate key/.test(msg), msg.slice(0,60));
// 3. nothing was deleted: the old tabs and their rows are still there
const old=(await q(`select count(*) tabs, (select count(*) from exact_sheets.src_row) src from exact_sheets.src_tab`)).rows[0];
check('3: old tabs and rows are untouched', Number(old.src)>=43340 && Number(old.tabs)>=26, `tabs=${old.tabs} src=${old.src}`);
// 4. the failed run wrote no batch of its own
const j1b=(await q("select count(*) c from public.import_batch_runs b join public.import_sheet_runs r on r.id=b.sheet_run_id where r.job_id=$1",[job1])).rows[0].c;
check('4: the failed re-upload committed no batch', Number(j1b)===0, `batches=${j1b}`);
console.log(`\n${pass} passed, ${fail} failed`);
await db.close();
