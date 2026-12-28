import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'fs';
const db=new PGlite('/tmp/pgcmp');
const q=async(s,p)=>p?db.query(s,p):db.query(s);
const sheets=JSON.parse(readFileSync('/tmp/sheet_rows.json','utf8'));
const res=JSON.parse(readFileSync('/tmp/cmp_results.json','utf8'));
console.log('tab | data_rows | committed | distinct | missing | dupes | status | next_row | last | batches');
let S=0,C=0;
for (const s of sheets){
  const r=res.find(x=>x.index===s.data_rows?s.index:null)||res.find(x=>x.tab===s.tab);
  S+=s.data_rows; C+=r.committed;
  console.log(`${s.tab} | ${s.data_rows} | ${r.committed} | ${r.distinct} | ${r.missing} | ${r.dupes} | ${r.status} | ${r.next_row} | ${r.last} | ${r.batches}`);
}
console.log(`TOTAL source=${S} committed=${C} missing=${S-C}`);
const t=(await q(`select
  (select count(*) from exact_sheets.src_row) src_rows,
  (select count(distinct (tab_id, source_row_index)) from exact_sheets.src_row) src_unique,
  (select count(*) from exact_sheets.src_row where batch_id is null or sheet_run_id is null) src_unbatched,
  (select count(*) from public.persons) persons,
  (select count(*) from public.person_identifiers where kind='national_id' and is_current) nid_rows,
  (select count(distinct value) from public.person_identifiers where kind='national_id' and is_current) nid_unique,
  (select count(*) from (select value from public.person_identifiers where kind='national_id' and is_current group by value having count(*)>1) d) nid_dup,
  (select count(*) from (select person_id from public.person_identifiers where kind='national_id' and is_current group by person_id having count(*)>1) d) person_multi_nid,
  (select count(*) from public.import_batch_runs) batches,
  (select count(*) from public.import_sheet_runs) sheet_runs,
  (select count(*) from public.import_sheet_runs where status='completed') completed_sheets,
  (select string_agg(distinct status,',') from public.import_sheet_runs) sheet_statuses,
  (select status from public.import_logs limit 1) log_status
`)).rows[0];
console.log('\nDB invariants:');
for (const [k,v] of Object.entries(t)) console.log(' ', k, '=', v);
// batches must tile each sheet with no gap and no overlap
const tile=(await q(`
  select s.sheet_name,
         count(b.*) n,
         sum(b.end_row - b.start_row) covered,
         min(b.start_row) mn,
         max(b.end_row) mx,
         count(*) filter (where b.status not in ('committed','replayed')) bad
  from public.import_sheet_runs s
  left join public.import_batch_runs b on b.sheet_run_id = s.id
  group by s.sheet_name, s.total_rows, s.next_row
  having sum(b.end_row - b.start_row) is distinct from s.total_rows
      or min(b.start_row) is distinct from 0
      or max(b.end_row) is distinct from s.total_rows
`)).rows;
console.log('\nbatches that do not tile their sheet:', tile.length, tile);
// rows with no usable national id: declared rejects, not losses
let empty=0, bad=0;
for (const s of sheets) for (const n of s.nids){ if(!n) empty++; else if(n.length!==14) bad++; }
console.log(`\ndeclared rejects: empty national id = ${empty}, malformed = ${bad}, total = ${empty+bad}`);
const rejectedStored=(await q(`select count(*) c from exact_sheets.src_row where cells[1] = ''`)).rows[0].c;
console.log('those rows still kept as source rows:', rejectedStored);
await db.close();
