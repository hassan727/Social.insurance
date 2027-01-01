-- Canonical first-pass application schema for the rebuild branch.
-- Not a timestamped Supabase migration yet; generate that with the Supabase CLI before promotion.
-- All application tables are RLS-enabled and directly inaccessible to anon/authenticated.

create table public.company_accounts (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null,
  category text not null check (category in ('company','special')),
  aliases text[] not null default '{}',
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

insert into public.company_accounts (code, name, category, aliases) values
  ('EG','شركة غاز مصر','company',array['E.G','e.g','eg','غاز مصر','مصر للغاز','EGYPT GAS']),
  ('MG','شركة مودرن جاس','company',array['M.G','m.g','mg','مودرن','مودرن جاس','modern gas']),
  ('GASCO','GASCO','company',array['gasco']),
  ('DMC','DMC','company',array['dmc']),
  ('UNK','مجهول الحساب','special',array['unknown','غير محدد','مجهول']),
  ('INT','عملية داخل المؤسسة العربية','special',array['intern','عملية داخل المؤسسة العربية']),
  ('D05','عمالة الـ5% (ذوي الهمم)','special',array['0.05','005','5%']);

create table public.source_definitions (
  id text primary key,
  company_code text not null,
  spreadsheet_key text not null,
  tab_name text not null,
  source_kind text not null,
  authority text not null check (authority in ('primary','supporting','incomplete','excluded')),
  is_enabled boolean not null default true,
  description text not null default '',
  field_schema jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  check (authority <> 'excluded' or is_enabled = false)
);

insert into public.source_definitions
  (id,company_code,spreadsheet_key,tab_name,source_kind,authority,is_enabled,description)
values
  ('eg.database','EG','egypt_gas','Database','employee_master','primary',true,'السجل الأساسي لموظفي غاز مصر'),
  ('eg.archives','EG','egypt_gas','Archives','documents','supporting',true,'جرد المستندات'),
  ('eg.new','EG','egypt_gas','New','new_hires','supporting',true,'بيانات الموظفين الجدد'),
  ('eg.res','EG','egypt_gas','RES.','resignations','supporting',true,'سجلات الاستقالة وآخر يوم عمل'),
  ('eg.requests','EG','egypt_gas','Requests','requests','supporting',true,'طلبات الموظفين'),
  ('eg.hr-letter','EG','egypt_gas','HR Letter','hr_letter','supporting',true,'بيانات خطاب الموارد البشرية'),
  ('eg.social-insurance','EG','egypt_gas','Social.insurance','insurance_current','primary',true,'المصدر المعتمد للحالة والوظيفة التأمينية'),
  ('eg.medical','EG','egypt_gas','Medical','medical','supporting',true,'بيانات 111 والبطاقة العلاجية'),
  ('eg.bank-accounts','EG','egypt_gas','Bank ACC.','bank_accounts','supporting',true,'وسائل تحويل المرتب'),
  ('eg.deductions','EG','egypt_gas','Deductions','deductions','supporting',true,'الاستقطاعات'),
  ('eg.insurance-work','EG','egypt_gas','شغل تامينات','insurance_work','supporting',true,'متابعة شغل التأمينات'),
  ('eg.contradictions','EG','egypt_gas','شيت المنقاضات','contradictions','supporting',true,'قائمة المناقضات'),
  ('eg.incoming-insurance-excluded','EG','egypt_gas','ارقام وارد التامين','insurance_invoice','excluded',false,'مستبعد بقرار 30-12-2026'),
  ('mg.database','MG','modern_gas','Database','employee_master','primary',true,'السجل الأساسي لموظفي مودرن جاس'),
  ('mg.new','MG','modern_gas','New','new_hires','supporting',true,'بيانات الموظفين الجدد في ملف مودرن جاس'),
  ('mg.archives','MG','modern_gas','Archives','documents','supporting',true,'جرد مستندات مودرن جاس'),
  ('mg.res','MG','modern_gas','RES.','resignations','supporting',true,'سجلات الخروج والاستقالة'),
  ('mg.social-insurance','MG','modern_gas','Social.insurance','insurance_current','incomplete',false,'تاب غير مكتمل ولا يعتمد كمصدر تأميني كامل'),
  ('mg.requests','MG','modern_gas','Requests','requests','supporting',true,'طلبات الموظفين'),
  ('mg.medical','MG','modern_gas','Medical','medical','supporting',true,'بيانات طبية مودرن جاس'),
  ('mg.deductions','MG','modern_gas','Deductions','deductions','supporting',true,'استقطاعات مودرن جاس'),
  ('mg.hr-letter','MG','modern_gas','HR Letter','hr_letter','supporting',true,'خطاب الموارد البشرية'),
  ('mg.received','MG','modern_gas','Received','documents','incomplete',false,'هيدر فقط بلا بيانات'),
  ('eg.monthly-payroll','EG','uploaded_files','Payroll files','payroll','primary',true,'ملفات مرتبات غاز مصر'),
  ('mg.monthly-payroll','MG','uploaded_files','Payroll files','payroll','primary',true,'ملفات مرتبات مودرن جاس'),
  ('eg.monthly-insurance-invoices','EG','uploaded_files','Insurance invoices','insurance_invoice','supporting',true,'فواتير تأمينات تاريخية'),
  ('bank.adib','BANK','bank','adib','bank_master','supporting',true,'بيانات حسابات البنك');



create table public.employees (
  id uuid primary key default gen_random_uuid(),
  national_id text,
  display_name text,
  identity_status text not null default 'pending'
    check (identity_status in ('pending','verified','review')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (national_id is null or national_id ~ '^[0-9]{14}$')
);
create unique index employees_national_id_unique
  on public.employees(national_id) where national_id is not null;

create table public.employee_accounts (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id),
  account_code text not null references public.company_accounts(code),
  employee_code text,
  actual_job text,
  region text,
  department text,
  actual_site text,
  work_start_date date,
  interruption_date date,
  phone text,
  address text,
  raw_work_status text,
  salary_classification text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (salary_classification is null or salary_classification in ('Salary 8','Salary 9'))
);
create unique index employee_accounts_code_unique
  on public.employee_accounts(account_code, employee_code)
  where employee_code is not null and btrim(employee_code) <> '';
create index employee_accounts_employee_idx on public.employee_accounts(employee_id);

create table public.import_batches (
  id uuid primary key default gen_random_uuid(),
  source_definition_id text not null references public.source_definitions(id),
  file_name text not null,
  file_sha256 text,
  period_start date,
  period_end date,
  status text not null default 'uploaded'
    check (status in ('uploaded','parsing','preview','awaiting_review','approved','completed','failed','cancelled')),
  total_rows integer not null default 0 check (total_rows >= 0),
  ready_rows integer not null default 0 check (ready_rows >= 0),
  review_rows integer not null default 0 check (review_rows >= 0),
  rejected_rows integer not null default 0 check (rejected_rows >= 0),
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  unique (source_definition_id, file_sha256)
);

create table public.import_rows (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid not null references public.import_batches(id) on delete cascade,
  source_row_number integer not null check (source_row_number > 0),
  raw_values jsonb not null,
  mapped_values jsonb not null default '{}'::jsonb,
  row_status text not null default 'pending'
    check (row_status in ('pending','ready','review','blank','totals','rejected','approved','imported')),
  identity_status text not null default 'pending'
    check (identity_status in ('pending','matched','new_person','review')),
  identity_reason text,
  candidate_employee_ids uuid[] not null default '{}',
  reasons text[] not null default '{}',
  resolved_employee_id uuid references public.employees(id),
  resolution_method text check (resolution_method in ('national_id','account_and_code','manual')),
  created_at timestamptz not null default now(),
  unique (batch_id, source_row_number)
);

create table public.source_records (
  id uuid primary key default gen_random_uuid(),
  import_batch_id uuid not null references public.import_batches(id),
  import_row_id uuid not null unique references public.import_rows(id),
  employee_id uuid references public.employees(id),
  account_code text references public.company_accounts(code),
  source_definition_id text not null references public.source_definitions(id),
  source_file_name text not null,
  source_tab_name text not null,
  source_row_number integer not null check (source_row_number > 0),
  raw_values jsonb not null,
  accepted_at timestamptz not null default now()
);
create index source_records_employee_idx on public.source_records(employee_id);

create table public.employee_field_observations (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id),
  employee_account_id uuid references public.employee_accounts(id),
  field_key text not null,
  value_json jsonb,
  source_record_id uuid not null references public.source_records(id),
  review_status text not null default 'pending'
    check (review_status in ('pending','approved','rejected')),
  is_current boolean not null default false,
  reviewed_by text,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  check (not is_current or review_status = 'approved')
);
create unique index employee_field_observations_current_global
  on public.employee_field_observations(employee_id, field_key)
  where is_current and employee_account_id is null;
