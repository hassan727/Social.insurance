-- Saved review decisions for rows whose company cell is blank or unknown.
-- A decision records WHO chose WHICH account for WHICH person and WHY (the evidence the
-- program showed at that moment). Saving a decision writes only here. It never touches
-- employees_master, the uploaded sheet, or any import.
-- NOT applied to production without Hassan's explicit go-ahead and the backup rules.
create table if not exists public.account_review_decisions (
  id uuid primary key default gen_random_uuid(),
  national_id text not null check (national_id ~ '^[0-9]{14}$'),
  account_id integer not null references public.company_accounts(id),
  manual_choice boolean not null default false,   -- true = chosen by hand on a conflict row
  status_at_decision text not null check (status_at_decision in ('certain','probable','review','conflict','none')),
  evidence jsonb not null default '[]'::jsonb,
  employee_name text,
  employee_code text,
  source_file text,
  decided_by text not null,
  note text,
  decided_at timestamptz not null default now(),
  superseded_at timestamptz                         -- set when a newer decision replaces this one
);
create index if not exists account_review_decisions_nid_idx on public.account_review_decisions (national_id) where superseded_at is null;
-- At most one live decision per person.
create unique index if not exists account_review_decisions_one_live on public.account_review_decisions (national_id) where superseded_at is null;
alter table public.account_review_decisions enable row level security;
-- No policies: only the server (service role) can read or write.
