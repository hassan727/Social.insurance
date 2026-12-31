-- A resignation row belongs to one account, and the same person may resign in both.
--
-- Hassan, 2026-12-17: the RES. tab of HIS OWN account is the source, and a person
-- can appear in both accounts' sheets (a transfer). Until now resignation_records
-- had no account of its own, its uniqueness key (row_key) was the person plus the
-- dates, so the second account's row for the same person was rejected as a
-- duplicate — three people are in both منقح sheets today.
--
-- This adds the account to the row and to its uniqueness key. The account comes
-- from the import the row was uploaded in (import_logs.account_id), else from the
-- file that import names. Rows that resolve to no account keep account_id NULL and
-- are counted for review; they decide no state (lib/resignationScope.ts).

alter table public.resignation_records
  add column if not exists account_id integer references public.company_accounts(id);

-- Backfill: the import's own account first.
update public.resignation_records r
   set account_id = l.account_id
  from public.import_logs l
 where l.id = r.import_id
   and l.account_id is not null
   and r.account_id is distinct from l.account_id;

-- Then the file the import names, for the imports that never recorded an account.
update public.resignation_records r
   set account_id = case
         when upper(coalesce(l.file_name, '')) like '%MODERN%' or coalesce(l.file_name, '') like '%مودرن%'
           then (select id from public.company_accounts where account_code = 'MG' limit 1)
         when upper(coalesce(l.file_name, '')) like '%EGYPT%' or upper(coalesce(l.file_name, '')) like '%GAS%'
           or coalesce(l.file_name, '') like '%غاز%'
           then (select id from public.company_accounts where account_code = 'EG' limit 1)
       end
  from public.import_logs l
 where l.id = r.import_id
   and r.account_id is null;

-- The uniqueness key now includes the account: one person, one resignation event,
-- per account. A partial index leaves unattributed rows under the old rule.
-- The uniqueness key on this table is a unique INDEX named
-- uq_resignation_one_per_event (not a table constraint), so it is dropped as an
-- index in both directions.
alter table public.resignation_records
  drop constraint if exists uq_resignation_one_per_event;
drop index if exists public.uq_resignation_one_per_event;

create unique index if not exists uq_resignation_one_per_event_per_account
  on public.resignation_records (account_id, row_key)
  where account_id is not null;

create unique index if not exists uq_resignation_one_per_event_unattributed
  on public.resignation_records (row_key)
  where account_id is null;

create index if not exists idx_resignation_account_nid
  on public.resignation_records (account_id, national_id);