create unique index employee_field_observations_current_account
  on public.employee_field_observations(employee_id, employee_account_id, field_key)
  where is_current and employee_account_id is not null;
create index employee_field_observations_lookup_idx
  on public.employee_field_observations(employee_id, field_key, created_at desc);

create table public.employee_contradictions (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid references public.employees(id),
  employee_account_id uuid references public.employee_accounts(id),
  field_key text not null,
  current_observation_id uuid references public.employee_field_observations(id),
  proposed_observation_id uuid references public.employee_field_observations(id),
  status text not null default 'open' check (status in ('open','resolved','dismissed')),
  resolution_observation_id uuid references public.employee_field_observations(id),
  resolution_note text,
  reviewed_by text,
  resolved_at timestamptz,
  created_at timestamptz not null default now()
);
create index employee_contradictions_open_idx on public.employee_contradictions(status, created_at desc);

create table public.employee_documents (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id),
  employee_account_id uuid references public.employee_accounts(id),
  document_type text not null,
  document_status text,
  received_date date,
  issued_date date,
  expires_date date,
  storage_path text,
  source_record_id uuid references public.source_records(id),
  notes text,
  created_at timestamptz not null default now()
);

create table public.employee_resignations (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id),
  employee_account_id uuid references public.employee_accounts(id),
  exit_type text,
  resignation_date date,
  last_work_day date,
  insurance_supply_type text,
  insurance_supply_date date,
  insurance_status_raw text,
  source_record_id uuid references public.source_records(id),
  created_at timestamptz not null default now()
);

