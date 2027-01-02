-- Make import idempotency specific to source sheet and reporting period.
-- source_definition_id identifies the company + sheet; period_start/end identify the month/range.
alter table public.import_batches
  drop constraint if exists import_batches_source_definition_id_file_sha256_key;

create unique index if not exists import_batches_source_file_period_uidx
  on public.import_batches (
    source_definition_id,
    file_sha256,
    (coalesce(period_start, date '0001-01-01')),
    (coalesce(period_end, date '0001-01-01'))
  )
  where file_sha256 is not null;

-- Store an import preview and all source rows atomically. This function never creates employees.
create or replace function public.save_import_batch_preview(
  p_source_definition_id text,
  p_company_code text,
  p_sheet_name text,
  p_file_name text,
  p_file_sha256 text,
  p_period_start date,
  p_period_end date,
  p_rows jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_source public.source_definitions%rowtype;
  v_batch_id uuid;
  v_row_count integer;
  v_ready_count integer;
  v_review_count integer;
begin
  if coalesce(btrim(p_source_definition_id), '') = '' then raise exception 'INVALID_SOURCE_DEFINITION'; end if;
  if coalesce(btrim(p_file_name), '') = '' or length(p_file_name) > 255 then raise exception 'INVALID_FILE_NAME'; end if;
  if p_file_sha256 is null or p_file_sha256 !~ '^[a-fA-F0-9]{64}$' then raise exception 'INVALID_FILE_HASH'; end if;
  if (p_period_start is null) <> (p_period_end is null) then raise exception 'INVALID_PERIOD_RANGE'; end if;
  if p_period_start is not null and p_period_end < p_period_start then raise exception 'INVALID_PERIOD_RANGE'; end if;
  if jsonb_typeof(p_rows) is distinct from 'array' then raise exception 'INVALID_IMPORT_ROWS'; end if;

  v_row_count := jsonb_array_length(p_rows);
  if v_row_count < 1 then raise exception 'NO_IMPORT_ROWS'; end if;
  if v_row_count > 8000 then raise exception 'TOO_MANY_IMPORT_ROWS'; end if;

  select * into v_source
    from public.source_definitions s
   where s.id = p_source_definition_id
   for share;
  if not found or not v_source.is_enabled or v_source.authority in ('excluded','incomplete') then
    raise exception 'SOURCE_NOT_IMPORTABLE';
  end if;
  if p_company_code is null or v_source.company_code <> p_company_code then raise exception 'SOURCE_ACCOUNT_MISMATCH'; end if;
  if p_sheet_name is null or v_source.tab_name <> p_sheet_name then raise exception 'SOURCE_TAB_MISMATCH'; end if;

  if exists (
    select 1 from jsonb_array_elements(p_rows) as item(value)
    where jsonb_typeof(item.value) is distinct from 'object'
      or jsonb_typeof(item.value -> 'sourceRowNumber') is distinct from 'number'
      or case when (item.value ->> 'sourceRowNumber') ~ '^[1-9][0-9]*$'
        then (item.value ->> 'sourceRowNumber')::numeric > 2147483647 else true end
      or jsonb_typeof(item.value -> 'rawValues') is distinct from 'array'
      or case when jsonb_typeof(item.value -> 'rawValues') = 'array' then jsonb_array_length(item.value -> 'rawValues') > 200 else false end
      or jsonb_typeof(item.value -> 'values') is distinct from 'object'
      or jsonb_typeof(item.value -> 'status') is distinct from 'string'
      or item.value ->> 'status' not in ('ready','review','blank','totals')
      or jsonb_typeof(item.value -> 'reasons') is distinct from 'array'
      or case when jsonb_typeof(item.value -> 'reasons') = 'array' then jsonb_array_length(item.value -> 'reasons') > 20 else false end
      or exists (
        select 1 from jsonb_array_elements(case when jsonb_typeof(item.value -> 'reasons') = 'array' then item.value -> 'reasons' else '[]'::jsonb end) as reason(value)
        where jsonb_typeof(reason.value) is distinct from 'string'
          or length(reason.value #>> '{}') > 120
      )
  ) then
    raise exception 'INVALID_IMPORT_ROW';
  end if;

  if exists (
    select 1
      from jsonb_array_elements(p_rows) as item(value)
     group by (item.value ->> 'sourceRowNumber')::numeric
    having count(*) > 1
  ) then
    raise exception 'DUPLICATE_SOURCE_ROW_NUMBER';
  end if;

  select count(*) filter (where item.value ->> 'status' = 'ready'),
         count(*) filter (where item.value ->> 'status' = 'review')
    into v_ready_count, v_review_count
    from jsonb_array_elements(p_rows) as item(value);

  -- Serialize identical source/file/period imports, then enforce the same key
  -- with a unique index as a second line of defense.
  perform pg_advisory_xact_lock(hashtextextended(
    concat_ws(chr(31),
      p_source_definition_id,
      lower(p_file_sha256),
      coalesce(p_period_start::text, ''),
      coalesce(p_period_end::text, '')
    ),
    0
  ));

  select b.id into v_batch_id
    from public.import_batches b
   where b.source_definition_id = p_source_definition_id
     and b.file_sha256 = lower(p_file_sha256)
     and b.period_start is not distinct from p_period_start
     and b.period_end is not distinct from p_period_end;

  if v_batch_id is not null then
    return jsonb_build_object(
      'batchId', v_batch_id,
      'insertedRows', 0,
      'duplicate', true,
      'periodStart', p_period_start,
      'periodEnd', p_period_end
    );
  end if;

  insert into public.import_batches (
    source_definition_id, file_name, file_sha256, period_start, period_end,
    status, total_rows, ready_rows, review_rows, rejected_rows
  ) values (
    p_source_definition_id, p_file_name, lower(p_file_sha256), p_period_start, p_period_end,
    'preview', v_row_count, v_ready_count, v_review_count, 0
  )
  on conflict do nothing
  returning id into v_batch_id;

  if v_batch_id is null then
    select b.id into v_batch_id
      from public.import_batches b
     where b.source_definition_id = p_source_definition_id
       and b.file_sha256 = lower(p_file_sha256)
       and b.period_start is not distinct from p_period_start
       and b.period_end is not distinct from p_period_end;
    if v_batch_id is null then
      raise exception 'IMPORT_BATCH_DUPLICATE_CONFLICT';
    end if;
    return jsonb_build_object(
      'batchId', v_batch_id,
      'insertedRows', 0,
      'duplicate', true,
      'periodStart', p_period_start,
      'periodEnd', p_period_end
    );
  end if;

  insert into public.import_rows (
    batch_id, source_row_number, raw_values, mapped_values, row_status, reasons
  )
  select
    v_batch_id,
    (item.value ->> 'sourceRowNumber')::integer,
    item.value -> 'rawValues',
    item.value -> 'values',
    item.value ->> 'status',
    array(select jsonb_array_elements_text(item.value -> 'reasons'))
  from jsonb_array_elements(p_rows) as item(value)
  order by (item.value ->> 'sourceRowNumber')::integer;

  return jsonb_build_object(
    'batchId', v_batch_id,
    'insertedRows', v_row_count,
    'duplicate', false,
    'periodStart', p_period_start,
    'periodEnd', p_period_end
  );
end;
$$;

revoke all on function public.save_import_batch_preview(text,text,text,text,text,date,date,jsonb) from public, anon, authenticated;
grant execute on function public.save_import_batch_preview(text,text,text,text,text,date,date,jsonb) to service_role;
