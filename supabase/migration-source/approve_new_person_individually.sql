-- Explicit per-row approval for every new employee identity.
alter table public.import_rows
  add column if not exists identity_approved_by text,
  add column if not exists identity_approved_at timestamptz;

create or replace function public.approve_import_new_person(
  p_batch_id uuid,
  p_import_row_id uuid,
  p_actor_label text default 'admin-session'
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $function$
declare
  v_batch_status text;
  v_row_status text;
  v_identity_status text;
  v_national_id text;
  v_approved_by text;
  v_approved_at timestamptz;
begin
  v_approved_by := nullif(btrim(coalesce(p_actor_label, '')), '');
  if v_approved_by is null or length(v_approved_by) > 120 then
    raise exception 'INVALID_APPROVAL_ACTOR';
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

  select r.row_status, r.identity_status, r.mapped_values->>'national_id',
         r.identity_approved_by, r.identity_approved_at
    into v_row_status, v_identity_status, v_national_id,
         v_approved_by, v_approved_at
    from public.import_rows r
   where r.id = p_import_row_id
     and r.batch_id = p_batch_id
   for update;
  if not found then
    raise exception 'IMPORT_ROW_NOT_FOUND';
  end if;

  if v_identity_status <> 'new_person' then
    raise exception 'IMPORT_ROW_NOT_NEW_PERSON';
  end if;
  if coalesce(v_national_id, '') !~ '^[0-9]{14}$' then
    raise exception 'IMPORT_ROW_NATIONAL_ID_INVALID';
  end if;

  if v_row_status = 'approved' and v_approved_at is not null then
    return jsonb_build_object(
      'batchId', p_batch_id,
      'rowId', p_import_row_id,
      'approved', true,
      'duplicate', true,
      'approvedBy', v_approved_by,
      'approvedAt', v_approved_at
    );
  end if;
  if v_row_status <> 'review' then
    raise exception 'IMPORT_ROW_NOT_AWAITING_APPROVAL';
  end if;

  update public.import_rows
     set row_status = 'approved',
         identity_approved_by = v_approved_by,
         identity_approved_at = now()
   where id = p_import_row_id
  returning identity_approved_at into v_approved_at;

  update public.import_batches b
     set ready_rows = (
           select count(*) from public.import_rows r
            where r.batch_id = p_batch_id and r.row_status in ('ready', 'approved')
         ),
         review_rows = (
           select count(*) from public.import_rows r
            where r.batch_id = p_batch_id and r.row_status = 'review'
         )
   where b.id = p_batch_id;

  return jsonb_build_object(
    'batchId', p_batch_id,
    'rowId', p_import_row_id,
    'approved', true,
    'duplicate', false,
    'approvedBy', v_approved_by,
    'approvedAt', v_approved_at
  );
end;
$function$;

revoke all on function public.approve_import_new_person(uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.approve_import_new_person(uuid,uuid,text) to service_role;

-- Explicit approval and atomic commit for the existing import_batches/import_rows flow.
-- Only employee master, New, and RES sources are committed by this operation.
create or replace function public.commit_import_batch(
  p_batch_id uuid,
  p_actor_label text default 'import-review'
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $function$
declare
  v_batch public.import_batches%rowtype;
  v_source public.source_definitions%rowtype;
  v_row public.import_rows%rowtype;
  v_employee_id uuid;
  v_employee_account_id uuid;
  v_source_record_id uuid;
  v_existing_employee_id uuid;
  v_existing_code text;
  v_national_id text;
  v_employee_name text;
  v_account_code text;
  v_employee_code text;
  v_field record;
  v_field_key text;
  v_field_value jsonb;
  v_scope_account uuid;
  v_current_observation_id uuid;
  v_current_value jsonb;
  v_proposed_observation_id uuid;
  v_processed integer := 0;
  v_created_employees integer := 0;
  v_resignation_records integer := 0;
  v_ready integer := 0;
  v_review integer := 0;
  v_remaining integer := 0;
begin
  select *
    into v_batch
    from public.import_batches
   where id = p_batch_id
   for update;

  if not found then
    raise exception 'IMPORT_BATCH_NOT_FOUND';
  end if;

  if v_batch.status not in ('preview', 'awaiting_review') then
    raise exception 'IMPORT_BATCH_NOT_REVIEWABLE';
  end if;

  select *
    into v_source
    from public.source_definitions
   where id = v_batch.source_definition_id;

  if not found
     or not v_source.is_enabled
     or v_source.authority in ('excluded', 'incomplete')
     or v_source.source_kind not in ('employee_master', 'new_hires', 'resignations') then
    raise exception 'SOURCE_NOT_SUPPORTED_FOR_EMPLOYEE_COMMIT';
  end if;

  v_account_code := case when v_source.company_code = 'BANK' then null else v_source.company_code end;
  if v_account_code is not null and not exists (
    select 1 from public.company_accounts where code = v_account_code and is_active
  ) then
    raise exception 'IMPORT_ACCOUNT_NOT_FOUND';
  end if;

  for v_row in
    select r.*
      from public.import_rows r
     where r.batch_id = p_batch_id
       and (
         (r.row_status = 'ready' and r.identity_status = 'matched' and r.resolved_employee_id is not null)
         or
         (r.row_status = 'approved' and r.identity_status = 'new_person'
          and r.identity_approved_at is not null
          and coalesce(r.mapped_values->>'national_id', '') ~ '^[0-9]{14}$')
       )
     order by r.source_row_number
     for update
  loop
    v_national_id := nullif(btrim(v_row.mapped_values->>'national_id'), '');
    if v_national_id is null or v_national_id !~ '^[0-9]{14}$' then
      raise exception 'IMPORT_ROW_NATIONAL_ID_INVALID:%', v_row.source_row_number;
    end if;

    v_employee_name := nullif(btrim(v_row.mapped_values->>'employee_name'), '');
    if v_employee_name in ('-', '—', '–') then
      v_employee_name := null;
    end if;
    v_employee_code := nullif(btrim(v_row.mapped_values->>'employee_code'), '');

    if v_row.resolved_employee_id is not null then
      select e.id
        into v_employee_id
        from public.employees e
       where e.id = v_row.resolved_employee_id
         and e.national_id = v_national_id
       for update;
      if not found then
        raise exception 'IMPORT_ROW_IDENTITY_CHANGED:%', v_row.source_row_number;
      end if;
    else
      v_employee_id := null;
      insert into public.employees(national_id, display_name, identity_status)
      values (
        v_national_id,
        v_employee_name,
        case when v_source.source_kind = 'resignations' then 'pending' else 'verified' end
      )
      on conflict (national_id) where national_id is not null do nothing
      returning id into v_employee_id;

      if v_employee_id is null then
        select e.id
          into v_employee_id
          from public.employees e
         where e.national_id = v_national_id
         for update;
      else
        v_created_employees := v_created_employees + 1;
      end if;

      if v_source.source_kind <> 'resignations' then
        update public.employees
           set display_name = coalesce(display_name, v_employee_name),
               identity_status = case when identity_status = 'pending' then 'verified' else identity_status end,
               updated_at = now()
         where id = v_employee_id;
      else
        update public.employees
           set display_name = coalesce(display_name, v_employee_name),
               updated_at = now()
         where id = v_employee_id;
      end if;
    end if;

    update public.employees
       set display_name = coalesce(display_name, v_employee_name),
           identity_status = case
             when v_source.source_kind <> 'resignations' and identity_status = 'pending' then 'verified'
             else identity_status
           end,
           updated_at = now()
     where id = v_employee_id;

    v_employee_account_id := null;
    if v_account_code is not null then
      if v_employee_code is not null then
        select ea.id, ea.employee_id, ea.employee_code
          into v_employee_account_id, v_existing_employee_id, v_existing_code
          from public.employee_accounts ea
         where ea.account_code = v_account_code
           and ea.employee_code = v_employee_code
         for update;

        if found and v_existing_employee_id <> v_employee_id then
          raise exception 'IMPORT_EMPLOYEE_CODE_CONFLICT:%', v_row.source_row_number;
        end if;
      end if;

      if v_employee_account_id is null then
        select ea.id, ea.employee_id, ea.employee_code
          into v_employee_account_id, v_existing_employee_id, v_existing_code
          from public.employee_accounts ea
         where ea.employee_id = v_employee_id
           and ea.account_code = v_account_code
         order by ea.created_at
         limit 1
         for update;

        if found and v_existing_code is not null
           and v_employee_code is not null
           and v_existing_code <> v_employee_code then
          raise exception 'IMPORT_EMPLOYEE_ACCOUNT_CODE_CONFLICT:%', v_row.source_row_number;
        end if;
      end if;

      if v_employee_account_id is null then
        insert into public.employee_accounts(
          employee_id, account_code, employee_code, actual_job, region, department,
          actual_site, work_start_date, interruption_date, phone, address, raw_work_status
        )
        values (
          v_employee_id, v_account_code, v_employee_code,
          nullif(v_row.mapped_values->>'actual_job',''),
          nullif(v_row.mapped_values->>'region',''),
          nullif(v_row.mapped_values->>'department',''),
          nullif(v_row.mapped_values->>'actual_site',''),
          nullif(v_row.mapped_values->>'work_start_date','')::date,
          nullif(v_row.mapped_values->>'interruption_date','')::date,
          nullif(v_row.mapped_values->>'phone',''),
          nullif(v_row.mapped_values->>'address',''),
          nullif(v_row.mapped_values->>'work_status_raw','')
        )
        returning id into v_employee_account_id;
      else
        update public.employee_accounts
           set employee_code = coalesce(employee_code, v_employee_code),
               actual_job = coalesce(actual_job, nullif(v_row.mapped_values->>'actual_job','')),
               region = coalesce(region, nullif(v_row.mapped_values->>'region','')),
               department = coalesce(department, nullif(v_row.mapped_values->>'department','')),
               actual_site = coalesce(actual_site, nullif(v_row.mapped_values->>'actual_site','')),
               work_start_date = coalesce(work_start_date, nullif(v_row.mapped_values->>'work_start_date','')::date),
               interruption_date = coalesce(interruption_date, nullif(v_row.mapped_values->>'interruption_date','')::date),
               phone = coalesce(phone, nullif(v_row.mapped_values->>'phone','')),
               address = coalesce(address, nullif(v_row.mapped_values->>'address','')),
               raw_work_status = coalesce(raw_work_status, nullif(v_row.mapped_values->>'work_status_raw','')),
               updated_at = now()
         where id = v_employee_account_id;
      end if;
    end if;

    insert into public.source_records(
      import_batch_id, import_row_id, employee_id, account_code,
      source_definition_id, source_file_name, source_tab_name,
      source_row_number, raw_values
    )
    values (
      p_batch_id, v_row.id, v_employee_id, v_account_code,
      v_source.id, v_batch.file_name, v_source.tab_name,
      v_row.source_row_number, v_row.raw_values
    )
    returning id into v_source_record_id;

    for v_field in
      select key, value
        from jsonb_each(v_row.mapped_values)
       where value <> 'null'::jsonb
         and jsonb_typeof(value) not in ('object', 'array')
    loop
      v_field_key := case v_field.key
        when 'employee_name' then 'display_name'
        when 'work_status_raw' then 'raw_work_status'
        else v_field.key
      end;
      v_field_value := v_field.value;

      if v_field_value = '""'::jsonb
         or v_field_value = '"-"'::jsonb
         or v_field_value = '"—"'::jsonb
         or v_field_value = '"–"'::jsonb
         or v_field.key in (
           'resolved_account_code', 'company_name',
           'resignation_type', 'resignation_date', 'last_work_day',
           'insurance_supply_type', 'insurance_supply_date', 'insurance_status_raw'
         ) then
        continue;
      end if;

      v_scope_account := case
        when v_field.key in (
          'employee_code','actual_job','region','department','actual_site',
          'work_start_date','interruption_date','phone','address','work_status_raw'
        ) then v_employee_account_id
        else null
      end;

      v_current_observation_id := null;
      v_current_value := null;
      select o.id, o.value_json
        into v_current_observation_id, v_current_value
        from public.employee_field_observations o
       where o.employee_id = v_employee_id
         and o.field_key = v_field_key
         and o.employee_account_id is not distinct from v_scope_account
         and o.is_current
       limit 1
       for update;

      if v_current_observation_id is null then
        insert into public.employee_field_observations(
          employee_id, employee_account_id, field_key, value_json,
          source_record_id, review_status, is_current, reviewed_by, reviewed_at
        )
        values (
          v_employee_id, v_scope_account, v_field_key, v_field_value,
          v_source_record_id, 'approved', true, p_actor_label, now()
        );
      elsif v_current_value = v_field_value then
        insert into public.employee_field_observations(
          employee_id, employee_account_id, field_key, value_json,
          source_record_id, review_status, is_current, reviewed_by, reviewed_at
        )
        values (
          v_employee_id, v_scope_account, v_field_key, v_field_value,
          v_source_record_id, 'approved', false, p_actor_label, now()
        );
      else
        insert into public.employee_field_observations(
          employee_id, employee_account_id, field_key, value_json,
          source_record_id, review_status, is_current
        )
        values (
          v_employee_id, v_scope_account, v_field_key, v_field_value,
          v_source_record_id, 'pending', false
        )
        returning id into v_proposed_observation_id;

        insert into public.employee_contradictions(
          employee_id, employee_account_id, field_key,
          current_observation_id, proposed_observation_id, status
        )
        values (
          v_employee_id, v_scope_account, v_field_key,
          v_current_observation_id, v_proposed_observation_id, 'open'
        );
      end if;
    end loop;

    if v_source.source_kind = 'resignations' then
      insert into public.employee_resignations(
        employee_id, employee_account_id, exit_type, resignation_date,
        last_work_day, insurance_supply_type, insurance_supply_date,
        insurance_status_raw, source_record_id
      )
      values (
        v_employee_id, v_employee_account_id,
        nullif(v_row.mapped_values->>'resignation_type',''),
        nullif(v_row.mapped_values->>'resignation_date','')::date,
        nullif(v_row.mapped_values->>'last_work_day','')::date,
        nullif(v_row.mapped_values->>'insurance_supply_type',''),
        nullif(v_row.mapped_values->>'insurance_supply_date','')::date,
        nullif(v_row.mapped_values->>'insurance_status_raw',''),
        v_source_record_id
      );
      v_resignation_records := v_resignation_records + 1;
    end if;

    update public.import_rows
       set row_status = 'imported',
           identity_status = 'matched',
           resolved_employee_id = v_employee_id,
           resolution_method = coalesce(resolution_method, 'manual')
     where id = v_row.id;

    v_processed := v_processed + 1;
  end loop;

  select
    count(*) filter (where row_status = 'ready'),
    count(*) filter (where row_status = 'review'),
    count(*) filter (
      where row_status not in ('imported','blank','totals','rejected')
    )
    into v_ready, v_review, v_remaining
    from public.import_rows
   where batch_id = p_batch_id;

  update public.import_batches
     set status = case when v_remaining = 0 then 'completed' else 'awaiting_review' end,
         ready_rows = v_ready,
         review_rows = v_review,
         completed_at = case when v_remaining = 0 then now() else null end
   where id = p_batch_id;

  return jsonb_build_object(
    'batchId', p_batch_id,
    'processed', v_processed,
    'createdEmployees', v_created_employees,
    'resignationRecords', v_resignation_records,
    'remainingRows', v_remaining,
    'status', case when v_remaining = 0 then 'completed' else 'awaiting_review' end
  );
end;
$function$;

revoke all on function public.commit_import_batch(uuid, text) from public, anon, authenticated;
grant execute on function public.commit_import_batch(uuid, text) to service_role;
)
       )
     order by r.source_row_number
     for update
  loop
    v_national_id := nullif(btrim(v_row.mapped_values->>'national_id'), '');
    if v_national_id is null or v_national_id !~ '^[0-9]{14}$' then
      raise exception 'IMPORT_ROW_NATIONAL_ID_INVALID:%', v_row.source_row_number;
    end if;

    v_employee_name := nullif(btrim(v_row.mapped_values->>'employee_name'), '');
    if v_employee_name in ('-', '—', '–') then
      v_employee_name := null;
    end if;
    v_employee_code := nullif(btrim(v_row.mapped_values->>'employee_code'), '');

    if v_row.resolved_employee_id is not null then
      select e.id
        into v_employee_id
        from public.employees e
       where e.id = v_row.resolved_employee_id
         and e.national_id = v_national_id
       for update;
      if not found then
        raise exception 'IMPORT_ROW_IDENTITY_CHANGED:%', v_row.source_row_number;
      end if;
    else
      v_employee_id := null;
      insert into public.employees(national_id, display_name, identity_status)
      values (
        v_national_id,
        v_employee_name,
        case when v_source.source_kind = 'resignations' then 'pending' else 'verified' end
      )
      on conflict (national_id) where national_id is not null do nothing
      returning id into v_employee_id;

      if v_employee_id is null then
        select e.id
          into v_employee_id
          from public.employees e
         where e.national_id = v_national_id
         for update;
      else
        v_created_employees := v_created_employees + 1;
      end if;

      if v_source.source_kind <> 'resignations' then
        update public.employees
           set display_name = coalesce(display_name, v_employee_name),
               identity_status = case when identity_status = 'pending' then 'verified' else identity_status end,
               updated_at = now()
         where id = v_employee_id;
      else
        update public.employees
           set display_name = coalesce(display_name, v_employee_name),
               updated_at = now()
         where id = v_employee_id;
      end if;
    end if;

    update public.employees
       set display_name = coalesce(display_name, v_employee_name),
           identity_status = case
             when v_source.source_kind <> 'resignations' and identity_status = 'pending' then 'verified'
             else identity_status
           end,
           updated_at = now()
     where id = v_employee_id;

    v_employee_account_id := null;
    if v_account_code is not null then
      if v_employee_code is not null then
        select ea.id, ea.employee_id, ea.employee_code
          into v_employee_account_id, v_existing_employee_id, v_existing_code
          from public.employee_accounts ea
         where ea.account_code = v_account_code
           and ea.employee_code = v_employee_code
         for update;

        if found and v_existing_employee_id <> v_employee_id then
          raise exception 'IMPORT_EMPLOYEE_CODE_CONFLICT:%', v_row.source_row_number;
        end if;
      end if;

      if v_employee_account_id is null then
        select ea.id, ea.employee_id, ea.employee_code
          into v_employee_account_id, v_existing_employee_id, v_existing_code
          from public.employee_accounts ea
         where ea.employee_id = v_employee_id
           and ea.account_code = v_account_code
         order by ea.created_at
         limit 1
         for update;

        if found and v_existing_code is not null
           and v_employee_code is not null
           and v_existing_code <> v_employee_code then
          raise exception 'IMPORT_EMPLOYEE_ACCOUNT_CODE_CONFLICT:%', v_row.source_row_number;
        end if;
      end if;

      if v_employee_account_id is null then
        insert into public.employee_accounts(
          employee_id, account_code, employee_code, actual_job, region, department,
          actual_site, work_start_date, interruption_date, phone, address, raw_work_status
        )
        values (
          v_employee_id, v_account_code, v_employee_code,
          nullif(v_row.mapped_values->>'actual_job',''),
          nullif(v_row.mapped_values->>'region',''),
          nullif(v_row.mapped_values->>'department',''),
          nullif(v_row.mapped_values->>'actual_site',''),
          nullif(v_row.mapped_values->>'work_start_date','')::date,
          nullif(v_row.mapped_values->>'interruption_date','')::date,
          nullif(v_row.mapped_values->>'phone',''),
          nullif(v_row.mapped_values->>'address',''),
          nullif(v_row.mapped_values->>'work_status_raw','')
        )
        returning id into v_employee_account_id;
      else
        update public.employee_accounts
           set employee_code = coalesce(employee_code, v_employee_code),
               actual_job = coalesce(actual_job, nullif(v_row.mapped_values->>'actual_job','')),
               region = coalesce(region, nullif(v_row.mapped_values->>'region','')),
               department = coalesce(department, nullif(v_row.mapped_values->>'department','')),
               actual_site = coalesce(actual_site, nullif(v_row.mapped_values->>'actual_site','')),
               work_start_date = coalesce(work_start_date, nullif(v_row.mapped_values->>'work_start_date','')::date),
               interruption_date = coalesce(interruption_date, nullif(v_row.mapped_values->>'interruption_date','')::date),
               phone = coalesce(phone, nullif(v_row.mapped_values->>'phone','')),
               address = coalesce(address, nullif(v_row.mapped_values->>'address','')),
               raw_work_status = coalesce(raw_work_status, nullif(v_row.mapped_values->>'work_status_raw','')),
               updated_at = now()
         where id = v_employee_account_id;
      end if;
    end if;

    insert into public.source_records(
      import_batch_id, import_row_id, employee_id, account_code,
      source_definition_id, source_file_name, source_tab_name,
      source_row_number, raw_values
    )
    values (
      p_batch_id, v_row.id, v_employee_id, v_account_code,
      v_source.id, v_batch.file_name, v_source.tab_name,
      v_row.source_row_number, v_row.raw_values
    )
    returning id into v_source_record_id;

    for v_field in
      select key, value
        from jsonb_each(v_row.mapped_values)
       where value <> 'null'::jsonb
         and jsonb_typeof(value) not in ('object', 'array')
    loop
      v_field_key := case v_field.key
        when 'employee_name' then 'display_name'
        when 'work_status_raw' then 'raw_work_status'
        else v_field.key
      end;
      v_field_value := v_field.value;

      if v_field_value = '""'::jsonb
         or v_field_value = '"-"'::jsonb
         or v_field_value = '"—"'::jsonb
         or v_field_value = '"–"'::jsonb
         or v_field.key in (
           'resolved_account_code', 'company_name',
           'resignation_type', 'resignation_date', 'last_work_day',
           'insurance_supply_type', 'insurance_supply_date', 'insurance_status_raw'
         ) then
        continue;
      end if;

      v_scope_account := case
        when v_field.key in (
          'employee_code','actual_job','region','department','actual_site',
          'work_start_date','interruption_date','phone','address','work_status_raw'
        ) then v_employee_account_id
        else null
      end;

      v_current_observation_id := null;
      v_current_value := null;
      select o.id, o.value_json
        into v_current_observation_id, v_current_value
        from public.employee_field_observations o
       where o.employee_id = v_employee_id
         and o.field_key = v_field_key
         and o.employee_account_id is not distinct from v_scope_account
         and o.is_current
       limit 1
       for update;

      if v_current_observation_id is null then
        insert into public.employee_field_observations(
          employee_id, employee_account_id, field_key, value_json,
          source_record_id, review_status, is_current, reviewed_by, reviewed_at
        )
        values (
          v_employee_id, v_scope_account, v_field_key, v_field_value,
          v_source_record_id, 'approved', true, p_actor_label, now()
        );
      elsif v_current_value = v_field_value then
        insert into public.employee_field_observations(
          employee_id, employee_account_id, field_key, value_json,
          source_record_id, review_status, is_current, reviewed_by, reviewed_at
        )
        values (
          v_employee_id, v_scope_account, v_field_key, v_field_value,
          v_source_record_id, 'approved', false, p_actor_label, now()
        );
      else
        insert into public.employee_field_observations(
          employee_id, employee_account_id, field_key, value_json,
          source_record_id, review_status, is_current
        )
        values (
          v_employee_id, v_scope_account, v_field_key, v_field_value,
          v_source_record_id, 'pending', false
        )
        returning id into v_proposed_observation_id;

        insert into public.employee_contradictions(
          employee_id, employee_account_id, field_key,
          current_observation_id, proposed_observation_id, status
        )
        values (
          v_employee_id, v_scope_account, v_field_key,
          v_current_observation_id, v_proposed_observation_id, 'open'
        );
      end if;
    end loop;

    if v_source.source_kind = 'resignations' then
      insert into public.employee_resignations(
        employee_id, employee_account_id, exit_type, resignation_date,
        last_work_day, insurance_supply_type, insurance_supply_date,
        insurance_status_raw, source_record_id
      )
      values (
        v_employee_id, v_employee_account_id,
        nullif(v_row.mapped_values->>'resignation_type',''),
        nullif(v_row.mapped_values->>'resignation_date','')::date,
        nullif(v_row.mapped_values->>'last_work_day','')::date,
        nullif(v_row.mapped_values->>'insurance_supply_type',''),
        nullif(v_row.mapped_values->>'insurance_supply_date','')::date,
        nullif(v_row.mapped_values->>'insurance_status_raw',''),
        v_source_record_id
      );
      v_resignation_records := v_resignation_records + 1;
    end if;

    update public.import_rows
       set row_status = 'imported',
           identity_status = 'matched',
           resolved_employee_id = v_employee_id,
           resolution_method = coalesce(resolution_method, 'manual')
     where id = v_row.id;

    v_processed := v_processed + 1;
  end loop;

  select
    count(*) filter (where row_status = 'ready'),
    count(*) filter (where row_status = 'review'),
    count(*) filter (
      where row_status not in ('imported','blank','totals','rejected')
    )
    into v_ready, v_review, v_remaining
    from public.import_rows
   where batch_id = p_batch_id;

  update public.import_batches
     set status = case when v_remaining = 0 then 'completed' else 'awaiting_review' end,
         ready_rows = v_ready,
         review_rows = v_review,
         completed_at = case when v_remaining = 0 then now() else null end
   where id = p_batch_id;

  return jsonb_build_object(
    'batchId', p_batch_id,
    'processed', v_processed,
    'createdEmployees', v_created_employees,
    'resignationRecords', v_resignation_records,
    'remainingRows', v_remaining,
    'status', case when v_remaining = 0 then 'completed' else 'awaiting_review' end
  );
end;
$function$;

revoke all on function public.commit_import_batch(uuid, text) from public, anon, authenticated;
grant execute on function public.commit_import_batch(uuid, text) to service_role;
)
       )
     order by r.source_row_number
     for update
  loop
    v_national_id := nullif(btrim(v_row.mapped_values->>'national_id'), '');
    if v_national_id is null or v_national_id !~ '^[0-9]{14}$' then
      raise exception 'IMPORT_ROW_NATIONAL_ID_INVALID:%', v_row.source_row_number;
    end if;

    v_employee_name := nullif(btrim(v_row.mapped_values->>'employee_name'), '');
    if v_employee_name in ('-', '—', '–') then
      v_employee_name := null;
    end if;
    v_employee_code := nullif(btrim(v_row.mapped_values->>'employee_code'), '');

    if v_row.resolved_employee_id is not null then
      select e.id
        into v_employee_id
        from public.employees e
       where e.id = v_row.resolved_employee_id
         and e.national_id = v_national_id
       for update;
      if not found then
        raise exception 'IMPORT_ROW_IDENTITY_CHANGED:%', v_row.source_row_number;
      end if;
    else
      v_employee_id := null;
      insert into public.employees(national_id, display_name, identity_status)
      values (
        v_national_id,
        v_employee_name,
        case when v_source.source_kind = 'resignations' then 'pending' else 'verified' end
      )
      on conflict (national_id) where national_id is not null do nothing
      returning id into v_employee_id;

      if v_employee_id is null then
        select e.id
          into v_employee_id
          from public.employees e
         where e.national_id = v_national_id
         for update;
      else
        v_created_employees := v_created_employees + 1;
      end if;

      if v_source.source_kind <> 'resignations' then
        update public.employees
           set display_name = coalesce(display_name, v_employee_name),
               identity_status = case when identity_status = 'pending' then 'verified' else identity_status end,
               updated_at = now()
         where id = v_employee_id;
      else
        update public.employees
           set display_name = coalesce(display_name, v_employee_name),
               updated_at = now()
         where id = v_employee_id;
      end if;
    end if;

    update public.employees
       set display_name = coalesce(display_name, v_employee_name),
           identity_status = case
             when v_source.source_kind <> 'resignations' and identity_status = 'pending' then 'verified'
             else identity_status
           end,
           updated_at = now()
     where id = v_employee_id;

    v_employee_account_id := null;
    if v_account_code is not null then
      if v_employee_code is not null then
        select ea.id, ea.employee_id, ea.employee_code
          into v_employee_account_id, v_existing_employee_id, v_existing_code
          from public.employee_accounts ea
         where ea.account_code = v_account_code
           and ea.employee_code = v_employee_code
         for update;

        if found and v_existing_employee_id <> v_employee_id then
          raise exception 'IMPORT_EMPLOYEE_CODE_CONFLICT:%', v_row.source_row_number;
        end if;
      end if;

      if v_employee_account_id is null then
        select ea.id, ea.employee_id, ea.employee_code
          into v_employee_account_id, v_existing_employee_id, v_existing_code
          from public.employee_accounts ea
         where ea.employee_id = v_employee_id
           and ea.account_code = v_account_code
         order by ea.created_at
         limit 1
         for update;

        if found and v_existing_code is not null
           and v_employee_code is not null
           and v_existing_code <> v_employee_code then
          raise exception 'IMPORT_EMPLOYEE_ACCOUNT_CODE_CONFLICT:%', v_row.source_row_number;
        end if;
      end if;

      if v_employee_account_id is null then
        insert into public.employee_accounts(
          employee_id, account_code, employee_code, actual_job, region, department,
          actual_site, work_start_date, interruption_date, phone, address, raw_work_status
        )
        values (
          v_employee_id, v_account_code, v_employee_code,
          nullif(v_row.mapped_values->>'actual_job',''),
          nullif(v_row.mapped_values->>'region',''),
          nullif(v_row.mapped_values->>'department',''),
          nullif(v_row.mapped_values->>'actual_site',''),
          nullif(v_row.mapped_values->>'work_start_date','')::date,
          nullif(v_row.mapped_values->>'interruption_date','')::date,
          nullif(v_row.mapped_values->>'phone',''),
          nullif(v_row.mapped_values->>'address',''),
          nullif(v_row.mapped_values->>'work_status_raw','')
        )
        returning id into v_employee_account_id;
      else
        update public.employee_accounts
           set employee_code = coalesce(employee_code, v_employee_code),
               actual_job = coalesce(actual_job, nullif(v_row.mapped_values->>'actual_job','')),
               region = coalesce(region, nullif(v_row.mapped_values->>'region','')),
               department = coalesce(department, nullif(v_row.mapped_values->>'department','')),
               actual_site = coalesce(actual_site, nullif(v_row.mapped_values->>'actual_site','')),
               work_start_date = coalesce(work_start_date, nullif(v_row.mapped_values->>'work_start_date','')::date),
               interruption_date = coalesce(interruption_date, nullif(v_row.mapped_values->>'interruption_date','')::date),
               phone = coalesce(phone, nullif(v_row.mapped_values->>'phone','')),
               address = coalesce(address, nullif(v_row.mapped_values->>'address','')),
               raw_work_status = coalesce(raw_work_status, nullif(v_row.mapped_values->>'work_status_raw','')),
               updated_at = now()
         where id = v_employee_account_id;
      end if;
    end if;

    insert into public.source_records(
      import_batch_id, import_row_id, employee_id, account_code,
      source_definition_id, source_file_name, source_tab_name,
      source_row_number, raw_values
    )
    values (
      p_batch_id, v_row.id, v_employee_id, v_account_code,
      v_source.id, v_batch.file_name, v_source.tab_name,
      v_row.source_row_number, v_row.raw_values
    )
    returning id into v_source_record_id;

    for v_field in
      select key, value
        from jsonb_each(v_row.mapped_values)
       where value <> 'null'::jsonb
         and jsonb_typeof(value) not in ('object', 'array')
    loop
      v_field_key := case v_field.key
        when 'employee_name' then 'display_name'
        when 'work_status_raw' then 'raw_work_status'
        else v_field.key
      end;
      v_field_value := v_field.value;

      if v_field_value = '""'::jsonb
         or v_field_value = '"-"'::jsonb
         or v_field_value = '"—"'::jsonb
         or v_field_value = '"–"'::jsonb
         or v_field.key in (
           'resolved_account_code', 'company_name',
           'resignation_type', 'resignation_date', 'last_work_day',
           'insurance_supply_type', 'insurance_supply_date', 'insurance_status_raw'
         ) then
        continue;
      end if;

      v_scope_account := case
        when v_field.key in (
          'employee_code','actual_job','region','department','actual_site',
          'work_start_date','interruption_date','phone','address','work_status_raw'
        ) then v_employee_account_id
        else null
      end;

      v_current_observation_id := null;
      v_current_value := null;
      select o.id, o.value_json
        into v_current_observation_id, v_current_value
        from public.employee_field_observations o
       where o.employee_id = v_employee_id
         and o.field_key = v_field_key
         and o.employee_account_id is not distinct from v_scope_account
         and o.is_current
       limit 1
       for update;

      if v_current_observation_id is null then
        insert into public.employee_field_observations(
          employee_id, employee_account_id, field_key, value_json,
          source_record_id, review_status, is_current, reviewed_by, reviewed_at
        )
        values (
          v_employee_id, v_scope_account, v_field_key, v_field_value,
          v_source_record_id, 'approved', true, p_actor_label, now()
        );
      elsif v_current_value = v_field_value then
        insert into public.employee_field_observations(
          employee_id, employee_account_id, field_key, value_json,
          source_record_id, review_status, is_current, reviewed_by, reviewed_at
        )
        values (
          v_employee_id, v_scope_account, v_field_key, v_field_value,
          v_source_record_id, 'approved', false, p_actor_label, now()
        );
      else
        insert into public.employee_field_observations(
          employee_id, employee_account_id, field_key, value_json,
          source_record_id, review_status, is_current
        )
        values (
          v_employee_id, v_scope_account, v_field_key, v_field_value,
          v_source_record_id, 'pending', false
        )
        returning id into v_proposed_observation_id;

        insert into public.employee_contradictions(
          employee_id, employee_account_id, field_key,
          current_observation_id, proposed_observation_id, status
        )
        values (
          v_employee_id, v_scope_account, v_field_key,
          v_current_observation_id, v_proposed_observation_id, 'open'
        );
      end if;
    end loop;

    if v_source.source_kind = 'resignations' then
      insert into public.employee_resignations(
        employee_id, employee_account_id, exit_type, resignation_date,
        last_work_day, insurance_supply_type, insurance_supply_date,
        insurance_status_raw, source_record_id
      )
      values (
        v_employee_id, v_employee_account_id,
        nullif(v_row.mapped_values->>'resignation_type',''),
        nullif(v_row.mapped_values->>'resignation_date','')::date,
        nullif(v_row.mapped_values->>'last_work_day','')::date,
        nullif(v_row.mapped_values->>'insurance_supply_type',''),
        nullif(v_row.mapped_values->>'insurance_supply_date','')::date,
        nullif(v_row.mapped_values->>'insurance_status_raw',''),
        v_source_record_id
      );
      v_resignation_records := v_resignation_records + 1;
    end if;

    update public.import_rows
       set row_status = 'imported',
           identity_status = 'matched',
           resolved_employee_id = v_employee_id,
           resolution_method = coalesce(resolution_method, 'manual')
     where id = v_row.id;

    v_processed := v_processed + 1;
  end loop;

  select
    count(*) filter (where row_status = 'ready'),
    count(*) filter (where row_status = 'review'),
    count(*) filter (
      where row_status not in ('imported','blank','totals','rejected')
    )
    into v_ready, v_review, v_remaining
    from public.import_rows
   where batch_id = p_batch_id;

  update public.import_batches
     set status = case when v_remaining = 0 then 'completed' else 'awaiting_review' end,
         ready_rows = v_ready,
         review_rows = v_review,
         completed_at = case when v_remaining = 0 then now() else null end
   where id = p_batch_id;

  return jsonb_build_object(
    'batchId', p_batch_id,
    'processed', v_processed,
    'createdEmployees', v_created_employees,
    'resignationRecords', v_resignation_records,
    'remainingRows', v_remaining,
    'status', case when v_remaining = 0 then 'completed' else 'awaiting_review' end
  );
