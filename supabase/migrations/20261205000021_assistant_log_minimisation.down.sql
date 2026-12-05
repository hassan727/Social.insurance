-- Restores the two columns the assistant no longer writes. They come back
-- nullable: the rows written since the minimisation carry no question text and
-- no raw parameters, and there is nothing to invent for them.
--
--   psql "$CONN" -v ON_ERROR_STOP=1 --single-transaction \
--     -f supabase/migrations/20261205000021_assistant_log_minimisation.down.sql

alter table public.assistant_questions add column if not exists question text;
alter table public.assistant_questions add column if not exists params jsonb;

alter table public.assistant_questions drop column if exists question_chars;
alter table public.assistant_questions drop column if exists params_used;
