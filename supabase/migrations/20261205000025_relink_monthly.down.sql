-- undo for 20261205000025_relink_monthly
-- restores the previous import-time linking (national id only, not account scoped)
create or replace function public.link_source_person_ids()
returns jsonb language plpgsql as $function$
DECLARE a INT; b INT; c INT; d INT;
BEGIN
  UPDATE public.monthly_payroll_records t SET person_id = i.person_id FROM public.person_identifiers i
   WHERE t.person_id IS NULL AND i.kind='national_id' AND i.is_current AND i.value = t.national_id;
  GET DIAGNOSTICS a = ROW_COUNT;
  UPDATE public.monthly_insurance_records t SET person_id = i.person_id FROM public.person_identifiers i
   WHERE t.person_id IS NULL AND i.kind='national_id' AND i.is_current AND i.value = t.national_id;
  GET DIAGNOSTICS b = ROW_COUNT;
  UPDATE public.incoming_insurance_records t SET person_id = i.person_id FROM public.person_identifiers i
   WHERE t.person_id IS NULL AND i.kind='national_id' AND i.is_current AND i.value = t.national_id;
  GET DIAGNOSTICS c = ROW_COUNT;
  UPDATE public.resignation_records t SET person_id = i.person_id FROM public.person_identifiers i
   WHERE t.person_id IS NULL AND i.kind='national_id' AND i.is_current AND i.value = t.national_id;
  GET DIAGNOSTICS d = ROW_COUNT;
  RETURN jsonb_build_object('payroll',a,'monthly_insurance',b,'incoming',c,'resignation',d);
END $function$;

drop function if exists public.relink_monthly_rows(integer, integer);
drop function if exists public.monthly_row_match(integer, integer);
