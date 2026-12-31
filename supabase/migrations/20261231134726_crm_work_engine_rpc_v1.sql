
create or replace function public.crm_create_work_item(
  p_kind text,
  p_workflow_id text,
  p_workflow_version integer,
  p_title text,
  p_priority text,
  p_created_by_label text,
  p_description text default null,
  p_employee_id uuid default null,
  p_employee_account_id uuid default null,
  p_assigned_to_label text default null,
  p_due_at timestamptz default null
)
returns table (work_item_id uuid, status text)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_workflow public.crm_workflows%rowtype;
  v_initial_status text;
  v_item_id uuid;
  v_actor text;
begin
  v_actor := btrim(coalesce(p_created_by_label, ''));
  if v_actor = '' then raise exception 'ACTOR_LABEL_REQUIRED'; end if;
  if btrim(coalesce(p_title, '')) = '' then raise exception 'WORK_ITEM_TITLE_REQUIRED'; end if;
  select * into v_workflow from public.crm_workflows w
  where w.workflow_id = p_workflow_id and w.version = p_workflow_version
    and w.kind = p_kind and w.is_active and w.effective_from <= now()
    and (w.effective_to is null or w.effective_to > now());
  if not found then raise exception 'WORKFLOW_NOT_ACTIVE'; end if;
  v_initial_status := v_workflow.definition ->> 'initialStatus';
  if v_initial_status is null or v_initial_status = '' then
    raise exception 'WORKFLOW_INITIAL_STATUS_REQUIRED';
  end if;
  insert into public.crm_work_items (
    kind, workflow_id, workflow_version, title, description, status, priority,
    employee_id, employee_account_id, assigned_to_label, due_at, created_by_label
  ) values (
    p_kind, p_workflow_id, p_workflow_version, btrim(p_title), p_description,
    v_initial_status, coalesce(p_priority, 'normal'), p_employee_id,
    p_employee_account_id, nullif(btrim(coalesce(p_assigned_to_label, '')), ''),
    p_due_at, v_actor
  ) returning id into v_item_id;
  insert into public.crm_work_item_events(work_item_id,event_type,to_value,actor_label)
  values (v_item_id,'created',v_initial_status,v_actor);
  return query select v_item_id,v_initial_status;
end;
$$;

create or replace function public.crm_transition_work_item(
  p_work_item_id uuid, p_next_status text, p_actor_label text, p_reason text default null
)
returns table (work_item_id uuid, status text, updated_at timestamptz, event_id uuid)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_item public.crm_work_items%rowtype;
  v_workflow public.crm_workflows%rowtype;
  v_actor text;
  v_reason text;
  v_is_terminal boolean;
  v_event_id uuid;
  v_updated_at timestamptz;
begin
  v_actor := btrim(coalesce(p_actor_label, ''));
  v_reason := btrim(coalesce(p_reason, ''));
  if v_actor = '' then raise exception 'ACTOR_LABEL_REQUIRED'; end if;
  if btrim(coalesce(p_next_status, '')) = '' then raise exception 'NEXT_STATUS_REQUIRED'; end if;
  select * into v_item from public.crm_work_items i
  where i.id = p_work_item_id for update;
  if not found then raise exception 'WORK_ITEM_NOT_FOUND'; end if;
  select * into v_workflow from public.crm_workflows w
  where w.workflow_id = v_item.workflow_id and w.version = v_item.workflow_version;
  if not found then raise exception 'WORKFLOW_VERSION_NOT_FOUND'; end if;
  if coalesce(v_workflow.definition -> 'terminalStatuses','[]'::jsonb) ? v_item.status then
    raise exception 'WORKFLOW_ALREADY_TERMINAL';
  end if;
  if v_item.status = p_next_status then raise exception 'STATUS_UNCHANGED'; end if;
  if not (coalesce(v_workflow.definition -> 'transitions' -> v_item.status,'[]'::jsonb) ? p_next_status) then
    raise exception 'TRANSITION_NOT_ALLOWED';
  end if;
  if coalesce(v_workflow.definition -> 'reasonRequiredFor','[]'::jsonb) ? p_next_status
     and v_reason = '' then raise exception 'TRANSITION_REASON_REQUIRED'; end if;
  v_is_terminal := coalesce(v_workflow.definition -> 'terminalStatuses','[]'::jsonb) ? p_next_status;
  update public.crm_work_items as wi set status=p_next_status, updated_at=now(),
    closed_at=case when v_is_terminal then now() else null end
  where wi.id=p_work_item_id returning wi.updated_at into v_updated_at;
  insert into public.crm_work_item_events(work_item_id,event_type,from_value,to_value,reason,actor_label)
  values (p_work_item_id,'status_changed',v_item.status,p_next_status,nullif(v_reason,''),v_actor)
  returning id into v_event_id;
  return query select p_work_item_id,p_next_status,v_updated_at,v_event_id;
end;
$$;

revoke all on function public.crm_create_work_item(text,text,integer,text,text,text,text,uuid,uuid,text,timestamptz)
  from public, anon, authenticated;
revoke all on function public.crm_transition_work_item(uuid,text,text,text)
  from public, anon, authenticated;
grant execute on function public.crm_create_work_item(text,text,integer,text,text,text,text,uuid,uuid,text,timestamptz)
  to service_role;
grant execute on function public.crm_transition_work_item(uuid,text,text,text)
  to service_role;
