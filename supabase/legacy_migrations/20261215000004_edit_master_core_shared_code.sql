-- 20261215000004 — edit_master_core: a shared code is allowed, a shared national ID is not.
-- Owner decision 2026-12-15 09:13: «تعديل edit_master_core عشان ما ترفضش أكواد مكررة
-- بعد شيل القيد، وتفضل ترفض تعدي موظف تاني».
--
-- BEFORE: any code already used inside the same account returned
--   {success:false, error:'code_taken'} — the manual edit inherited the unique index
--   that 20261215000001 removes. After the index is gone the check would be the only
--   thing still treating the code as an identity, and it would block a legitimate
--   correction (the company re-issues a code).
--
-- AFTER
--   * The national ID is still identity: a NID held by another person is refused
--     (national_id_taken) and the holder is named. Unchanged.
--   * A code held by another employee inside the same account is NOT refused. The edit
--     goes through, and the result carries code_shared_with: every other holder
--     (name, system number, person number) so the screen can show the collision.
--   * The function updates exactly one row — the row of p_employee_id — so an edit can
--     never touch another employee's record.
--   * The write is marked as a manual edit (app.manual_edit) so the master guard allows
--     changing a code that already had a value; the identity trigger records the code
--     history.
--
-- Rollback: supabase/migrations/20261215000004_edit_master_core_shared_code.down.sql

BEGIN;

CREATE OR REPLACE FUNCTION public.edit_master_core(p_employee_id UUID, p_name TEXT, p_national_id TEXT, p_code TEXT,
                                                  p_by TEXT, p_reason TEXT DEFAULT NULL)
RETURNS JSONB LANGUAGE plpgsql AS $fn$
DECLARE
  e public.employees_master%ROWTYPE;
  v_name TEXT; v_nid TEXT; v_code TEXT; v_holder RECORD; v_changed TEXT[] := '{}';
  v_shared JSONB := '[]'::jsonb;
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

  -- National ID = identity. It belongs to one person, system-wide.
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

  -- Code = value. A shared code is reported, never refused (owner rule 2026-12-15).
  IF v_code IS DISTINCT FROM e.employee_code THEN
    v_changed := array_append(v_changed, 'employee_code');
    IF v_code IS NOT NULL THEN
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
                 'employee_id', m.id, 'employee_name', m.employee_name,
                 'person_uid', m.person_uid, 'operating_no', m.operating_no)
               ORDER BY m.employee_name), '[]'::jsonb) INTO v_shared
        FROM public.employees_master m
       WHERE m.account_id IS NOT DISTINCT FROM e.account_id
         AND m.id <> e.id
         AND regexp_replace(COALESCE(m.employee_code,''), '[^0-9a-zA-Z]', '', 'g') = v_code;
    END IF;
  END IF;

  IF v_name IS DISTINCT FROM e.employee_name THEN v_changed := array_append(v_changed, 'employee_name'); END IF;
  IF cardinality(v_changed) = 0 THEN
    RETURN jsonb_build_object('success', true, 'changed', false, 'changed_fields', '[]'::jsonb);
  END IF;

  PERFORM set_config('app.confirmed_by', btrim(p_by), true);
  PERFORM set_config('app.change_reason', COALESCE(p_reason, ''), true);
  PERFORM set_config('app.manual_edit', 'on', true);
  UPDATE public.employees_master
     SET employee_name = v_name, national_id = v_nid, employee_code = v_code, last_updated_at = NOW()
   WHERE id = e.id;                       -- exactly one row: the one that was asked for
  RETURN jsonb_build_object('success', true, 'changed', true, 'changed_fields', to_jsonb(v_changed),
                            'code_shared_with', v_shared);
EXCEPTION WHEN unique_violation THEN
  -- Only identity constraints can land here now: a national ID already held, or a
  -- second row for the same person in the same account.
  RETURN jsonb_build_object('success', false, 'error', 'duplicate_blocked', 'detail', SQLERRM);
END $fn$;

REVOKE EXECUTE ON FUNCTION public.edit_master_core(UUID, TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.edit_master_core(UUID, TEXT, TEXT, TEXT, TEXT, TEXT) TO service_role;

COMMIT;
