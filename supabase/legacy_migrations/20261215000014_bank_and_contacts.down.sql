-- Reversal of 20261215000014_bank_and_contacts.sql.
-- Drops only the two tables that file created. No other table is touched.
begin;

drop trigger if exists employee_contacts_touch_trg on public.employee_contacts;
drop trigger if exists bank_accounts_touch_trg on public.bank_accounts;
drop function if exists public.sheet_mirror_touch();

drop table if exists public.employee_contacts;
drop table if exists public.bank_accounts;

commit;