create table public.payroll_entries (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid references public.employees(id),
  employee_account_id uuid references public.employee_accounts(id),
  account_code text not null references public.company_accounts(code),
  payroll_month date not null,
  net_transfer numeric(14,2),
  salary_classification text,
  payment_channels jsonb not null default '{}'::jsonb,
  raw_values jsonb not null,
  source_record_id uuid not null references public.source_records(id),
  created_at timestamptz not null default now(),
  unique (source_record_id)
);
create index payroll_entries_employee_month_idx
  on public.payroll_entries(employee_id, payroll_month desc);

create table public.insurance_invoice_entries (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid references public.employees(id),
  employee_account_id uuid references public.employee_accounts(id),
  account_code text not null references public.company_accounts(code),
  invoice_month date not null,
  insurance_number text,
  insured_wage numeric(14,2),
  total_amount numeric(14,2),
  employee_contribution numeric(14,2),
  employer_contribution numeric(14,2),
  raw_values jsonb not null,
  source_record_id uuid not null references public.source_records(id),
  created_at timestamptz not null default now(),
  unique (source_record_id)
);

create table public.employee_insurance_records (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid references public.employees(id),
  employee_account_id uuid references public.employee_accounts(id),
  account_code text not null references public.company_accounts(code),
  insurance_status_raw text,
  insurance_number text,
  insured_wage numeric(14,2),
  insured_job text,
  insurance_start_date date,
  supply_method text,
  crm text,
  record_date date,
  notes text,
  source_record_id uuid not null unique references public.source_records(id),
  created_at timestamptz not null default now()
);
create index employee_insurance_records_employee_idx
  on public.employee_insurance_records(employee_id, record_date desc);

