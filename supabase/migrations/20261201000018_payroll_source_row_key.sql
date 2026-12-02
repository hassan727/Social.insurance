-- Two lines for one person in one month: the sheet row number becomes part of the row key.
-- Existing rows have source_row = null, so their row_key does not change.
-- NOT applied to production without Hassan's explicit go-ahead.
do $m$
declare
  t text; v_expr text; v_idx text;
begin
  foreach t in array array['monthly_payroll_records','monthly_insurance_records'] loop
    select generation_expression into v_expr from information_schema.columns
     where table_schema = 'public' and table_name = t and column_name = 'row_key';
    if v_expr is null then raise exception 'row_key expression not found on %', t; end if;
    select indexname into v_idx from pg_indexes
     where schemaname = 'public' and tablename = t and indexdef ilike '%unique%' and indexdef ilike '%(row_key)%';
    execute format('alter table public.%I add column if not exists source_row integer', t);
    if v_idx is not null then execute format('drop index public.%I', v_idx); end if;
    execute format('alter table public.%I drop column row_key', t);
    execute format('alter table public.%I add column row_key text generated always as ((%s) || coalesce(''|r'' || source_row::text, '''')) stored', t, v_expr);
    execute format('create unique index %I on public.%I (row_key)', coalesce(v_idx, 'uq_' || t || '_row_key'), t);
  end loop;
end $m$;
