-- 20261205000024_person_link_basis
-- Records, on every monthly row, which key linked it to a person and the
-- evidence behind that link, so the link can be audited later.
-- Additive only: no existing column is altered or dropped.

alter table public.monthly_payroll_records
  add column if not exists match_key   text,
  add column if not exists match_basis jsonb,
  add column if not exists matched_at  timestamptz,
  add column if not exists matched_by  text;

alter table public.monthly_insurance_records
  add column if not exists match_key   text,
  add column if not exists match_basis jsonb,
  add column if not exists matched_at  timestamptz,
  add column if not exists matched_by  text;

comment on column public.monthly_payroll_records.match_key is
  'national_id | employee_code | national_id+employee_code | conflict | none';
comment on column public.monthly_payroll_records.match_basis is
  'evidence used for the link: the two key values, the person each key resolved to, the rule applied';
comment on column public.monthly_insurance_records.match_key is
  'national_id | employee_code | national_id+employee_code | conflict | none';
comment on column public.monthly_insurance_records.match_basis is
  'evidence used for the link: the two key values, the person each key resolved to, the rule applied';

-- One row per person_id change, so no link moves without a recorded reason.
create table if not exists public.person_link_audit (
  id            uuid primary key default gen_random_uuid(),
  source_table  text not null,
  row_id        uuid not null,
  account_id    integer,
  period_year   integer,
  period_month  integer,
  old_person_id uuid,
  new_person_id uuid,
  match_key     text,
  basis         jsonb,
  reason        text,
  changed_at    timestamptz not null default now(),
  changed_by    text not null
);

create index if not exists person_link_audit_row_idx
  on public.person_link_audit (source_table, row_id);
create index if not exists person_link_audit_changed_idx
  on public.person_link_audit (changed_at desc);

alter table public.person_link_audit enable row level security;
revoke all on public.person_link_audit from public, anon, authenticated;
grant all on public.person_link_audit to service_role;
