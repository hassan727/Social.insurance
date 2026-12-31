-- undo for 20261205000024_person_link_basis
drop table if exists public.person_link_audit;
alter table public.monthly_payroll_records
  drop column if exists match_key,
  drop column if exists match_basis,
  drop column if exists matched_at,
  drop column if exists matched_by;
alter table public.monthly_insurance_records
  drop column if exists match_key,
  drop column if exists match_basis,
  drop column if exists matched_at,
  drop column if exists matched_by;
