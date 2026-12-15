-- =============================================================================
-- 20261215000014_bank_and_contacts.sql
--
-- Two new tables from the gas and modern sheets (Hassan, 2026-12-15 23:16):
--
--   1. public.bank_accounts   «Bank ACC.» in غاز — one row per person:
--      الكود · الرقم القومي · الاسم · SAIB · CIB · ADIB · DOPAY · Bank Transfer ·
--      المصدر · ملاحظة. The four bank columns are account numbers; «Bank Transfer»
--      is the bank the transfer goes through (a name, not a number).
--
--   2. public.employee_contacts  one row per VALUE, not per person: a phone or an
--      address, with the sheet and the column it came from. Loaded from غاز
--      Database, غاز New, غاز شيت المنقاضات, مودرن Database and مودرن شيت
--      المناقضات. Two sheets that disagree about the same person both keep their
--      row: nothing is replaced, nothing is picked here. Which value to show is a
--      display decision, made on read, with both values and both sources in hand.
--
-- Why every value is TEXT: an account number, a phone and a national id are
-- identifiers, not quantities. As numbers they lose leading zeros and, past 15
-- digits, the tail. The national id is the key both tables are read by.
--
-- Keys: national_id is the unique key of bank_accounts (the sheet has no
-- duplicate national ids, and the national id is the only identifier that means
-- the same person across sheets — the code is a value, never a key). In
-- employee_contacts national_id is indexed, not unique: a person has one row per
-- value per source, and that is exactly the conflict record.
--
-- This file creates two tables, their indexes and their policies. It reads,
-- writes and moves no row of any table that already exists.
--
-- Safe to run twice: every object is created with IF NOT EXISTS / OR REPLACE.
-- Reversal: 20261215000014_bank_and_contacts.down.sql
-- =============================================================================

begin;

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. Bank accounts — «Bank ACC.»
-- ─────────────────────────────────────────────────────────────────────────────
create table if not exists public.bank_accounts (
    id            uuid primary key default gen_random_uuid(),
    national_id   text not null unique,
    employee_code text,
    employee_name text,
    saib          text,
    cib           text,
    adib          text,
    dopay         text,
    transfer_bank text,
    source        text,
    note          text,
    raw_data      jsonb,
    created_at    timestamptz not null default now(),
    updated_at    timestamptz not null default now()
);

comment on table public.bank_accounts is
  '«Bank ACC.» from the gas sheet, one row per person. Account numbers are text; national_id is the unique key.';
comment on column public.bank_accounts.transfer_bank is
  '«Bank Transfer» in the sheet: the bank the transfer goes through (a name), not an account number.';
comment on column public.bank_accounts.national_id is
  'الرقم القومي — the unique key. Never the code: a code is a value, not an identity.';

create index if not exists bank_accounts_code_idx on public.bank_accounts (employee_code);
create index if not exists bank_accounts_name_idx on public.bank_accounts (employee_name);

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. Phones and addresses — one row per value, with its sheet and column
-- ─────────────────────────────────────────────────────────────────────────────
create table if not exists public.employee_contacts (
    id            uuid primary key default gen_random_uuid(),
    national_id   text not null,
    employee_code text,
    employee_name text,
    kind          text not null check (kind in ('phone', 'address')),
    value         text not null,
    source_sheet  text not null,
    source_column text not null,
    raw_data      jsonb,
    created_at    timestamptz not null default now(),
    updated_at    timestamptz not null default now(),
    constraint employee_contacts_value_key unique (national_id, kind, source_sheet, source_column, value)
);

comment on table public.employee_contacts is
  'One row per phone or address value, with the sheet and column it came from. Conflicting values for one person are all kept; nothing is replaced here.';
comment on column public.employee_contacts.kind is
  'phone or address. The two are never mixed in one row.';
comment on column public.employee_contacts.source_column is
  'The column header as the sheet writes it (رقم الهاتف / العنوان), so a value can always be traced back to its cell.';
comment on column public.employee_contacts.national_id is
  'الرقم القومي — indexed, not unique: a person has one row per value per source, and the extra rows are the disagreement record.';

create index if not exists employee_contacts_nid_idx on public.employee_contacts (national_id, kind);
create index if not exists employee_contacts_kind_idx on public.employee_contacts (kind, value);
create index if not exists employee_contacts_code_idx on public.employee_contacts (employee_code);

-- ─────────────────────────────────────────────────────────────────────────────
-- 3. updated_at follows every write, so a re-load is told apart from the first
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.sheet_mirror_touch() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists bank_accounts_touch_trg on public.bank_accounts;
create trigger bank_accounts_touch_trg
  before update on public.bank_accounts
  for each row execute function public.sheet_mirror_touch();

drop trigger if exists employee_contacts_touch_trg on public.employee_contacts;
create trigger employee_contacts_touch_trg
  before update on public.employee_contacts
  for each row execute function public.sheet_mirror_touch();

-- ─────────────────────────────────────────────────────────────────────────────
-- 4. RLS — the same shape as every other table: the service role only
-- ─────────────────────────────────────────────────────────────────────────────
alter table public.bank_accounts enable row level security;
drop policy if exists "service role only" on public.bank_accounts;
create policy "service role only" on public.bank_accounts
  to service_role using (true) with check (true);

alter table public.employee_contacts enable row level security;
drop policy if exists "service role only" on public.employee_contacts;
create policy "service role only" on public.employee_contacts
  to service_role using (true) with check (true);

commit;
