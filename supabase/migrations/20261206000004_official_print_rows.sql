-- The برنت التأمينات file he uploads is the print the audit measures against.
-- It is stored row by row, with the file it came from and the columns that were
-- found by header text, so every number can be traced back to the file and the
-- date it came from. Any row count and any month's print: nothing here is fixed
-- to one file.

create table if not exists public.official_print_imports (
  id uuid primary key default gen_random_uuid(),
  file_name text not null,
  sheet_name text,
  source text not null default 'upload',
  row_count integer not null default 0,
  rows_with_national_id integer not null default 0,
  distinct_national_ids integer not null default 0,
  duplicate_national_ids integer not null default 0,
  -- The print has no printed date of its own: this is the latest period start
  -- written inside it, and the audit says so wherever it is used.
  latest_period_start date,
  print_date_used date,
  columns_found jsonb not null default '{}'::jsonb,
  headers_unused jsonb not null default '[]'::jsonb,
  accounts jsonb not null default '{}'::jsonb,
  uploaded_at timestamptz not null default now()
);

create index if not exists official_print_imports_uploaded_idx
  on public.official_print_imports (uploaded_at desc);

create table if not exists public.official_print_rows (
  id bigserial primary key,
  import_id uuid not null references public.official_print_imports (id) on delete cascade,
  row_number integer,
  national_id text,
  insurance_number text,
  employee_name text,
  insurance_job_title text,
  company_account text,
  subscription_start_date date,
  wage_start_date date,
  insurance_salary numeric,
  performance_number text,
  status text,
  raw jsonb
);

create index if not exists official_print_rows_import_idx on public.official_print_rows (import_id);
create index if not exists official_print_rows_nid_idx on public.official_print_rows (import_id, national_id);
create index if not exists official_print_rows_account_idx on public.official_print_rows (import_id, company_account);
