drop table if exists public.assistant_questions;
drop function if exists public.assistant_run_query(text, jsonb);
revoke usage on schema public from assistant_reader;
drop role if exists assistant_reader;
