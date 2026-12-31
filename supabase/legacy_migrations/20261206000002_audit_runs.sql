-- The forensic audit is computed once and stored, instead of being recomputed
-- every time the panel opens. A stored run is history: it is never recalculated
-- after the fact, and it records the inputs it was measured on (print date and
-- the row count of every source table) so any number can be traced back.

create table if not exists public.audit_runs (
  id uuid primary key default gen_random_uuid(),
  status text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed')),
  trigger text not null default 'manual',
  account text not null default 'ALL',
  -- What this run was measured against. Stays 'وارد التأمين' until a run is
  -- made from the real برنت التأمينات file; older runs keep their own label.
  source_label text not null default 'وارد التأمين',
  print_reference_date text,
  input_counts jsonb not null default '{}'::jsonb,
  summary jsonb,
  records_count integer,
  started_at timestamptz,
  finished_at timestamptz,
  duration_ms integer,
  error text,
  created_at timestamptz not null default now()
);

create index if not exists audit_runs_created_at_idx on public.audit_runs (created_at desc);

-- One open run at a time: a queued or running run blocks a second one, so two
-- imports can never start two audits on top of each other.
create unique index if not exists audit_runs_one_open_idx
  on public.audit_runs ((true))
  where status in ('queued', 'running');

create table if not exists public.audit_run_records (
  id bigserial primary key,
  run_id uuid not null references public.audit_runs (id) on delete cascade,
  national_id text,
  employee_code text,
  employee_name text,
  company_account text,
  final_status text,
  action_required text,
  job_conflict_status text,
  insurance_job_title text,
  actual_job_title text,
  name_confidence text,
  row jsonb not null
);

create index if not exists audit_run_records_run_idx on public.audit_run_records (run_id);
create index if not exists audit_run_records_status_idx on public.audit_run_records (run_id, final_status);
create index if not exists audit_run_records_account_idx on public.audit_run_records (run_id, company_account);