end;
$function$;

revoke all on function public.commit_import_batch(uuid, text) from public, anon, authenticated;
grant execute on function public.commit_import_batch(uuid, text) to service_role;
)
       )
     order by r.source_row_number
     for update
  loop
    v_national_id := nullif(btrim(v_row.mapped_values->>'national_id'), '');
    if v_national_id is null or v_national_id !~ '^[0-9]{14}$' then
      raise exception 'IMPORT_ROW_NATIONAL_ID_INVALID:%', v_row.source_row_number;
    end if;

    v_employee_name := nullif(btrim(v_row.mapped_values->>'employee_name'), '');
    if v_employee_name in ('-', '—', '–') then
      v_employee_name := null;
    end if;
    v_employee_code := nullif(btrim(v_row.mapped_values->>'employee_code'), '');

    if v_row.resolved_employee_id is not null then
      select e.id
        into v_employee_id
        from public.employees e
       where e.id = v_row.resolved_employee_id
         and e.national_id = v_national_id
       for update;
      if not found then
        raise exception 'IMPORT_ROW_IDENTITY_CHANGED:%', v_row.source_row_number;
      end if;
    else
      v_employee_id := null;
      insert into public.employees(national_id, display_name, identity_status)
      values (
        v_national_id,
        v_employee_name,
        case when v_source.source_kind = 'resignations' then 'pending' else 'verified' end
      )
      on conflict (national_id) where national_id is not null do nothing
      returning id into v_employee_id;

      if v_employee_id is null then
        select e.id
          into v_employee_id
          from public.employees e
         where e.national_id = v_national_id
         for update;
      else
        v_created_employees := v_created_employees + 1;
      end if;

      if v_source.source_kind <> 'resignations' then
        update public.employees
           set display_name = coalesce(display_name, v_employee_name),
               identity_status = case when identity_status = 'pending' then 'verified' else identity_status end,
               updated_at = now()
         where id = v_employee_id;
      else
        update public.employees
           set display_name = coalesce(display_name, v_employee_name),
               updated_at = now()
         where id = v_employee_id;
      end if;
    end if;

    update public.employees
       set display_name = coalesce(display_name, v_employee_name),
           identity_status = case
             when v_source.source_kind <> 'resignations' and identity_status = 'pending' then 'verified'
             else identity_status
           end,
           updated_at = now()
     where id = v_employee_id;

    v_employee_account_id := null;
    if v_account_code is not null then
      if v_employee_code is not null then
        select ea.id, ea.employee_id, ea.employee_code
          into v_employee_account_id, v_existing_employee_id, v_existing_code
          from public.employee_accounts ea
         where ea.account_code = v_account_code
           and ea.employee_code = v_employee_code
         for update;

        if found and v_existing_employee_id <> v_employee_id then
          raise exception 'IMPORT_EMPLOYEE_CODE_CONFLICT:%', v_row.source_row_number;
        end if;
      end if;

      if v_employee_account_id is null then
        select ea.id, ea.employee_id, ea.employee_code
          into v_employee_account_id, v_existing_employee_id, v_existing_code
          from public.employee_accounts ea
         where ea.employee_id = v_employee_id
           and ea.account_code = v_account_code
         order by ea.created_at
         limit 1
         for update;

        if found and v_existing_code is not null
           and v_employee_code is not null
           and v_existing_code <> v_employee_code then
          raise exception 'IMPORT_EMPLOYEE_ACCOUNT_CODE_CONFLICT:%', v_row.source_row_number;
        end if;
      end if;

      if v_employee_account_id is null then
        insert into public.employee_accounts(
          employee_id, account_code, employee_code, actual_job, region, department,
          actual_site, work_start_date, interruption_date, phone, address, raw_work_status
        )
        values (
          v_employee_id, v_account_code, v_employee_code,
          nullif(v_row.mapped_values->>'actual_job',''),
          nullif(v_row.mapped_values->>'region',''),
          nullif(v_row.mapped_values->>'department',''),
          nullif(v_row.mapped_values->>'actual_site',''),
          nullif(v_row.mapped_values->>'work_start_date','')::date,
          nullif(v_row.mapped_values->>'interruption_date','')::date,
          nullif(v_row.mapped_values->>'phone',''),
          nullif(v_row.mapped_values->>'address',''),
          nullif(v_row.mapped_values->>'work_status_raw','')
        )
        returning id into v_employee_account_id;
      else
        update public.employee_accounts
           set employee_code = coalesce(employee_code, v_employee_code),
               actual_job = coalesce(actual_job, nullif(v_row.mapped_values->>'actual_job','')),
               region = coalesce(region, nullif(v_row.mapped_values->>'region','')),
               department = coalesce(department, nullif(v_row.mapped_values->>'department','')),
               actual_site = coalesce(actual_site, nullif(v_row.mapped_values->>'actual_site','')),
               work_start_date = coalesce(work_start_date, nullif(v_row.mapped_values->>'work_start_date','')::date),
               interruption_date = coalesce(interruption_date, nullif(v_row.mapped_values->>'interruption_date','')::date),
               phone = coalesce(phone, nullif(v_row.mapped_values->>'phone','')),
               address = coalesce(address, nullif(v_row.mapped_values->>'address','')),
               raw_work_status = coalesce(raw_work_status, nullif(v_row.mapped_values->>'work_status_raw','')),
               updated_at = now()
         where id = v_employee_account_id;
      end if;
    end if;

    insert into public.source_records(
      import_batch_id, import_row_id, employee_id, account_code,
      source_definition_id, source_file_name, source_tab_name,
      source_row_number, raw_values
    )
    values (
      p_batch_id, v_row.id, v_employee_id, v_account_code,
      v_source.id, v_batch.file_name, v_source.tab_name,
      v_row.source_row_number, v_row.raw_values
    )
    returning id into v_source_record_id;

    for v_field in
      select key, value
        from jsonb_each(v_row.mapped_values)
       where value <> 'null'::jsonb
         and jsonb_typeof(value) not in ('object', 'array')
    loop
      v_field_key := case v_field.key
        when 'employee_name' then 'display_name'
        when 'work_status_raw' then 'raw_work_status'
        else v_field.key
      end;
      v_field_value := v_field.value;

      if v_field_value = '""'::jsonb
         or v_field_value = '"-"'::jsonb
         or v_field_value = '"—"'::jsonb
         or v_field_value = '"–"'::jsonb
         or v_field.key in (
           'resolved_account_code', 'company_name',
           'resignation_type', 'resignation_date', 'last_work_day',
           'insurance_supply_type', 'insurance_supply_date', 'insurance_status_raw'
         ) then
        continue;
      end if;

      v_scope_account := case
        when v_field.key in (
          'employee_code','actual_job','region','department','actual_site',
          'work_start_date','interruption_date','phone','address','work_status_raw'
        ) then v_employee_account_id
        else null
      end;

      v_current_observation_id := null;
      v_current_value := null;
      select o.id, o.value_json
        into v_current_observation_id, v_current_value
        from public.employee_field_observations o
       where o.employee_id = v_employee_id
         and o.field_key = v_field_key
         and o.employee_account_id is not distinct from v_scope_account
         and o.is_current
       limit 1
       for update;

      if v_current_observation_id is null then
        insert into public.employee_field_observations(
          employee_id, employee_account_id, field_key, value_json,
          source_record_id, review_status, is_current, reviewed_by, reviewed_at
        )
        values (
          v_employee_id, v_scope_account, v_field_key, v_field_value,
          v_source_record_id, 'approved', true, p_actor_label, now()
        );
      elsif v_current_value = v_field_value then
        insert into public.employee_field_observations(
          employee_id, employee_account_id, field_key, value_json,
          source_record_id, review_status, is_current, reviewed_by, reviewed_at
        )
        values (
          v_employee_id, v_scope_account, v_field_key, v_field_value,
          v_source_record_id, 'approved', false, p_actor_label, now()
        );
      else
        insert into public.employee_field_observations(
          employee_id, employee_account_id, field_key, value_json,
          source_record_id, review_status, is_current
        )
        values (
          v_employee_id, v_scope_account, v_field_key, v_field_value,
          v_source_record_id, 'pending', false
        )
        returning id into v_proposed_observation_id;

        insert into public.employee_contradictions(
          employee_id, employee_account_id, field_key,
          current_observation_id, proposed_observation_id, status
        )
        values (
          v_employee_id, v_scope_account, v_field_key,
          v_current_observation_id, v_proposed_observation_id, 'open'
        );
      end if;
    end loop;

    if v_source.source_kind = 'resignations' then
      insert into public.employee_resignations(
        employee_id, employee_account_id, exit_type, resignation_date,
        last_work_day, insurance_supply_type, insurance_supply_date,
        insurance_status_raw, source_record_id
      )
      values (
        v_employee_id, v_employee_account_id,
        nullif(v_row.mapped_values->>'resignation_type',''),
        nullif(v_row.mapped_values->>'resignation_date','')::date,
        nullif(v_row.mapped_values->>'last_work_day','')::date,
        nullif(v_row.mapped_values->>'insurance_supply_type',''),
        nullif(v_row.mapped_values->>'insurance_supply_date','')::date,
        nullif(v_row.mapped_values->>'insurance_status_raw',''),
        v_source_record_id
      );
      v_resignation_records := v_resignation_records + 1;
    end if;

    update public.import_rows
       set row_status = 'imported',
           identity_status = 'matched',
           resolved_employee_id = v_employee_id,
           resolution_method = coalesce(resolution_method, 'manual')
     where id = v_row.id;

    v_processed := v_processed + 1;
  end loop;

  select
    count(*) filter (where row_status = 'ready'),
    count(*) filter (where row_status = 'review'),
    count(*) filter (
      where row_status not in ('imported','blank','totals','rejected')
    )
    into v_ready, v_review, v_remaining
    from public.import_rows
   where batch_id = p_batch_id;

  update public.import_batches
     set status = case when v_remaining = 0 then 'completed' else 'awaiting_review' end,
         ready_rows = v_ready,
         review_rows = v_review,
         completed_at = case when v_remaining = 0 then now() else null end
   where id = p_batch_id;

  return jsonb_build_object(
    'batchId', p_batch_id,
    'processed', v_processed,
    'createdEmployees', v_created_employees,
    'resignationRecords', v_resignation_records,
    'remainingRows', v_remaining,
    'status', case when v_remaining = 0 then 'completed' else 'awaiting_review' end
  );
