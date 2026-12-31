-- The assistant's question log kept the free-text question and the raw
-- parameters. Both can carry an employee name, a national id, a code or an
-- insurance number, so the log stops holding them: it keeps the shape of the
-- request (which query, which parameter names, how many characters, how many
-- rows, which model, what failed) and nothing that identifies a person.
--
-- Reversible: see 20261205000021_assistant_log_minimisation.down.sql

alter table public.assistant_questions drop column if exists question;
alter table public.assistant_questions drop column if exists params;

alter table public.assistant_questions add column if not exists question_chars int;
alter table public.assistant_questions add column if not exists params_used text[];

comment on column public.assistant_questions.params_used is
  'Parameter names only, never their values.';
comment on column public.assistant_questions.question_chars is
  'Length of the question, not the question.';
