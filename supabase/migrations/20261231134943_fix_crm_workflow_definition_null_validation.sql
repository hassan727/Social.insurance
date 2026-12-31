
create or replace function public.crm_publish_workflow_version(
  p_workflow_id text,
  p_kind text,
  p_title text,
  p_definition jsonb,
  p_actor_label text
)
returns table (workflow_id text, version integer, kind text, is_active boolean)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_version integer;
  v_actor text;
begin
  v_actor := btrim(coalesce(p_actor_label, ''));
  if v_actor = '' then raise exception 'ACTOR_LABEL_REQUIRED'; end if;
  if btrim(coalesce(p_workflow_id, '')) = '' then raise exception 'WORKFLOW_ID_REQUIRED'; end if;
  if btrim(coalesce(p_title, '')) = '' then raise exception 'WORKFLOW_TITLE_REQUIRED'; end if;
  if p_kind is null or p_kind not in ('case','task') then raise exception 'WORKFLOW_KIND_INVALID'; end if;
  if jsonb_typeof(p_definition) is distinct from 'object'
     or jsonb_typeof(p_definition -> 'statuses') is distinct from 'array'
     or jsonb_typeof(p_definition -> 'terminalStatuses') is distinct from 'array'
     or jsonb_typeof(p_definition -> 'transitions') is distinct from 'object'
     or jsonb_typeof(p_definition -> 'reasonRequiredFor') is distinct from 'array'
     or coalesce(p_definition ->> 'initialStatus','') = '' then
    raise exception 'WORKFLOW_DEFINITION_INVALID';
  end if;
  perform pg_advisory_xact_lock(hashtext(p_workflow_id));
  select coalesce(max(w.version),0) + 1 into v_version
  from public.crm_workflows w where w.workflow_id = p_workflow_id;
  update public.crm_workflows
  set is_active = false, effective_to = now()
  where workflow_id = p_workflow_id and is_active;
  insert into public.crm_workflows(
    workflow_id,version,kind,title,definition,is_active,effective_from,created_by_label
  ) values (
    p_workflow_id,v_version,p_kind,btrim(p_title),p_definition,true,now(),v_actor
  );
  return query select p_workflow_id,v_version,p_kind,true;
end;
$$;
revoke all on function public.crm_publish_workflow_version(text,text,text,jsonb,text)
  from public, anon, authenticated;
grant execute on function public.crm_publish_workflow_version(text,text,text,jsonb,text)
  to service_role;
