-- Two tables that take the numbers and the guesswork out of the reports.
--
-- report_settings: the rules the reports run on (wage floor, insurance wage
-- bounds, the two contribution rates, the official print reference date). No
-- year, quarter or month is stored here on purpose: the report period comes from
-- what the person picked or from today's date.
--
-- import_mappings: the column mapping that was confirmed for one account and one
-- file layout, so the same file is never asked about twice. The layout is
-- identified by a signature built from the folded header text, so a file whose
-- headers are spelled slightly differently keeps the same signature.
--
-- Reversible: see 20261205000023_report_settings.down.sql
-- NOT APPLIED. This file is applied by hand, one statement at a time, after the
-- effects are agreed.

create table if not exists public.report_settings (
  key text primary key,
  value jsonb not null,
  note text,
  updated_at timestamptz not null default now()
);

insert into public.report_settings (key, value, note) values
  ('min_wage', '7000'::jsonb, 'الحد الأدنى للأجر الفعلي الشامل المستخدم في عمود المطابقة'),
  ('insurance_wage_min', '2700'::jsonb, 'أقل أجر تأميني مقبول'),
  ('insurance_wage_max', '16700'::jsonb, 'أعلى أجر تأميني مقبول'),
  ('employee_share', '0.11'::jsonb, 'حصة العامل من الأجر التأميني (0.11 = 11%)'),
  ('employer_share', '0.1875'::jsonb, 'حصة صاحب العمل من الأجر التأميني (0.1875 = 18.75%)'),
  ('print_reference_date', '"2026-09-22"'::jsonb, 'تاريخ مرجع البرنت الرسمي بصيغة yyyy-mm-dd'),
  ('default_insurance_wage', '5385'::jsonb, 'الأجر التأميني المستخدم لما مفيش سجل أجور سابق')
on conflict (key) do nothing;

create table if not exists public.import_mappings (
  account_id integer not null references public.company_accounts(id) on delete cascade,
  signature text not null,
  mapping jsonb not null,
  headers jsonb,
  confirmed_by text,
  updated_at timestamptz not null default now(),
  primary key (account_id, signature)
);

alter table public.report_settings enable row level security;
revoke all on public.report_settings from public, anon, authenticated;
grant select, insert, update, delete on public.report_settings to service_role;

alter table public.import_mappings enable row level security;
revoke all on public.import_mappings from public, anon, authenticated;
grant select, insert, update, delete on public.import_mappings to service_role;