end;
$function$;

revoke all on function public.commit_import_batch(uuid, text) from public, anon, authenticated;
grant execute on function public.commit_import_batch(uuid, text) to service_role;
)
       )
     order by r.source_row_number
     for update
  loop
    v_national_id := nullif(btrim(v_row.mapped_values->>'national_id'), '');
    if v_national_id is null or v_national_id !~ '^[0-9]{14}$' then
      raise exception 'IMPORT_ROW_NATIONAL_ID_INVALID:%', v_row.source_row_number;
    end if;

    v_employee_name := nullif(btrim(v_row.mapped_values->>'employee_name'), '');
    if v_employee_name in ('-', '—', '–') then
      v_employee_name := null;
    end if;
    v_employee_code := nullif(btrim(v_row.mapped_values->>'employee_code'), '');

    if v_row.resolved_employee_id is not null then
      select e.id
        into v_employee_id
        from public.employees e
       where e.id = v_row.resolved_employee_id
         and e.national_id = v_national_id
       for update;
      if not found then
        raise exception 'IMPORT_ROW_IDENTITY_CHANGED:%', v_row.source_row_number;
      end if;
    else
      v_employee_id := null;
      insert into public.employees(national_id, display_name, identity_status)
      values (
        v_national_id,
        v_employee_name,
        case when v_source.source_kind = 'resignations' then 'pending' else 'verified' end
      )
      on conflict (national_id) where national_id is not null do nothing
      returning id into v_employee_id;

      if v_employee_id is null then
        select e.id
          into v_employee_id
          from public.employees e
         where e.national_id = v_national_id
         for update;
      else
        v_created_employees := v_created_employees + 1;
      end if;

      if v_source.source_kind <> 'resignations' then
        update public.employees
           set display_name = coalesce(display_name, v_employee_name),
               identity_status = case when identity_status = 'pending' then 'verified' else identity_status end,
               updated_at = now()
         where id = v_employee_id;
      else
        update public.employees
           set display_name = coalesce(display_name, v_employee_name),
               updated_at = now()
         where id = v_employee_id;
      end if;
    end if;

    update public.employees
       set display_name = coalesce(display_name, v_employee_name),
           identity_status = case
             when v_source.source_kind <> 'resignations' and identity_status = 'pending' then 'verified'
             else identity_status
           end,
           updated_at = now()
     where id = v_employee_id;

    v_employee_account_id := null;
    if v_account_code is not null then
      if v_employee_code is not null then
        select ea.id, ea.employee_id, ea.employee_code
          into v_employee_account_id, v_existing_employee_id, v_existing_code
          from public.employee_accounts ea
         where ea.account_code = v_account_code
           and ea.employee_code = v_employee_code
         for update;

        if found and v_existing_employee_id <> v_employee_id then
          raise exception 'IMPORT_EMPLOYEE_CODE_CONFLICT:%', v_row.source_row_number;
        end if;
      end if;

      if v_employee_account_id is null then
        select ea.id, ea.employee_id, ea.employee_code
          into v_employee_account_id, v_existing_employee_id, v_existing_code
          from public.employee_accounts ea
         where ea.employee_id = v_employee_id
           and ea.account_code = v_account_code
         order by ea.created_at
         limit 1
         for update;

        if found and v_existing_code is not null
           and v_employee_code is not null
           and v_existing_code <> v_employee_code then
          raise exception 'IMPORT_EMPLOYEE_ACCOUNT_CODE_CONFLICT:%', v_row.source_row_number;
        end if;
      end if;

      if v_employee_account_id is null then
        insert into public.employee_accounts(
          employee_id, account_code, employee_code, actual_job, region, department,
          actual_site, work_start_date, interruption_date, phone, address, raw_work_status
        )
        values (
          v_employee_id, v_account_code, v_employee_code,
          nullif(v_row.mapped_values->>'actual_job',''),
          nullif(v_row.mapped_values->>'region',''),
          nullif(v_row.mapped_values->>'department',''),
          nullif(v_row.mapped_values->>'actual_site',''),
          nullif(v_row.mapped_values->>'work_start_date','')::date,
          nullif(v_row.mapped_values->>'interruption_date','')::date,
          nullif(v_row.mapped_values->>'phone',''),
          nullif(v_row.mapped_values->>'address',''),
          nullif(v_row.mapped_values->>'work_status_raw','')
        )
        returning id into v_employee_account_id;
      else
        update public.employee_accounts
           set employee_code = coalesce(employee_code, v_employee_code),
               actual_job = coalesce(actual_job, nullif(v_row.mapped_values->>'actual_job','')),
               region = coalesce(region, nullif(v_row.mapped_values->>'region','')),
               department = coalesce(department, nullif(v_row.mapped_values->>'department','')),
               actual_site = coalesce(actual_site, nullif(v_row.mapped_values->>'actual_site','')),
               work_start_date = coalesce(work_start_date, nullif(v_row.mapped_values->>'work_start_date','')::date),
               interruption_date = coalesce(interruption_date, nullif(v_row.mapped_values->>'interruption_date','')::date),
               phone = coalesce(phone, nullif(v_row.mapped_values->>'phone','')),
               address = coalesce(address, nullif(v_row.mapped_values->>'address','')),
               raw_work_status = coalesce(raw_work_status, nullif(v_row.mapped_values->>'work_status_raw','')),
               updated_at = now()
         where id = v_employee_account_id;
      end if;
    end if;

    insert into public.source_records(
      import_batch_id, import_row_id, employee_id, account_code,
      source_definition_id, source_file_name, source_tab_name,
      source_row_number, raw_values
    )
    values (
      p_batch_id, v_row.id, v_employee_id, v_account_code,
      v_source.id, v_batch.file_name, v_source.tab_name,
      v_row.source_row_number, v_row.raw_values
    )
    returning id into v_source_record_id;

    for v_field in
      select key, value
        from jsonb_each(v_row.mapped_values)
       where value <> 'null'::jsonb
         and jsonb_typeof(value) not in ('object', 'array')
    loop
      v_field_key := case v_field.key
        when 'employee_name' then 'display_name'
        when 'work_status_raw' then 'raw_work_status'
        else v_field.key
      end;
      v_field_value := v_field.value;

      if v_field_value = '""'::jsonb
         or v_field_value = '"-"'::jsonb
         or v_field_value = '"—"'::jsonb
         or v_field_value = '"–"'::jsonb
         or v_field.key in (
           'resolved_account_code', 'company_name',
           'resignation_type', 'resignation_date', 'last_work_day',
           'insurance_supply_type', 'insurance_supply_date', 'insurance_status_raw'
         ) then
        continue;
      end if;

      v_scope_account := case
        when v_field.key in (
          'employee_code','actual_job','region','department','actual_site',
          'work_start_date','interruption_date','phone','address','work_status_raw'
        ) then v_employee_account_id
        else null
      end;

      v_current_observation_id := null;
      v_current_value := null;
      select o.id, o.value_json
        into v_current_observation_id, v_current_value
        from public.employee_field_observations o
       where o.employee_id = v_employee_id
         and o.field_key = v_field_key
         and o.employee_account_id is not distinct from v_scope_account
         and o.is_current
       limit 1
       for update;

      if v_current_observation_id is null then
        insert into public.employee_field_observations(
          employee_id, employee_account_id, field_key, value_json,
          source_record_id, review_status, is_current, reviewed_by, reviewed_at
        )
        values (
          v_employee_id, v_scope_account, v_field_key, v_field_value,
          v_source_record_id, 'approved', true, p_actor_label, now()
        );
      elsif v_current_value = v_field_value then
        insert into public.employee_field_observations(
          employee_id, employee_account_id, field_key, value_json,
          source_record_id, review_status, is_current, reviewed_by, reviewed_at
        )
        values (
          v_employee_id, v_scope_account, v_field_key, v_field_value,
          v_source_record_id, 'approved', false, p_actor_label, now()
        );
      else
        insert into public.employee_field_observations(
          employee_id, employee_account_id, field_key, value_json,
          source_record_id, review_status, is_current
        )
        values (
          v_employee_id, v_scope_account, v_field_key, v_field_value,
          v_source_record_id, 'pending', false
        )
        returning id into v_proposed_observation_id;

        insert into public.employee_contradictions(
          employee_id, employee_account_id, field_key,
          current_observation_id, proposed_observation_id, status
        )
        values (
          v_employee_id, v_scope_account, v_field_key,
          v_current_observation_id, v_proposed_observation_id, 'open'
        );
      end if;
    end loop;

    if v_source.source_kind = 'resignations' then
      insert into public.employee_resignations(
        employee_id, employee_account_id, exit_type, resignation_date,
        last_work_day, insurance_supply_type, insurance_supply_date,
        insurance_status_raw, source_record_id
      )
      values (
        v_employee_id, v_employee_account_id,
        nullif(v_row.mapped_values->>'resignation_type',''),
        nullif(v_row.mapped_values->>'resignation_date','')::date,
        nullif(v_row.mapped_values->>'last_work_day','')::date,
        nullif(v_row.mapped_values->>'insurance_supply_type',''),
        nullif(v_row.mapped_values->>'insurance_supply_date','')::date,
        nullif(v_row.mapped_values->>'insurance_status_raw',''),
        v_source_record_id
      );
      v_resignation_records := v_resignation_records + 1;
    end if;

    update public.import_rows
       set row_status = 'imported',
           identity_status = 'matched',
           resolved_employee_id = v_employee_id,
           resolution_method = coalesce(resolution_method, 'manual')
     where id = v_row.id;

    v_processed := v_processed + 1;
  end loop;

  select
    count(*) filter (where row_status = 'ready'),
    count(*) filter (where row_status = 'review'),
    count(*) filter (
      where row_status not in ('imported','blank','totals','rejected')
    )
    into v_ready, v_review, v_remaining
    from public.import_rows
   where batch_id = p_batch_id;

  update public.import_batches
     set status = case when v_remaining = 0 then 'completed' else 'awaiting_review' end,
         ready_rows = v_ready,
         review_rows = v_review,
         completed_at = case when v_remaining = 0 then now() else null end
   where id = p_batch_id;

  return jsonb_build_object(
    'batchId', p_batch_id,
    'processed', v_processed,
    'createdEmployees', v_created_employees,
    'resignationRecords', v_resignation_records,
    'remainingRows', v_remaining,
    'status', case when v_remaining = 0 then 'completed' else 'awaiting_review' end
  );
