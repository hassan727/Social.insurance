-- UPDATE صريح لدفعة موظفين: صف اتحذف بين الفحص والكتابة → 0 صفوف متأثرة → failed، مش insert.
-- (DeepSeek, تقييم a2085df، البند ١.)
CREATE OR REPLACE FUNCTION public.update_employees_batch(p_rows JSONB)
RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE
  r JSONB; v_id UUID; v_count INT; v_updated INT := 0; v_missing UUID[] := ARRAY[]::UUID[];
  v_rec public.employees_master%ROWTYPE;
BEGIN
  FOR r IN SELECT * FROM jsonb_array_elements(COALESCE(p_rows, '[]'::jsonb)) LOOP
    v_id := (r->>'id')::UUID;
    SELECT * INTO v_rec FROM jsonb_populate_record(NULL::public.employees_master, r);
    UPDATE public.employees_master t SET
      consolidated_data = COALESCE(v_rec.consolidated_data, t.consolidated_data),
      last_updated_at = COALESCE(v_rec.last_updated_at, t.last_updated_at),
      last_import_id = COALESCE(v_rec.last_import_id, t.last_import_id),
      employee_code = COALESCE(v_rec.employee_code, t.employee_code),
      national_id = COALESCE(v_rec.national_id, t.national_id),
      employee_name = COALESCE(v_rec.employee_name, t.employee_name),
      current_status = COALESCE(v_rec.current_status, t.current_status),
      current_job_title = COALESCE(v_rec.current_job_title, t.current_job_title),
      current_region = COALESCE(v_rec.current_region, t.current_region),
      current_department = COALESCE(v_rec.current_department, t.current_department),
      company_account = COALESCE(v_rec.company_account, t.company_account),
      account_id = COALESCE(v_rec.account_id, t.account_id),
      phone_number = COALESCE(v_rec.phone_number, t.phone_number),
      address = COALESCE(v_rec.address, t.address)
    WHERE t.id = v_id;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    IF v_count = 0 THEN v_missing := array_append(v_missing, v_id);
    ELSE v_updated := v_updated + 1; END IF;
  END LOOP;
  RETURN jsonb_build_object('updated', v_updated, 'missing', to_jsonb(v_missing));
END $$;
REVOKE EXECUTE ON FUNCTION public.update_employees_batch(JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_employees_batch(JSONB) TO service_role;
