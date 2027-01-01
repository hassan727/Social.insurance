-- Atomic persistence for the existing identity-resolution preview.
-- This function updates only import_rows and the corresponding batch counters.
create or replace function public.apply_import_identity_resolution(
  p_batch_id uuid,
  p_updates jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $function$
declare
  v_batch_status text;
  v_expected integer;
  v_payload_count integer;
  v_distinct_count integer;
  v_updated integer;
  v_ready integer;
  v_review integer;
begin
  if p_updates is null or jsonb_typeof(p_updates) <> 'array' then
    raise exception 'INVALID_IDENTITY_UPDATES';
  end if;

  select b.status
    into v_batch_status
    from public.import_batches b
   where b.id = p_batch_id
   for update;

  if not found then
    raise exception 'IMPORT_BATCH_NOT_FOUND';
  end if;

  if v_batch_status not in ('preview', 'awaiting_review') then
    raise exception 'IMPORT_BATCH_NOT_REVIEWABLE';
  end if;

  select count(*) into v_expected
    from public.import_rows r
   where r.batch_id = p_batch_id;

  v_payload_count := jsonb_array_length(p_updates);

  select count(distinct (item->>'id')::uuid)
    into v_distinct_count
    from jsonb_array_elements(p_updates) as payload(item);

  if v_payload_count <> v_expected or v_distinct_count <> v_payload_count then
    raise exception 'IDENTITY_UPDATE_SET_MISMATCH';
  end if;

  if exists (
    select 1
      from jsonb_array_elements(p_updates) as payload(item)
     where item->>'id' is null
        or item->>'row_status' not in ('pending','ready','review','blank','totals','rejected','approved','imported')
        or item->>'identity_status' not in ('pending','matched','new_person','review')
        or coalesce(jsonb_typeof(item->'mapped_values'), '') <> 'object'
        or coalesce(jsonb_typeof(item->'reasons'), '') <> 'array'
        or coalesce(jsonb_typeof(item->'candidate_employee_ids'), '') <> 'array'
  ) then
    raise exception 'INVALID_IDENTITY_UPDATE_ROW';
  end if;

  if exists (
    select 1
      from jsonb_array_elements(p_updates) as payload(item)
      left join public.import_rows r
        on r.id = (item->>'id')::uuid
       and r.batch_id = p_batch_id
     where r.id is null
  ) then
    raise exception 'IDENTITY_UPDATE_ROW_OUTSIDE_BATCH';
  end if;

  with payload as (
    select
      (item->>'id')::uuid as id,
      item->>'row_status' as row_status,
      item->>'identity_status' as identity_status,
      item->>'identity_reason' as identity_reason,
      item->>'resolution_method' as resolution_method,
      nullif(item->>'resolved_employee_id', '')::uuid as resolved_employee_id,
      item->'mapped_values' as mapped_values,
      array(
        select jsonb_array_elements_text(item->'candidate_employee_ids')::uuid
      ) as candidate_employee_ids,
      array(
        select jsonb_array_elements_text(item->'reasons')
      ) as reasons
    from jsonb_array_elements(p_updates) as payload(item)
  )
  update public.import_rows r
     set row_status = p.row_status,
         identity_status = p.identity_status,
         identity_reason = p.identity_reason,
         resolution_method = p.resolution_method,
         resolved_employee_id = p.resolved_employee_id,
         mapped_values = p.mapped_values,
         candidate_employee_ids = p.candidate_employee_ids,
         reasons = p.reasons
    from payload p
   where r.id = p.id
     and r.batch_id = p_batch_id;

  get diagnostics v_updated = row_count;

  if v_updated <> v_expected then
    raise exception 'IDENTITY_UPDATE_COUNT_MISMATCH';
  end if;

  select
    count(*) filter (where r.row_status = 'ready'),
    count(*) filter (where r.row_status = 'review')
    into v_ready, v_review
    from public.import_rows r
   where r.batch_id = p_batch_id;

  update public.import_batches
     set status = 'awaiting_review',
         ready_rows = v_ready,
         review_rows = v_review
   where id = p_batch_id;

  return jsonb_build_object(
    'batchId', p_batch_id,
    'updated', v_updated,
    'matched', v_ready,
    'review', v_review
  );
end;
$function$;

revoke all on function public.apply_import_identity_resolution(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.apply_import_identity_resolution(uuid, jsonb) to service_role;