end;
$function$;

revoke all on function public.commit_import_batch(uuid, text) from public, anon, authenticated;
grant execute on function public.commit_import_batch(uuid, text) to service_role;
)
       )
     order by r.source_row_number
     for update
  loop
    v_national_id := nullif(btrim(v_row.mapped_values->>'national_id'), '');
    if v_national_id is null or v_national_id !~ '^[0-9]{14}$' then
      raise exception 'IMPORT_ROW_NATIONAL_ID_INVALID:%', v_row.source_row_number;
    end if;

    v_employee_name := nullif(btrim(v_row.mapped_values->>'employee_name'), '');
    if v_employee_name in ('-', '—', '–') then
      v_employee_name := null;
    end if;
    v_employee_code := nullif(btrim(v_row.mapped_values->>'employee_code'), '');

    if v_row.resolved_employee_id is not null then
      select e.id
        into v_employee_id
        from public.employees e
       where e.id = v_row.resolved_employee_id
         and e.national_id = v_national_id
       for update;
      if not found then
        raise exception 'IMPORT_ROW_IDENTITY_CHANGED:%', v_row.source_row_number;
      end if;
    else
      v_employee_id := null;
      insert into public.employees(national_id, display_name, identity_status)
      values (
        v_national_id,
        v_employee_name,
        case when v_source.source_kind = 'resignations' then 'pending' else 'verified' end
      )
      on conflict (national_id) where national_id is not null do nothing
      returning id into v_employee_id;

      if v_employee_id is null then
        select e.id
          into v_employee_id
          from public.employees e
         where e.national_id = v_national_id
         for update;
      else
        v_created_employees := v_created_employees + 1;
      end if;

      if v_source.source_kind <> 'resignations' then
        update public.employees
           set display_name = coalesce(display_name, v_employee_name),
               identity_status = case when identity_status = 'pending' then 'verified' else identity_status end,
               updated_at = now()
         where id = v_employee_id;
      else
        update public.employees
           set display_name = coalesce(display_name, v_employee_name),
               updated_at = now()
         where id = v_employee_id;
      end if;
    end if;

    update public.employees
       set display_name = coalesce(display_name, v_employee_name),
           identity_status = case
             when v_source.source_kind <> 'resignations' and identity_status = 'pending' then 'verified'
             else identity_status
           end,
           updated_at = now()
     where id = v_employee_id;

    v_employee_account_id := null;
    if v_account_code is not null then
      if v_employee_code is not null then
        select ea.id, ea.employee_id, ea.employee_code
          into v_employee_account_id, v_existing_employee_id, v_existing_code
          from public.employee_accounts ea
         where ea.account_code = v_account_code
           and ea.employee_code = v_employee_code
         for update;

        if found and v_existing_employee_id <> v_employee_id then
          raise exception 'IMPORT_EMPLOYEE_CODE_CONFLICT:%', v_row.source_row_number;
        end if;
      end if;

      if v_employee_account_id is null then
        select ea.id, ea.employee_id, ea.employee_code
          into v_employee_account_id, v_existing_employee_id, v_existing_code
          from public.employee_accounts ea
         where ea.employee_id = v_employee_id
           and ea.account_code = v_account_code
         order by ea.created_at
         limit 1
         for update;

        if found and v_existing_code is not null
           and v_employee_code is not null
           and v_existing_code <> v_employee_code then
          raise exception 'IMPORT_EMPLOYEE_ACCOUNT_CODE_CONFLICT:%', v_row.source_row_number;
        end if;
      end if;

      if v_employee_account_id is null then
        insert into public.employee_accounts(
          employee_id, account_code, employee_code, actual_job, region, department,
          actual_site, work_start_date, interruption_date, phone, address, raw_work_status
        )
        values (
          v_employee_id, v_account_code, v_employee_code,
          nullif(v_row.mapped_values->>'actual_job',''),
          nullif(v_row.mapped_values->>'region',''),
          nullif(v_row.mapped_values->>'department',''),
          nullif(v_row.mapped_values->>'actual_site',''),
          nullif(v_row.mapped_values->>'work_start_date','')::date,
          nullif(v_row.mapped_values->>'interruption_date','')::date,
          nullif(v_row.mapped_values->>'phone',''),
          nullif(v_row.mapped_values->>'address',''),
          nullif(v_row.mapped_values->>'work_status_raw','')
        )
        returning id into v_employee_account_id;
      else
        update public.employee_accounts
           set employee_code = coalesce(employee_code, v_employee_code),
               actual_job = coalesce(actual_job, nullif(v_row.mapped_values->>'actual_job','')),
               region = coalesce(region, nullif(v_row.mapped_values->>'region','')),
               department = coalesce(department, nullif(v_row.mapped_values->>'department','')),
               actual_site = coalesce(actual_site, nullif(v_row.mapped_values->>'actual_site','')),
               work_start_date = coalesce(work_start_date, nullif(v_row.mapped_values->>'work_start_date','')::date),
               interruption_date = coalesce(interruption_date, nullif(v_row.mapped_values->>'interruption_date','')::date),
               phone = coalesce(phone, nullif(v_row.mapped_values->>'phone','')),
               address = coalesce(address, nullif(v_row.mapped_values->>'address','')),
               raw_work_status = coalesce(raw_work_status, nullif(v_row.mapped_values->>'work_status_raw','')),
               updated_at = now()
         where id = v_employee_account_id;
      end if;
    end if;

    insert into public.source_records(
      import_batch_id, import_row_id, employee_id, account_code,
      source_definition_id, source_file_name, source_tab_name,
      source_row_number, raw_values
    )
    values (
      p_batch_id, v_row.id, v_employee_id, v_account_code,
      v_source.id, v_batch.file_name, v_source.tab_name,
      v_row.source_row_number, v_row.raw_values
    )
    returning id into v_source_record_id;

    for v_field in
      select key, value
        from jsonb_each(v_row.mapped_values)
       where value <> 'null'::jsonb
         and jsonb_typeof(value) not in ('object', 'array')
    loop
      v_field_key := case v_field.key
        when 'employee_name' then 'display_name'
        when 'work_status_raw' then 'raw_work_status'
        else v_field.key
      end;
      v_field_value := v_field.value;

      if v_field_value = '""'::jsonb
         or v_field_value = '"-"'::jsonb
         or v_field_value = '"—"'::jsonb
         or v_field_value = '"–"'::jsonb
         or v_field.key in (
           'resolved_account_code', 'company_name',
           'resignation_type', 'resignation_date', 'last_work_day',
           'insurance_supply_type', 'insurance_supply_date', 'insurance_status_raw'
         ) then
        continue;
      end if;

      v_scope_account := case
        when v_field.key in (
          'employee_code','actual_job','region','department','actual_site',
          'work_start_date','interruption_date','phone','address','work_status_raw'
        ) then v_employee_account_id
        else null
      end;

      v_current_observation_id := null;
      v_current_value := null;
      select o.id, o.value_json
        into v_current_observation_id, v_current_value
        from public.employee_field_observations o
       where o.employee_id = v_employee_id
         and o.field_key = v_field_key
         and o.employee_account_id is not distinct from v_scope_account
         and o.is_current
       limit 1
       for update;

      if v_current_observation_id is null then
        insert into public.employee_field_observations(
          employee_id, employee_account_id, field_key, value_json,
          source_record_id, review_status, is_current, reviewed_by, reviewed_at
        )
        values (
          v_employee_id, v_scope_account, v_field_key, v_field_value,
          v_source_record_id, 'approved', true, p_actor_label, now()
        );
      elsif v_current_value = v_field_value then
        insert into public.employee_field_observations(
          employee_id, employee_account_id, field_key, value_json,
          source_record_id, review_status, is_current, reviewed_by, reviewed_at
        )
        values (
          v_employee_id, v_scope_account, v_field_key, v_field_value,
          v_source_record_id, 'approved', false, p_actor_label, now()
        );
      else
        insert into public.employee_field_observations(
          employee_id, employee_account_id, field_key, value_json,
          source_record_id, review_status, is_current
        )
        values (
          v_employee_id, v_scope_account, v_field_key, v_field_value,
          v_source_record_id, 'pending', false
        )
        returning id into v_proposed_observation_id;

        insert into public.employee_contradictions(
          employee_id, employee_account_id, field_key,
          current_observation_id, proposed_observation_id, status
        )
        values (
          v_employee_id, v_scope_account, v_field_key,
          v_current_observation_id, v_proposed_observation_id, 'open'
        );
      end if;
    end loop;

    if v_source.source_kind = 'resignations' then
      insert into public.employee_resignations(
        employee_id, employee_account_id, exit_type, resignation_date,
        last_work_day, insurance_supply_type, insurance_supply_date,
        insurance_status_raw, source_record_id
      )
      values (
        v_employee_id, v_employee_account_id,
        nullif(v_row.mapped_values->>'resignation_type',''),
        nullif(v_row.mapped_values->>'resignation_date','')::date,
        nullif(v_row.mapped_values->>'last_work_day','')::date,
        nullif(v_row.mapped_values->>'insurance_supply_type',''),
        nullif(v_row.mapped_values->>'insurance_supply_date','')::date,
        nullif(v_row.mapped_values->>'insurance_status_raw',''),
        v_source_record_id
      );
      v_resignation_records := v_resignation_records + 1;
    end if;

    update public.import_rows
       set row_status = 'imported',
           identity_status = 'matched',
           resolved_employee_id = v_employee_id,
           resolution_method = coalesce(resolution_method, 'manual')
     where id = v_row.id;

    v_processed := v_processed + 1;
  end loop;

  select
    count(*) filter (where row_status = 'ready'),
    count(*) filter (where row_status = 'review'),
    count(*) filter (
      where row_status not in ('imported','blank','totals','rejected')
    )
    into v_ready, v_review, v_remaining
    from public.import_rows
   where batch_id = p_batch_id;

  update public.import_batches
     set status = case when v_remaining = 0 then 'completed' else 'awaiting_review' end,
         ready_rows = v_ready,
         review_rows = v_review,
         completed_at = case when v_remaining = 0 then now() else null end
   where id = p_batch_id;

  return jsonb_build_object(
    'batchId', p_batch_id,
    'processed', v_processed,
    'createdEmployees', v_created_employees,
    'resignationRecords', v_resignation_records,
    'remainingRows', v_remaining,
    'status', case when v_remaining = 0 then 'completed' else 'awaiting_review' end
  );
