import { createHash } from 'crypto';
export default async function verify(db, sheets, state){
  const q=(s,p)=>db.query(s,p);
  let bad=0;
  console.log('tab | expected | stored | distinct | hash_mismatch | review_rows');
  let tot=0, stored=0, mism=0;
  for (const s of sheets){
    const tabId=state.tabs[s.tab];
    const r=(await q("select id, source_row_index, cells from exact_sheets.src_row where tab_id=$1 order by source_row_index",[tabId])).rows;
    let m=0;
    for (const row of r){
      const a=row.cells||[], b=s.rows[row.source_row_index]||[];
      if (a.length!==b.length || a.some((v,i)=>String(v??'')!==String(b[i]??''))) m++;
    }
    const rev=(await q("select count(*) c from exact_sheets.review_queue q join exact_sheets.src_row x on x.id=q.row_id where x.tab_id=$1",[tabId])).rows[0].c;
    tot+=s.rows.length; stored+=r.length; mism+=m;
    console.log(`${s.tab} | ${s.rows.length} | ${r.length} | ${new Set(r.map(x=>x.source_row_index)).size} | ${m} | ${rev}`);
  }
  console.log(`TOTAL expected=${tot} stored=${stored} hash_mismatch=${mism}`);
  const c=(await q(`select
    (select count(*) from public.persons) persons,
    (select count(*) from public.person_identifiers where kind='national_id' and is_current) nids,
    (select count(*) from public.employee_accounts) accounts,
    (select count(*) from public.monthly_payroll_records) payroll,
    (select count(*) from exact_sheets.review_queue) review,
    (select count(*) from exact_sheets.review_queue where reason='no_nid_has_data') r_empty,
    (select count(*) from exact_sheets.review_queue where reason='nid_invalid_format') r_bad,
    (select count(*) from (select row_id from exact_sheets.review_queue group by row_id having count(*)>1) d) r_dup,
    (select count(*) from public.import_batch_runs) batches`)).rows[0];
  console.log('counts:', JSON.stringify(c));
  console.log('planned:', JSON.stringify(state.planned||{}));
  await db.close();
}
