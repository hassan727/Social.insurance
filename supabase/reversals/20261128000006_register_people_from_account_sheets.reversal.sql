-- Reversal of 20261128000006: removes ONLY the people the registration created (listed in people_registration_log),
-- un-links their source rows, removes the review items it wrote, and rewinds the number counters. Run in one transaction (psql -1).
SELECT set_config('app.confirmed_by', 'reversal of 000006', true);
UPDATE public.monthly_payroll_records    SET person_id = NULL WHERE person_id IN (SELECT person_id FROM public.people_registration_log);
UPDATE public.monthly_insurance_records  SET person_id = NULL WHERE person_id IN (SELECT person_id FROM public.people_registration_log);
UPDATE public.incoming_insurance_records SET person_id = NULL WHERE person_id IN (SELECT person_id FROM public.people_registration_log);
UPDATE public.resignation_records        SET person_id = NULL WHERE person_id IN (SELECT person_id FROM public.people_registration_log);
DELETE FROM public.employee_history WHERE employee_id IN (SELECT employee_id FROM public.people_registration_log);
DELETE FROM public.employees_master WHERE id IN (SELECT employee_id FROM public.people_registration_log);
DELETE FROM public.person_identifiers WHERE person_id IN (SELECT person_id FROM public.people_registration_log);
DELETE FROM public.person_account_numbers WHERE person_id IN (SELECT person_id FROM public.people_registration_log);
DELETE FROM public.persons WHERE id IN (SELECT person_id FROM public.people_registration_log);
DELETE FROM public.matching_conflicts WHERE conflict_type IN ('register_bad_or_missing_nid','register_unknown_account_label','register_multi_account_nid','register_name_missing','register_code_taken');
-- rewind counters to the highest number still in use (gapless numbering)
UPDATE public.number_counters c SET last_seq = COALESCE((SELECT MAX(seq) FROM public.person_account_numbers a WHERE 'ACC:' || a.account_id = c.scope), 0)
 WHERE c.scope LIKE 'ACC:%';
UPDATE public.number_counters SET last_seq = COALESCE((SELECT MAX(regexp_replace(person_uid,'\D','','g')::bigint) FROM public.persons), 0) WHERE scope = 'PERSON';
DELETE FROM public.number_counters WHERE scope LIKE 'ACC:%' AND last_seq = 0;
DROP TABLE IF EXISTS public.people_registration_log;
DROP FUNCTION IF EXISTS public.register_people_from_account_sheets(TEXT);
