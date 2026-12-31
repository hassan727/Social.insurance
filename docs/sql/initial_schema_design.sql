-- DESIGN DRAFT ONLY. Not a migration. Do not apply until security/deployment gate is approved.
-- Tables are planned for public schema with RLS enabled and direct anon/authenticated grants revoked.
-- Server-side service-role access only; never expose service-role credentials to a browser.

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


create table public.employees (
  id uuid primary key default gen_random_uuid(),
  national_id text,
  display_name text not null,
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
create unique index employee_accounts_person_account_unique on public.employee_accounts(employee_id, account_code);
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
  created_at timestamptz not null default now()
);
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
        'payroll_entries','insurance_invoice_entries','medical_records',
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