end;
$function$;

revoke all on function public.commit_import_batch(uuid, text) from public, anon, authenticated;
grant execute on function public.commit_import_batch(uuid, text) to service_role;
)
       )
     order by r.source_row_number
     for update
  loop
    v_national_id := nullif(btrim(v_row.mapped_values->>'national_id'), '');
    if v_national_id is null or v_national_id !~ '^[0-9]{14}$' then
      raise exception 'IMPORT_ROW_NATIONAL_ID_INVALID:%', v_row.source_row_number;
    end if;

    v_employee_name := nullif(btrim(v_row.mapped_values->>'employee_name'), '');
    if v_employee_name in ('-', '—', '–') then
      v_employee_name := null;
    end if;
    v_employee_code := nullif(btrim(v_row.mapped_values->>'employee_code'), '');

    if v_row.resolved_employee_id is not null then
      select e.id
        into v_employee_id
        from public.employees e
       where e.id = v_row.resolved_employee_id
         and e.national_id = v_national_id
       for update;
      if not found then
        raise exception 'IMPORT_ROW_IDENTITY_CHANGED:%', v_row.source_row_number;
      end if;
    else
      v_employee_id := null;
      insert into public.employees(national_id, display_name, identity_status)
      values (
        v_national_id,
        v_employee_name,
        case when v_source.source_kind = 'resignations' then 'pending' else 'verified' end
      )
      on conflict (national_id) where national_id is not null do nothing
      returning id into v_employee_id;

      if v_employee_id is null then
        select e.id
          into v_employee_id
          from public.employees e
         where e.national_id = v_national_id
         for update;
      else
        v_created_employees := v_created_employees + 1;
      end if;

      if v_source.source_kind <> 'resignations' then
        update public.employees
           set display_name = coalesce(display_name, v_employee_name),
               identity_status = case when identity_status = 'pending' then 'verified' else identity_status end,
               updated_at = now()
         where id = v_employee_id;
      else
        update public.employees
           set display_name = coalesce(display_name, v_employee_name),
               updated_at = now()
         where id = v_employee_id;
      end if;
    end if;

    update public.employees
       set display_name = coalesce(display_name, v_employee_name),
           identity_status = case
             when v_source.source_kind <> 'resignations' and identity_status = 'pending' then 'verified'
             else identity_status
           end,
           updated_at = now()
     where id = v_employee_id;

    v_employee_account_id := null;
    if v_account_code is not null then
      if v_employee_code is not null then
        select ea.id, ea.employee_id, ea.employee_code
          into v_employee_account_id, v_existing_employee_id, v_existing_code
          from public.employee_accounts ea
         where ea.account_code = v_account_code
           and ea.employee_code = v_employee_code
         for update;

        if found and v_existing_employee_id <> v_employee_id then
          raise exception 'IMPORT_EMPLOYEE_CODE_CONFLICT:%', v_row.source_row_number;
        end if;
      end if;

      if v_employee_account_id is null then
        select ea.id, ea.employee_id, ea.employee_code
          into v_employee_account_id, v_existing_employee_id, v_existing_code
          from public.employee_accounts ea
         where ea.employee_id = v_employee_id
           and ea.account_code = v_account_code
         order by ea.created_at
         limit 1
         for update;

        if found and v_existing_code is not null
           and v_employee_code is not null
           and v_existing_code <> v_employee_code then
          raise exception 'IMPORT_EMPLOYEE_ACCOUNT_CODE_CONFLICT:%', v_row.source_row_number;
        end if;
      end if;

      if v_employee_account_id is null then
        insert into public.employee_accounts(
          employee_id, account_code, employee_code, actual_job, region, department,
          actual_site, work_start_date, interruption_date, phone, address, raw_work_status
        )
        values (
          v_employee_id, v_account_code, v_employee_code,
          nullif(v_row.mapped_values->>'actual_job',''),
          nullif(v_row.mapped_values->>'region',''),
          nullif(v_row.mapped_values->>'department',''),
          nullif(v_row.mapped_values->>'actual_site',''),
          nullif(v_row.mapped_values->>'work_start_date','')::date,
          nullif(v_row.mapped_values->>'interruption_date','')::date,
          nullif(v_row.mapped_values->>'phone',''),
          nullif(v_row.mapped_values->>'address',''),
          nullif(v_row.mapped_values->>'work_status_raw','')
        )
        returning id into v_employee_account_id;
      else
        update public.employee_accounts
           set employee_code = coalesce(employee_code, v_employee_code),
               actual_job = coalesce(actual_job, nullif(v_row.mapped_values->>'actual_job','')),
               region = coalesce(region, nullif(v_row.mapped_values->>'region','')),
               department = coalesce(department, nullif(v_row.mapped_values->>'department','')),
               actual_site = coalesce(actual_site, nullif(v_row.mapped_values->>'actual_site','')),
               work_start_date = coalesce(work_start_date, nullif(v_row.mapped_values->>'work_start_date','')::date),
               interruption_date = coalesce(interruption_date, nullif(v_row.mapped_values->>'interruption_date','')::date),
               phone = coalesce(phone, nullif(v_row.mapped_values->>'phone','')),
               address = coalesce(address, nullif(v_row.mapped_values->>'address','')),
               raw_work_status = coalesce(raw_work_status, nullif(v_row.mapped_values->>'work_status_raw','')),
               updated_at = now()
         where id = v_employee_account_id;
      end if;
    end if;

    insert into public.source_records(
      import_batch_id, import_row_id, employee_id, account_code,
      source_definition_id, source_file_name, source_tab_name,
      source_row_number, raw_values
    )
    values (
      p_batch_id, v_row.id, v_employee_id, v_account_code,
      v_source.id, v_batch.file_name, v_source.tab_name,
      v_row.source_row_number, v_row.raw_values
    )
    returning id into v_source_record_id;

    for v_field in
      select key, value
        from jsonb_each(v_row.mapped_values)
       where value <> 'null'::jsonb
         and jsonb_typeof(value) not in ('object', 'array')
    loop
      v_field_key := case v_field.key
        when 'employee_name' then 'display_name'
        when 'work_status_raw' then 'raw_work_status'
        else v_field.key
      end;
      v_field_value := v_field.value;

      if v_field_value = '""'::jsonb
         or v_field_value = '"-"'::jsonb
         or v_field_value = '"—"'::jsonb
         or v_field_value = '"–"'::jsonb
         or v_field.key in (
           'resolved_account_code', 'company_name',
           'resignation_type', 'resignation_date', 'last_work_day',
           'insurance_supply_type', 'insurance_supply_date', 'insurance_status_raw'
         ) then
        continue;
      end if;

      v_scope_account := case
        when v_field.key in (
          'employee_code','actual_job','region','department','actual_site',
          'work_start_date','interruption_date','phone','address','work_status_raw'
        ) then v_employee_account_id
        else null
      end;

      v_current_observation_id := null;
      v_current_value := null;
      select o.id, o.value_json
        into v_current_observation_id, v_current_value
        from public.employee_field_observations o
       where o.employee_id = v_employee_id
         and o.field_key = v_field_key
         and o.employee_account_id is not distinct from v_scope_account
         and o.is_current
       limit 1
       for update;

      if v_current_observation_id is null then
        insert into public.employee_field_observations(
          employee_id, employee_account_id, field_key, value_json,
          source_record_id, review_status, is_current, reviewed_by, reviewed_at
        )
        values (
          v_employee_id, v_scope_account, v_field_key, v_field_value,
          v_source_record_id, 'approved', true, p_actor_label, now()
        );
      elsif v_current_value = v_field_value then
        insert into public.employee_field_observations(
          employee_id, employee_account_id, field_key, value_json,
          source_record_id, review_status, is_current, reviewed_by, reviewed_at
        )
        values (
          v_employee_id, v_scope_account, v_field_key, v_field_value,
          v_source_record_id, 'approved', false, p_actor_label, now()
        );
      else
        insert into public.employee_field_observations(
          employee_id, employee_account_id, field_key, value_json,
          source_record_id, review_status, is_current
        )
        values (
          v_employee_id, v_scope_account, v_field_key, v_field_value,
          v_source_record_id, 'pending', false
        )
        returning id into v_proposed_observation_id;

        insert into public.employee_contradictions(
          employee_id, employee_account_id, field_key,
          current_observation_id, proposed_observation_id, status
        )
        values (
          v_employee_id, v_scope_account, v_field_key,
          v_current_observation_id, v_proposed_observation_id, 'open'
        );
      end if;
    end loop;

    if v_source.source_kind = 'resignations' then
      insert into public.employee_resignations(
        employee_id, employee_account_id, exit_type, resignation_date,
        last_work_day, insurance_supply_type, insurance_supply_date,
        insurance_status_raw, source_record_id
      )
      values (
        v_employee_id, v_employee_account_id,
        nullif(v_row.mapped_values->>'resignation_type',''),
        nullif(v_row.mapped_values->>'resignation_date','')::date,
        nullif(v_row.mapped_values->>'last_work_day','')::date,
        nullif(v_row.mapped_values->>'insurance_supply_type',''),
        nullif(v_row.mapped_values->>'insurance_supply_date','')::date,
        nullif(v_row.mapped_values->>'insurance_status_raw',''),
        v_source_record_id
      );
      v_resignation_records := v_resignation_records + 1;
    end if;

    update public.import_rows
       set row_status = 'imported',
           identity_status = 'matched',
           resolved_employee_id = v_employee_id,
           resolution_method = coalesce(resolution_method, 'manual')
     where id = v_row.id;

    v_processed := v_processed + 1;
  end loop;

  select
    count(*) filter (where row_status = 'ready'),
    count(*) filter (where row_status = 'review'),
    count(*) filter (
      where row_status not in ('imported','blank','totals','rejected')
    )
    into v_ready, v_review, v_remaining
    from public.import_rows
   where batch_id = p_batch_id;

  update public.import_batches
     set status = case when v_remaining = 0 then 'completed' else 'awaiting_review' end,
         ready_rows = v_ready,
         review_rows = v_review,
         completed_at = case when v_remaining = 0 then now() else null end
   where id = p_batch_id;

  return jsonb_build_object(
    'batchId', p_batch_id,
    'processed', v_processed,
    'createdEmployees', v_created_employees,
    'resignationRecords', v_resignation_records,
    'remainingRows', v_remaining,
    'status', case when v_remaining = 0 then 'completed' else 'awaiting_review' end
  );
