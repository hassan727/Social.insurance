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