create table public.employee_bank_accounts (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid references public.employees(id),
  employee_account_id uuid references public.employee_accounts(id),
  bank_code text not null,
  account_opening_date date,
  customer_name_en text,
  customer_name_ar text,
  iban text,
  rim text,
  bank_account_number text,
  mobile text,
  company_name text,
  source_record_id uuid not null unique references public.source_records(id),
  created_at timestamptz not null default now()
);
create index employee_bank_accounts_employee_idx on public.employee_bank_accounts(employee_id);

create table public.insurance_form_movements (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id),
  employee_account_id uuid references public.employee_accounts(id),
  form_type text not null check (form_type in ('S1','S6')),
  required_date date,
  submitted_date date,
  movement_status text not null default 'needs_review'
    check (movement_status in ('needs_review','not_submitted','submitted','cancelled')),
  exit_reason text,
  notes text,
  source_record_id uuid references public.source_records(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index insurance_form_movements_employee_idx
  on public.insurance_form_movements(employee_id, required_date desc);

create table public.medical_records (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid references public.employees(id),
  employee_account_id uuid references public.employee_accounts(id),
  form_111 text,
  medical_card text,
  received_date date,
  issue_date date,
  renewal_1 date,
  renewal_2 date,
  private_medical text,
  batch_label text,
  sent_date date,
  notes text,
  source_record_id uuid references public.source_records(id),
  created_at timestamptz not null default now()
);

create table public.employee_requests (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid references public.employees(id),
  employee_account_id uuid references public.employee_accounts(id),
  request_type text,
  request_status text,
  request_date date,
  received_by text,
  notes text,
  source_record_id uuid references public.source_records(id),
  created_at timestamptz not null default now()
);

create table public.employee_deductions (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid references public.employees(id),
  employee_account_id uuid references public.employee_accounts(id),
  deduction_type text not null,
  amount numeric(14,2),
  beneficiary text,
  source_record_id uuid references public.source_records(id),
  created_at timestamptz not null default now()
);

create table public.employee_notes (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id),
  employee_account_id uuid references public.employee_accounts(id),
  note_type text not null default 'general',
  body text not null,
  status text not null default 'open' check (status in ('open','resolved','dismissed')),
  created_by_label text,
  resolved_by_label text,
  resolved_at timestamptz,
  source_record_id uuid references public.source_records(id),
  created_at timestamptz not null default now()
);

