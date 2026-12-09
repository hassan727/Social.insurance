drop index if exists public.uq_matching_conflicts_dedupe_key;
drop index if exists public.idx_matching_conflicts_account_status_type;
alter table public.matching_conflicts drop constraint if exists matching_conflicts_type_check;
