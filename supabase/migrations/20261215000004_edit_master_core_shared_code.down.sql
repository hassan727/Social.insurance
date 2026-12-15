-- 20261215000004_edit_master_core_shared_code.down.sql
-- Puts edit_master_core back exactly as it was before 20261215000004: the body below is
-- copied verbatim from 20261128000004_master_core_edit_and_history.sql, the last definition
-- before this migration.
--
-- After the rollback a code that is already used inside the same account is refused again
-- with error 'code_taken', and a successful edit no longer returns code_shared_with. The
-- national ID stays identity: a national ID held by another person is still refused.
--
-- CREATE OR REPLACE keeps the function's existing grants, so the ACL that 20261215000004
-- set (no PUBLIC/anon/authenticated execute, service_role only) is unchanged by this
-- rollback — it is the same ACL 20261128000004 set.

BEGIN;

CREATE OR REPLACE FUNCTION public.edit_master_core(p_employee_id UUID, p_name TEXT, p_national_id TEXT, p_code TEXT,
                                                  p_by TEXT, p_reason TEXT DEFAULT NULL)
RETURNS JSONB LANGUAGE plpgsql AS $fn$
DECLARE
  e public.employees_master%ROWTYPE;
  v_name TEXT; v_nid TEXT; v_code TEXT; v_holder RECORD; v_changed TEXT[] := '{}';
BEGIN
  IF NULLIF(btrim(COALESCE(p_by,'')), '') IS NULL THEN RETURN jsonb_build_object('success', false, 'error', 'confirmed_by_required'); END IF;
  SELECT * INTO e FROM public.employees_master WHERE id = p_employee_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('success', false, 'error', 'employee_not_found'); END IF;

  v_name := COALESCE(NULLIF(btrim(p_name), ''), e.employee_name);
  IF p_name IS NOT NULL AND NULLIF(btrim(p_name), '') IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'name_required');
  END IF;
  v_nid := CASE WHEN p_national_id IS NULL THEN e.national_id ELSE NULLIF(regexp_replace(p_national_id, '[^0-9]', '', 'g'), '') END;
  IF v_nid IS NULL THEN RETURN jsonb_build_object('success', false, 'error', 'national_id_required'); END IF;
  IF length(v_nid) <> 14 THEN RETURN jsonb_build_object('success', false, 'error', 'national_id_must_be_14_digits'); END IF;
  v_code := CASE WHEN p_code IS NULL THEN e.employee_code ELSE NULLIF(regexp_replace(p_code, '[^0-9a-zA-Z]', '', 'g'), '') END;

  IF v_nid IS DISTINCT FROM e.national_id THEN
    SELECT m.id, m.employee_name, m.company_account, m.operating_no INTO v_holder
      FROM public.person_identifiers pi JOIN public.employees_master m ON m.person_id = pi.person_id
     WHERE pi.kind = 'national_id' AND pi.is_current AND pi.value = v_nid AND pi.person_id <> e.person_id LIMIT 1;
    IF FOUND THEN
      RETURN jsonb_build_object('success', false, 'error', 'national_id_taken', 'holder_name', v_holder.employee_name,
                                'holder_account', v_holder.company_account, 'holder_number', v_holder.operating_no);
    END IF;
    v_changed := array_append(v_changed, 'national_id');
  END IF;
  IF v_code IS DISTINCT FROM e.employee_code AND v_code IS NOT NULL THEN
    SELECT m.employee_name, m.operating_no INTO v_holder FROM public.employees_master m
     WHERE m.account_id IS NOT DISTINCT FROM e.account_id AND m.id <> e.id
       AND regexp_replace(COALESCE(m.employee_code,''), '[^0-9a-zA-Z]', '', 'g') = v_code LIMIT 1;
    IF FOUND THEN
      RETURN jsonb_build_object('success', false, 'error', 'code_taken', 'holder_name', v_holder.employee_name, 'holder_number', v_holder.operating_no);
    END IF;
  END IF;
  IF v_code IS DISTINCT FROM e.employee_code THEN v_changed := array_append(v_changed, 'employee_code'); END IF;
  IF v_name IS DISTINCT FROM e.employee_name THEN v_changed := array_append(v_changed, 'employee_name'); END IF;
  IF cardinality(v_changed) = 0 THEN RETURN jsonb_build_object('success', true, 'changed', false, 'changed_fields', '[]'::jsonb); END IF;

  PERFORM set_config('app.confirmed_by', btrim(p_by), true);
  PERFORM set_config('app.change_reason', COALESCE(p_reason, ''), true);
  UPDATE public.employees_master SET employee_name = v_name, national_id = v_nid, employee_code = v_code, last_updated_at = NOW()
   WHERE id = e.id;
  RETURN jsonb_build_object('success', true, 'changed', true, 'changed_fields', to_jsonb(v_changed));
EXCEPTION WHEN unique_violation THEN
  RETURN jsonb_build_object('success', false, 'error', 'duplicate_blocked', 'detail', SQLERRM);
END $fn$;

COMMIT;