-- Cover every single-column foreign key for efficient joins and deletes.
create index if not exists employee_bank_accounts_employee_account_idx on public.employee_bank_accounts(employee_account_id);
create index if not exists employee_contradictions_current_observation_idx on public.employee_contradictions(current_observation_id);
create index if not exists employee_contradictions_employee_account_idx on public.employee_contradictions(employee_account_id);
create index if not exists employee_contradictions_employee_idx on public.employee_contradictions(employee_id);
create index if not exists employee_contradictions_proposed_observation_idx on public.employee_contradictions(proposed_observation_id);
create index if not exists employee_contradictions_resolution_observation_idx on public.employee_contradictions(resolution_observation_id);
create index if not exists employee_deductions_employee_account_idx on public.employee_deductions(employee_account_id);
create index if not exists employee_deductions_employee_idx on public.employee_deductions(employee_id);
create index if not exists employee_deductions_source_record_idx on public.employee_deductions(source_record_id);
create index if not exists employee_documents_employee_account_idx on public.employee_documents(employee_account_id);
create index if not exists employee_documents_employee_idx on public.employee_documents(employee_id);
create index if not exists employee_documents_source_record_idx on public.employee_documents(source_record_id);
create index if not exists employee_field_observations_employee_account_idx on public.employee_field_observations(employee_account_id);
create index if not exists employee_field_observations_source_record_idx on public.employee_field_observations(source_record_id);
create index if not exists employee_insurance_records_account_idx on public.employee_insurance_records(account_code);
create index if not exists employee_insurance_records_employee_account_idx on public.employee_insurance_records(employee_account_id);
create index if not exists employee_notes_employee_account_idx on public.employee_notes(employee_account_id);
create index if not exists employee_notes_employee_idx on public.employee_notes(employee_id);
create index if not exists employee_notes_source_record_idx on public.employee_notes(source_record_id);
create index if not exists employee_requests_employee_account_idx on public.employee_requests(employee_account_id);
create index if not exists employee_requests_employee_idx on public.employee_requests(employee_id);
create index if not exists employee_requests_source_record_idx on public.employee_requests(source_record_id);
create index if not exists employee_resignations_employee_account_idx on public.employee_resignations(employee_account_id);
create index if not exists employee_resignations_employee_idx on public.employee_resignations(employee_id);
create index if not exists employee_resignations_source_record_idx on public.employee_resignations(source_record_id);
create index if not exists import_rows_resolved_employee_idx on public.import_rows(resolved_employee_id);
create index if not exists insurance_form_movements_employee_account_idx on public.insurance_form_movements(employee_account_id);
create index if not exists insurance_form_movements_source_record_idx on public.insurance_form_movements(source_record_id);
create index if not exists insurance_invoice_entries_account_idx on public.insurance_invoice_entries(account_code);
create index if not exists insurance_invoice_entries_employee_account_idx on public.insurance_invoice_entries(employee_account_id);
create index if not exists insurance_invoice_entries_employee_idx on public.insurance_invoice_entries(employee_id);
create index if not exists medical_records_employee_account_idx on public.medical_records(employee_account_id);
create index if not exists medical_records_employee_idx on public.medical_records(employee_id);
create index if not exists medical_records_source_record_idx on public.medical_records(source_record_id);
create index if not exists payroll_entries_account_idx on public.payroll_entries(account_code);
create index if not exists payroll_entries_employee_account_idx on public.payroll_entries(employee_account_id);
create index if not exists source_records_account_idx on public.source_records(account_code);
create index if not exists source_records_import_batch_idx on public.source_records(import_batch_id);
create index if not exists source_records_source_definition_idx on public.source_records(source_definition_id);

-- Defense in depth: no direct browser-role table access. Server-only service role is required.
do $$
declare t record;
begin
  for t in
    select tablename from pg_tables where schemaname = 'public'
      and tablename in (
        'company_accounts','source_definitions','employees','employee_accounts',
        'import_batches','import_rows','source_records','employee_field_observations',
        'employee_contradictions','employee_documents','employee_resignations',
        'payroll_entries','insurance_invoice_entries','employee_insurance_records',
        'employee_bank_accounts','insurance_form_movements','medical_records',
        'employee_requests','employee_deductions','employee_notes'
      )
  loop
    execute format('alter table public.%I enable row level security', t.tablename);
    execute format('revoke all on table public.%I from anon, authenticated', t.tablename);
    execute format('grant all on table public.%I to service_role', t.tablename);
  end loop;
end $$;

revoke all on all sequences in schema public from anon, authenticated;
grant usage, select, update on all sequences in schema public to service_role;

alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public grant all on tables to service_role;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public grant usage, select, update on sequences to service_role;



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
  if p_file_sha256 !~ '^[a-fA-F0-9]{64}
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



create or replace function public.crm_publish_workflow_version(
  p_workflow_id text, p_kind text, p_title text, p_definition jsonb, p_actor_label text
)
returns table (workflow_id text, version integer, kind text, is_active boolean)
language plpgsql
security invoker
set search_path = ''
as $$
declare v_version integer; v_actor text;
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
  from public.crm_workflows as w where w.workflow_id = p_workflow_id;
  update public.crm_workflows as w
  set is_active = false, effective_to = now()
  where w.workflow_id = p_workflow_id and w.is_active;
  insert into public.crm_workflows(
    workflow_id,version,kind,title,definition,is_active,effective_from,created_by_label
  ) values (p_workflow_id,v_version,p_kind,btrim(p_title),p_definition,true,now(),v_actor);
  return query select p_workflow_id,v_version,p_kind,true;
end;
$$;
revoke all on function public.crm_publish_workflow_version(text,text,text,jsonb,text)
  from public, anon, authenticated;
