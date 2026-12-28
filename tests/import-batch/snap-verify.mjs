import { PGlite } from '@electric-sql/pglite';
const db=new PGlite('/tmp/pgacc');
const q=(s,p)=>db.query(s,p);
const latest=(await q("select tab_name, count(*) filter (where is_latest) latest, count(*) tabs from exact_sheets.src_tab group by tab_name order by tab_name")).rows;
const bad=latest.filter(r=>Number(r.latest)!==1);
console.log('tabs with exactly one latest:', latest.length-bad.length, 'of', latest.length, bad.length?JSON.stringify(bad):'');
const c=(await q(`select (select count(*) from exact_sheets.src_row) src,(select count(*) from public.persons) persons,(select count(*) from public.employee_accounts) accounts,(select count(*) from public.monthly_payroll_records) payroll,(select count(*) from exact_sheets.review_queue) review,(select count(*) from exact_sheets.src_tab where is_latest) latest_tabs,(select count(*) from exact_sheets.src_tab) tabs`)).rows[0];
console.log('after run 1:', JSON.stringify(c));
await db.close();