end;
$function$;

revoke all on function public.commit_import_batch(uuid, text) from public, anon, authenticated;
grant execute on function public.commit_import_batch(uuid, text) to service_role;
)
       )
     order by r.source_row_number
     for update
  loop
    v_national_id := nullif(btrim(v_row.mapped_values->>'national_id'), '');
    if v_national_id is null or v_national_id !~ '^[0-9]{14}$' then
      raise exception 'IMPORT_ROW_NATIONAL_ID_INVALID:%', v_row.source_row_number;
    end if;

    v_employee_name := nullif(btrim(v_row.mapped_values->>'employee_name'), '');
    if v_employee_name in ('-', '—', '–') then
      v_employee_name := null;
    end if;
    v_employee_code := nullif(btrim(v_row.mapped_values->>'employee_code'), '');

    if v_row.resolved_employee_id is not null then
      select e.id
        into v_employee_id
        from public.employees e
       where e.id = v_row.resolved_employee_id
         and e.national_id = v_national_id
       for update;
      if not found then
        raise exception 'IMPORT_ROW_IDENTITY_CHANGED:%', v_row.source_row_number;
      end if;
    else
      v_employee_id := null;
      insert into public.employees(national_id, display_name, identity_status)
      values (
        v_national_id,
        v_employee_name,
        case when v_source.source_kind = 'resignations' then 'pending' else 'verified' end
      )
      on conflict (national_id) where national_id is not null do nothing
      returning id into v_employee_id;

      if v_employee_id is null then
        select e.id
          into v_employee_id
          from public.employees e
         where e.national_id = v_national_id
         for update;
      else
        v_created_employees := v_created_employees + 1;
      end if;

      if v_source.source_kind <> 'resignations' then
        update public.employees
           set display_name = coalesce(display_name, v_employee_name),
               identity_status = case when identity_status = 'pending' then 'verified' else identity_status end,
               updated_at = now()
         where id = v_employee_id;
      else
        update public.employees
           set display_name = coalesce(display_name, v_employee_name),
               updated_at = now()
         where id = v_employee_id;
      end if;
    end if;

    update public.employees
       set display_name = coalesce(display_name, v_employee_name),
           identity_status = case
             when v_source.source_kind <> 'resignations' and identity_status = 'pending' then 'verified'
             else identity_status
           end,
           updated_at = now()
     where id = v_employee_id;

    v_employee_account_id := null;
    if v_account_code is not null then
      if v_employee_code is not null then
        select ea.id, ea.employee_id, ea.employee_code
          into v_employee_account_id, v_existing_employee_id, v_existing_code
          from public.employee_accounts ea
         where ea.account_code = v_account_code
           and ea.employee_code = v_employee_code
         for update;

        if found and v_existing_employee_id <> v_employee_id then
          raise exception 'IMPORT_EMPLOYEE_CODE_CONFLICT:%', v_row.source_row_number;
        end if;
      end if;

      if v_employee_account_id is null then
        select ea.id, ea.employee_id, ea.employee_code
          into v_employee_account_id, v_existing_employee_id, v_existing_code
          from public.employee_accounts ea
         where ea.employee_id = v_employee_id
           and ea.account_code = v_account_code
         order by ea.created_at
         limit 1
         for update;

        if found and v_existing_code is not null
           and v_employee_code is not null
           and v_existing_code <> v_employee_code then
          raise exception 'IMPORT_EMPLOYEE_ACCOUNT_CODE_CONFLICT:%', v_row.source_row_number;
        end if;
      end if;

      if v_employee_account_id is null then
        insert into public.employee_accounts(
          employee_id, account_code, employee_code, actual_job, region, department,
          actual_site, work_start_date, interruption_date, phone, address, raw_work_status
        )
        values (
          v_employee_id, v_account_code, v_employee_code,
          nullif(v_row.mapped_values->>'actual_job',''),
          nullif(v_row.mapped_values->>'region',''),
          nullif(v_row.mapped_values->>'department',''),
          nullif(v_row.mapped_values->>'actual_site',''),
          nullif(v_row.mapped_values->>'work_start_date','')::date,
          nullif(v_row.mapped_values->>'interruption_date','')::date,
          nullif(v_row.mapped_values->>'phone',''),
          nullif(v_row.mapped_values->>'address',''),
          nullif(v_row.mapped_values->>'work_status_raw','')
        )
        returning id into v_employee_account_id;
      else
        update public.employee_accounts
           set employee_code = coalesce(employee_code, v_employee_code),
               actual_job = coalesce(actual_job, nullif(v_row.mapped_values->>'actual_job','')),
               region = coalesce(region, nullif(v_row.mapped_values->>'region','')),
               department = coalesce(department, nullif(v_row.mapped_values->>'department','')),
               actual_site = coalesce(actual_site, nullif(v_row.mapped_values->>'actual_site','')),
               work_start_date = coalesce(work_start_date, nullif(v_row.mapped_values->>'work_start_date','')::date),
               interruption_date = coalesce(interruption_date, nullif(v_row.mapped_values->>'interruption_date','')::date),
               phone = coalesce(phone, nullif(v_row.mapped_values->>'phone','')),
               address = coalesce(address, nullif(v_row.mapped_values->>'address','')),
               raw_work_status = coalesce(raw_work_status, nullif(v_row.mapped_values->>'work_status_raw','')),
               updated_at = now()
         where id = v_employee_account_id;
      end if;
    end if;

    insert into public.source_records(
      import_batch_id, import_row_id, employee_id, account_code,
      source_definition_id, source_file_name, source_tab_name,
      source_row_number, raw_values
    )
    values (
      p_batch_id, v_row.id, v_employee_id, v_account_code,
      v_source.id, v_batch.file_name, v_source.tab_name,
      v_row.source_row_number, v_row.raw_values
    )
    returning id into v_source_record_id;

    for v_field in
      select key, value
        from jsonb_each(v_row.mapped_values)
       where value <> 'null'::jsonb
         and jsonb_typeof(value) not in ('object', 'array')
    loop
      v_field_key := case v_field.key
        when 'employee_name' then 'display_name'
        when 'work_status_raw' then 'raw_work_status'
        else v_field.key
      end;
      v_field_value := v_field.value;

      if v_field_value = '""'::jsonb
         or v_field_value = '"-"'::jsonb
         or v_field_value = '"—"'::jsonb
         or v_field_value = '"–"'::jsonb
         or v_field.key in (
           'resolved_account_code', 'company_name',
           'resignation_type', 'resignation_date', 'last_work_day',
           'insurance_supply_type', 'insurance_supply_date', 'insurance_status_raw'
         ) then
        continue;
      end if;

      v_scope_account := case
        when v_field.key in (
          'employee_code','actual_job','region','department','actual_site',
          'work_start_date','interruption_date','phone','address','work_status_raw'
        ) then v_employee_account_id
        else null
      end;

      v_current_observation_id := null;
      v_current_value := null;
      select o.id, o.value_json
        into v_current_observation_id, v_current_value
        from public.employee_field_observations o
       where o.employee_id = v_employee_id
         and o.field_key = v_field_key
         and o.employee_account_id is not distinct from v_scope_account
         and o.is_current
       limit 1
       for update;

      if v_current_observation_id is null then
        insert into public.employee_field_observations(
          employee_id, employee_account_id, field_key, value_json,
          source_record_id, review_status, is_current, reviewed_by, reviewed_at
        )
        values (
          v_employee_id, v_scope_account, v_field_key, v_field_value,
          v_source_record_id, 'approved', true, p_actor_label, now()
        );
      elsif v_current_value = v_field_value then
        insert into public.employee_field_observations(
          employee_id, employee_account_id, field_key, value_json,
          source_record_id, review_status, is_current, reviewed_by, reviewed_at
        )
        values (
          v_employee_id, v_scope_account, v_field_key, v_field_value,
          v_source_record_id, 'approved', false, p_actor_label, now()
        );
      else
        insert into public.employee_field_observations(
          employee_id, employee_account_id, field_key, value_json,
          source_record_id, review_status, is_current
        )
        values (
          v_employee_id, v_scope_account, v_field_key, v_field_value,
          v_source_record_id, 'pending', false
        )
        returning id into v_proposed_observation_id;

        insert into public.employee_contradictions(
          employee_id, employee_account_id, field_key,
          current_observation_id, proposed_observation_id, status
        )
        values (
          v_employee_id, v_scope_account, v_field_key,
          v_current_observation_id, v_proposed_observation_id, 'open'
        );
      end if;
    end loop;

    if v_source.source_kind = 'resignations' then
      insert into public.employee_resignations(
        employee_id, employee_account_id, exit_type, resignation_date,
        last_work_day, insurance_supply_type, insurance_supply_date,
        insurance_status_raw, source_record_id
      )
      values (
        v_employee_id, v_employee_account_id,
        nullif(v_row.mapped_values->>'resignation_type',''),
        nullif(v_row.mapped_values->>'resignation_date','')::date,
        nullif(v_row.mapped_values->>'last_work_day','')::date,
        nullif(v_row.mapped_values->>'insurance_supply_type',''),
        nullif(v_row.mapped_values->>'insurance_supply_date','')::date,
        nullif(v_row.mapped_values->>'insurance_status_raw',''),
        v_source_record_id
      );
      v_resignation_records := v_resignation_records + 1;
    end if;

    update public.import_rows
       set row_status = 'imported',
           identity_status = 'matched',
           resolved_employee_id = v_employee_id,
           resolution_method = coalesce(resolution_method, 'manual')
     where id = v_row.id;

    v_processed := v_processed + 1;
  end loop;

  select
    count(*) filter (where row_status = 'ready'),
    count(*) filter (where row_status = 'review'),
    count(*) filter (
      where row_status not in ('imported','blank','totals','rejected')
    )
    into v_ready, v_review, v_remaining
    from public.import_rows
   where batch_id = p_batch_id;

  update public.import_batches
     set status = case when v_remaining = 0 then 'completed' else 'awaiting_review' end,
         ready_rows = v_ready,
         review_rows = v_review,
         completed_at = case when v_remaining = 0 then now() else null end
   where id = p_batch_id;

  return jsonb_build_object(
    'batchId', p_batch_id,
    'processed', v_processed,
    'createdEmployees', v_created_employees,
    'resignationRecords', v_resignation_records,
    'remainingRows', v_remaining,
    'status', case when v_remaining = 0 then 'completed' else 'awaiting_review' end
  );
end;
$function$;

revoke all on function public.commit_import_batch(uuid, text) from public, anon, authenticated;
grant execute on function public.commit_import_batch(uuid, text) to service_role;


-- Restore the atomic identity-resolution RPC as part of the import workflow.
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
