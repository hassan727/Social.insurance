-- CRM operational engine: versioned workflows, work items, immutable activity, and explainable rules.
create table public.crm_workflows (
  workflow_id text not null,
  version integer not null check (version > 0),
  kind text not null check (kind in ('case','task')),
  title text not null,
  definition jsonb not null check (jsonb_typeof(definition) = 'object'),
  is_active boolean not null default true,
  effective_from timestamptz not null default now(),
  effective_to timestamptz,
  created_by_label text not null,
  created_at timestamptz not null default now(),
  primary key (workflow_id, version),
  check (effective_to is null or effective_to > effective_from)
);

create table public.crm_work_items (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('case','task')),
  workflow_id text not null,
  workflow_version integer not null,
  title text not null,
  description text,
  status text not null,
  priority text not null default 'normal' check (priority in ('low','normal','high','urgent')),
  employee_id uuid references public.employees(id),
  employee_account_id uuid references public.employee_accounts(id),
  assigned_to_label text,
  due_at timestamptz,
  created_by_label text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  closed_at timestamptz,
  foreign key (workflow_id, workflow_version)
    references public.crm_workflows(workflow_id, version),
  check (closed_at is null or closed_at >= created_at)
);
create index crm_work_items_queue_idx
  on public.crm_work_items(status, priority, due_at, created_at);
create index crm_work_items_employee_idx
  on public.crm_work_items(employee_id, employee_account_id, created_at desc);
create index crm_work_items_assignee_idx
  on public.crm_work_items(assigned_to_label, status, due_at);

create table public.crm_work_item_events (
  id uuid primary key default gen_random_uuid(),
  work_item_id uuid not null references public.crm_work_items(id) on delete restrict,
  event_type text not null check (event_type in (
    'created','status_changed','priority_changed','assigned','due_date_changed','note_added'
  )),
  from_value text,
  to_value text,
  reason text,
  actor_label text not null,
  occurred_at timestamptz not null default now()
);
create index crm_work_item_events_timeline_idx
  on public.crm_work_item_events(work_item_id, occurred_at desc);

create or replace function public.prevent_crm_work_item_event_mutation()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  raise exception 'CRM work item events are immutable';
end;
$$;
revoke all on function public.prevent_crm_work_item_event_mutation() from public, anon, authenticated;
create trigger crm_work_item_events_immutable
before update or delete on public.crm_work_item_events
for each row execute function public.prevent_crm_work_item_event_mutation();

create table public.crm_operational_rules (
  rule_id text not null,
  version integer not null check (version > 0),
  kind text not null check (kind in (
    'required_field_missing','conflicting_values','deadline_passed'
  )),
  title text not null,
  field_key text,
  config jsonb not null default '{}'::jsonb check (jsonb_typeof(config) = 'object'),
  suggested_action text not null,
  priority text not null default 'normal' check (priority in ('low','normal','high','urgent')),
  enabled boolean not null default true,
  effective_from timestamptz not null default now(),
  effective_to timestamptz,
  created_by_label text not null,
  created_at timestamptz not null default now(),
  primary key (rule_id, version),
  check (effective_to is null or effective_to > effective_from),
  check (kind = 'deadline_passed' or field_key is not null)
);
create index crm_operational_rules_active_idx
  on public.crm_operational_rules(enabled, effective_from, effective_to);

create table public.crm_rule_findings (
  id uuid primary key default gen_random_uuid(),
  rule_id text not null,
  rule_version integer not null,
  employee_id uuid references public.employees(id),
  employee_account_id uuid references public.employee_accounts(id),
  related_work_item_id uuid references public.crm_work_items(id) on delete set null,
  fingerprint text not null,
  status text not null default 'open'
    check (status in ('open','acknowledged','dismissed','resolved')),
  title text not null,
  explanation text not null,
  suggested_action text not null,
  priority text not null check (priority in ('low','normal','high','urgent')),
  evidence jsonb not null default '[]'::jsonb check (jsonb_typeof(evidence) = 'array'),
  detected_at timestamptz not null default now(),
  reviewed_by_label text,
  resolution_note text,
  resolved_at timestamptz,
  foreign key (rule_id, rule_version)
    references public.crm_operational_rules(rule_id, version),
  unique (rule_id, rule_version, fingerprint),
  check (
    (status in ('dismissed','resolved') and resolved_at is not null and reviewed_by_label is not null)
    or status in ('open','acknowledged')
  )
);
create index crm_rule_findings_queue_idx
  on public.crm_rule_findings(status, priority, detected_at desc);
create index crm_rule_findings_employee_idx
  on public.crm_rule_findings(employee_id, employee_account_id, detected_at desc);

alter table public.crm_workflows enable row level security;
alter table public.crm_work_items enable row level security;
alter table public.crm_work_item_events enable row level security;
alter table public.crm_operational_rules enable row level security;
alter table public.crm_rule_findings enable row level security;

revoke all on table public.crm_workflows, public.crm_work_items,
  public.crm_work_item_events, public.crm_operational_rules,
  public.crm_rule_findings from anon, authenticated;
grant all on table public.crm_workflows, public.crm_work_items,
  public.crm_work_item_events, public.crm_operational_rules,
  public.crm_rule_findings to service_role;