grant execute on function public.crm_publish_workflow_version(text,text,text,jsonb,text)
  to service_role;



select * from public.crm_publish_workflow_version(
  'general_case','case','متابعة حالة عامة',
  '{
    "initialStatus":"open",
    "statuses":[
      {"key":"open","label":"مفتوح"},
      {"key":"in_progress","label":"قيد التنفيذ"},
      {"key":"waiting","label":"بانتظار إجراء"},
      {"key":"resolved","label":"تم الحل","terminal":true},
      {"key":"dismissed","label":"مستبعد","terminal":true}
    ],
    "terminalStatuses":["resolved","dismissed"],
    "transitions":{
      "open":["in_progress","waiting","dismissed"],
      "in_progress":["waiting","resolved","dismissed"],
      "waiting":["in_progress","resolved","dismissed"]
    },
    "reasonRequiredFor":["resolved","dismissed"]
  }'::jsonb,'system bootstrap'
);
select * from public.crm_publish_workflow_version(
  'general_task','task','متابعة مهمة عامة',
  '{
    "initialStatus":"todo",
    "statuses":[
      {"key":"todo","label":"مطلوب"},
      {"key":"in_progress","label":"قيد التنفيذ"},
      {"key":"waiting","label":"بانتظار"},
      {"key":"completed","label":"مكتمل","terminal":true},
      {"key":"cancelled","label":"ملغي","terminal":true}
    ],
    "terminalStatuses":["completed","cancelled"],
    "transitions":{
      "todo":["in_progress","waiting","cancelled"],
      "in_progress":["waiting","completed","cancelled"],
      "waiting":["in_progress","completed","cancelled"]
    },
    "reasonRequiredFor":["completed","cancelled"]
  }'::jsonb,'system bootstrap'
);
 then raise exception 'INVALID_FILE_HASH'; end if;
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
      or (item.value ->> 'sourceRowNumber') !~ '^[1-9][0-9]*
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



create or replace function public.crm_publish_workflow_version(
  p_workflow_id text, p_kind text, p_title text, p_definition jsonb, p_actor_label text
)
returns table (workflow_id text, version integer, kind text, is_active boolean)
language plpgsql
security invoker
set search_path = ''
as $$
declare v_version integer; v_actor text;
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
  from public.crm_workflows as w where w.workflow_id = p_workflow_id;
  update public.crm_workflows as w
  set is_active = false, effective_to = now()
  where w.workflow_id = p_workflow_id and w.is_active;
  insert into public.crm_workflows(
    workflow_id,version,kind,title,definition,is_active,effective_from,created_by_label
  ) values (p_workflow_id,v_version,p_kind,btrim(p_title),p_definition,true,now(),v_actor);
  return query select p_workflow_id,v_version,p_kind,true;
end;
$$;
revoke all on function public.crm_publish_workflow_version(text,text,text,jsonb,text)
  from public, anon, authenticated;
grant execute on function public.crm_publish_workflow_version(text,text,text,jsonb,text)
  to service_role;



