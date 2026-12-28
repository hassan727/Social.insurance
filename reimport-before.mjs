import { PGlite } from '@electric-sql/pglite';
import { writeFileSync } from 'fs';
const db=new PGlite('/tmp/pgacc');
const c=(await db.query(`select (select count(*) from public.persons) persons,(select count(*) from public.person_identifiers where kind='national_id' and is_current) nids,(select count(*) from public.employee_accounts) accounts,(select count(*) from public.monthly_payroll_records) payroll,(select count(*) from exact_sheets.src_row) src,(select count(*) from exact_sheets.review_queue) review,(select count(*) from public.employee_account_profiles) profiles,(select count(*) from public.legacy_employee_mapping) mappings`)).rows[0];
writeFileSync('/tmp/before.json',JSON.stringify(c));
console.log('before',JSON.stringify(c));
await db.close();
