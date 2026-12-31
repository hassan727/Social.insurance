-- Back to one resignation row per person, whatever the account.
--
-- Rows that the per-account key allowed (the same person resigned in both accounts)
-- have to be removed first, or the old unique constraint cannot be recreated. The
-- row kept is the one with the newest resignation date, then the highest id.
delete from public.resignation_records r
 using (
   select id, row_number() over (
     partition by row_key
     order by (resignation_date is not null) desc, resignation_date desc nulls last, created_at desc, id desc
   ) as rn
     from public.resignation_records
 ) d
 where d.id = r.id and d.rn > 1;

drop index if exists public.uq_resignation_one_per_event_per_account;
drop index if exists public.uq_resignation_one_per_event_unattributed;
drop index if exists public.idx_resignation_account_nid;

alter table public.resignation_records
  drop constraint if exists uq_resignation_one_per_event;
drop index if exists public.uq_resignation_one_per_event;
alter table public.resignation_records
  add constraint uq_resignation_one_per_event unique (row_key);

alter table public.resignation_records
  drop column if exists account_id;