select * from public.crm_publish_workflow_version(
  'general_case','case','متابعة حالة عامة',
  '{
    "initialStatus":"open",
    "statuses":[
      {"key":"open","label":"مفتوح"},
      {"key":"in_progress","label":"قيد التنفيذ"},
      {"key":"waiting","label":"بانتظار إجراء"},
      {"key":"resolved","label":"تم الحل","terminal":true},
      {"key":"dismissed","label":"مستبعد","terminal":true}
    ],
    "terminalStatuses":["resolved","dismissed"],
    "transitions":{
      "open":["in_progress","waiting","dismissed"],
      "in_progress":["waiting","resolved","dismissed"],
      "waiting":["in_progress","resolved","dismissed"]
    },
    "reasonRequiredFor":["resolved","dismissed"]
  }'::jsonb,'system bootstrap'
);
select * from public.crm_publish_workflow_version(
  'general_task','task','متابعة مهمة عامة',
  '{
    "initialStatus":"todo",
    "statuses":[
      {"key":"todo","label":"مطلوب"},
      {"key":"in_progress","label":"قيد التنفيذ"},
      {"key":"waiting","label":"بانتظار"},
      {"key":"completed","label":"مكتمل","terminal":true},
      {"key":"cancelled","label":"ملغي","terminal":true}
    ],
    "terminalStatuses":["completed","cancelled"],
    "transitions":{
      "todo":["in_progress","waiting","cancelled"],
      "in_progress":["waiting","completed","cancelled"],
      "waiting":["in_progress","completed","cancelled"]
    },
    "reasonRequiredFor":["completed","cancelled"]
  }'::jsonb,'system bootstrap'
);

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

  insert into public.import_batches (
    source_definition_id, file_name, file_sha256, period_start, period_end,
    status, total_rows, ready_rows, review_rows, rejected_rows
  ) values (
    p_source_definition_id, p_file_name, lower(p_file_sha256), p_period_start, p_period_end,
    'preview', v_row_count, v_ready_count, v_review_count, 0
  )
  on conflict (source_definition_id, file_sha256) do nothing
  returning id into v_batch_id;

  if v_batch_id is null then
    select b.id into v_batch_id
      from public.import_batches b
     where b.source_definition_id = p_source_definition_id
       and b.file_sha256 = lower(p_file_sha256);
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



create or replace function public.crm_publish_workflow_version(
  p_workflow_id text, p_kind text, p_title text, p_definition jsonb, p_actor_label text
)
returns table (workflow_id text, version integer, kind text, is_active boolean)
language plpgsql
security invoker
set search_path = ''
as $$
declare v_version integer; v_actor text;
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
  from public.crm_workflows as w where w.workflow_id = p_workflow_id;
  update public.crm_workflows as w
  set is_active = false, effective_to = now()
  where w.workflow_id = p_workflow_id and w.is_active;
  insert into public.crm_workflows(
    workflow_id,version,kind,title,definition,is_active,effective_from,created_by_label
  ) values (p_workflow_id,v_version,p_kind,btrim(p_title),p_definition,true,now(),v_actor);
  return query select p_workflow_id,v_version,p_kind,true;
end;
$$;
revoke all on function public.crm_publish_workflow_version(text,text,text,jsonb,text)
  from public, anon, authenticated;
grant execute on function public.crm_publish_workflow_version(text,text,text,jsonb,text)
  to service_role;



select * from public.crm_publish_workflow_version(
  'general_case','case','متابعة حالة عامة',
  '{
    "initialStatus":"open",
    "statuses":[
      {"key":"open","label":"مفتوح"},
      {"key":"in_progress","label":"قيد التنفيذ"},
      {"key":"waiting","label":"بانتظار إجراء"},
      {"key":"resolved","label":"تم الحل","terminal":true},
      {"key":"dismissed","label":"مستبعد","terminal":true}
    ],
    "terminalStatuses":["resolved","dismissed"],
    "transitions":{
      "open":["in_progress","waiting","dismissed"],
      "in_progress":["waiting","resolved","dismissed"],
      "waiting":["in_progress","resolved","dismissed"]
    },
    "reasonRequiredFor":["resolved","dismissed"]
  }'::jsonb,'system bootstrap'
);
select * from public.crm_publish_workflow_version(
  'general_task','task','متابعة مهمة عامة',
  '{
    "initialStatus":"todo",
    "statuses":[
      {"key":"todo","label":"مطلوب"},
      {"key":"in_progress","label":"قيد التنفيذ"},
      {"key":"waiting","label":"بانتظار"},
      {"key":"completed","label":"مكتمل","terminal":true},
      {"key":"cancelled","label":"ملغي","terminal":true}
    ],
    "terminalStatuses":["completed","cancelled"],
    "transitions":{
      "todo":["in_progress","waiting","cancelled"],
      "in_progress":["waiting","completed","cancelled"],
      "waiting":["in_progress","completed","cancelled"]
    },
    "reasonRequiredFor":["completed","cancelled"]
  }'::jsonb,'system bootstrap'
);
