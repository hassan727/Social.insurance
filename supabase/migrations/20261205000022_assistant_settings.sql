-- Server-side settings for the assistant (the model provider key). Only the
-- service_role can touch this table: RLS is on with no policy, and every other
-- role is revoked, so neither the public API key nor a logged-in user can read it.
-- Reversible: see 20261205000022_assistant_settings.down.sql

create table if not exists public.assistant_settings (
  name text primary key,
  value text not null,
  updated_at timestamptz not null default now()
);

alter table public.assistant_settings enable row level security;
revoke all on public.assistant_settings from public, anon, authenticated;
grant select, insert, update, delete on public.assistant_settings to service_role;
