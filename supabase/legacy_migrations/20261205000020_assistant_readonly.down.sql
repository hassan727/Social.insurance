-- Undo the assistant foundation. Run as postgres:
--   psql "$CONN" -v ON_ERROR_STOP=1 --single-transaction \
--     -f supabase/migrations/20261205000020_assistant_readonly.down.sql

drop table if exists public.assistant_questions;
drop function if exists public.assistant_run_query(text, jsonb);

revoke select on
  public.employees_master,
  public.company_accounts,
  public.monthly_insurance_records,
  public.monthly_payroll_records,
  public.resignation_records,
  public.incoming_insurance_records,
  public.data_discrepancies,
  public.person_account_numbers,
  public.persons
from assistant_reader;

revoke usage on schema public from assistant_reader;
revoke assistant_reader from postgres;
-- Later migrations grant this role more objects than the list above; without this the drop
-- fails with «role "assistant_reader" cannot be dropped because some objects depend on it».
drop owned by assistant_reader;
drop role if exists assistant_reader;
