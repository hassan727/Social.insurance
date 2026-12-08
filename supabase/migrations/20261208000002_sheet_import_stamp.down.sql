drop trigger if exists zz_sheet_data_import_stamp on public.sheet_data;
drop function if exists public.stamp_sheet_import();
-- the backfilled dates are left in place on purpose: they are facts read from sheet_data.
alter table public.matching_conflicts drop constraint if exists matching_conflicts_type_check;
