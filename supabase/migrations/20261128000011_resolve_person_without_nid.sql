-- Rows without a valid 14-digit national ID: find the person safely.
-- (1) same account + same code + same cleaned name (or same first 3 words) -> exactly one person
-- (2) otherwise a full name of 3+ words that belongs to exactly one person in the account
-- never code alone, never a short/shared name. Else: review with a clear reason.
CREATE OR REPLACE FUNCTION public.clean_person_name(p text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT btrim(regexp_replace(regexp_replace(regexp_replace(
    translate(regexp_replace(coalesce(p,''), '[\u0640\u064B-\u065F]', '', 'g'), 'أإآىةؤئ', 'ااايهوي'),
    '[\s\-]+', ' ', 'g'), '(^| )عبد ', '\1عبد', 'g'), ' الدين', 'الدين', 'g'))
$$;

CREATE OR REPLACE FUNCTION public.resolve_person_without_nid(p_account_id integer, p_code text, p_name text, p_raw_nid text DEFAULT NULL)
RETURNS TABLE(national_id text, basis text, reason text)
LANGUAGE plpgsql STABLE AS $$
DECLARE n text := public.clean_person_name(p_name); c text := nullif(btrim(coalesce(p_code,'')),''); cnt int; nid text;
BEGIN
  IF n IN ('','-') THEN n := ''; END IF;
  IF n = '' AND c IS NULL AND coalesce(btrim(p_raw_nid),'') IN ('','-') THEN
    RETURN QUERY SELECT NULL::text,'skip_empty_row'::text,'صف فاضي بالكامل'::text; RETURN; END IF;
  IF n = '' THEN
    RETURN QUERY SELECT NULL::text,'review'::text,'مفيش اسم — الكود لوحده مش كفاية'::text; RETURN; END IF;
  IF c IS NOT NULL THEN
    SELECT count(*), min(e.national_id) INTO cnt, nid FROM employees_master e
     WHERE e.account_id=p_account_id AND e.employee_code=c AND length(e.national_id)=14
       AND (public.clean_person_name(e.employee_name)=n
         OR (array_length(string_to_array(n,' '),1)>=3 AND array_length(string_to_array(public.clean_person_name(e.employee_name),' '),1)>=3
             AND (string_to_array(public.clean_person_name(e.employee_name),' '))[1:3]=(string_to_array(n,' '))[1:3]));
    IF cnt=1 THEN RETURN QUERY SELECT nid,'code_and_name'::text,NULL::text; RETURN; END IF;
    IF cnt>1 THEN RETURN QUERY SELECT NULL::text,'review'::text,'الكود والاسم لأكتر من شخص'::text; RETURN; END IF;
  END IF;
  IF array_length(string_to_array(n,' '),1) >= 3 THEN
    SELECT count(*), min(e.national_id) INTO cnt, nid FROM employees_master e
     WHERE e.account_id=p_account_id AND public.clean_person_name(e.employee_name)=n AND length(e.national_id)=14;
    IF cnt=1 THEN RETURN QUERY SELECT nid,'unique_name'::text,NULL::text; RETURN; END IF;
    IF cnt>1 THEN RETURN QUERY SELECT NULL::text,'review'::text,'الاسم لأكتر من شخص في الحساب'::text; RETURN; END IF;
  END IF;
  RETURN QUERY SELECT NULL::text,'review'::text,'مفيش شخص مطابق بالكود والاسم أو باسم فريد'::text;
END $$;
