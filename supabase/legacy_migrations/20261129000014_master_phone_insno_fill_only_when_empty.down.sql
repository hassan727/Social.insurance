-- Restores the guard function as it was before migration 14.
CREATE OR REPLACE FUNCTION public.guard_employee_master()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_by TEXT := NULLIF(current_setting('app.confirmed_by', true), '');
  v_transfer BOOLEAN := FALSE;
BEGIN
  IF OLD.person_uid IS NOT NULL AND NEW.person_uid IS DISTINCT FROM OLD.person_uid THEN
    RAISE EXCEPTION 'person_uid_immutable: the unique system number % can never change', OLD.person_uid USING ERRCODE = '23514';
  END IF;
  IF OLD.account_id IS NOT NULL AND NEW.account_id IS DISTINCT FROM OLD.account_id THEN
    -- allowed only when a confirmed transfer / stamp correction to exactly this account is recorded for this employee
    SELECT EXISTS (SELECT 1 FROM public.employee_history h
                    WHERE h.employee_id = OLD.id AND h.change_type IN ('account_transfer','stamp_correction')
                      AND lower(btrim(COALESCE(h.to_company_account,''))) = lower(btrim(COALESCE(NEW.company_account,'')))
                      AND h.effective_date <= CURRENT_DATE) INTO v_transfer;
  END IF;
  IF OLD.account_id IS NOT NULL AND NEW.account_id IS DISTINCT FROM OLD.account_id AND NOT v_transfer THEN
    RAISE EXCEPTION 'account_change_requires_transfer: the account changes only through a confirmed transfer' USING ERRCODE = '23514';
  END IF;
  IF OLD.operating_no IS NOT NULL AND NEW.operating_no IS DISTINCT FROM OLD.operating_no
     AND NEW.account_id IS NOT DISTINCT FROM OLD.account_id THEN
    RAISE EXCEPTION 'operating_no_immutable: the system number % changes only with an account transfer', OLD.operating_no USING ERRCODE = '23514';
  END IF;
  -- Insurance profession is fixed: uploads may fill it only while it is empty, never change it.
  -- Only a manual edit (edit_employee_profile sets app.manual_edit) can change a value that exists.
  IF NEW.insurance_job_title IS DISTINCT FROM OLD.insurance_job_title THEN
    IF NULLIF(btrim(COALESCE(OLD.insurance_job_title,'')), '') IS NOT NULL
       AND COALESCE(current_setting('app.manual_edit', true), '') <> 'on' THEN
      NEW.insurance_job_title := OLD.insurance_job_title;
    ELSE
      INSERT INTO public.employee_history(employee_id, change_type, changed_fields, old_values, new_values,
                                          change_reason, confirmed_by, effective_date)
      VALUES (OLD.id, 'insurance_job_change', ARRAY['insurance_job_title'],
              jsonb_build_object('insurance_job_title', OLD.insurance_job_title),
              jsonb_build_object('insurance_job_title', NEW.insurance_job_title),
              NULLIF(current_setting('app.change_reason', true), ''),
              COALESCE(v_by, CASE WHEN COALESCE(current_setting('app.manual_edit', true), '') = 'on' THEN NULL ELSE 'upload (filled while empty)' END),
              CURRENT_DATE);
    END IF;
  END IF;
  IF NEW.employee_name IS DISTINCT FROM OLD.employee_name THEN
    IF NULLIF(btrim(NEW.employee_name), '') IS NULL THEN
      RAISE EXCEPTION 'name_required: the employee name cannot be empty' USING ERRCODE = '23514';
    END IF;
    INSERT INTO public.employee_history(employee_id, change_type, changed_fields, old_values, new_values,
                                        change_reason, confirmed_by, effective_date)
    VALUES (OLD.id, 'name_change', ARRAY['employee_name'],
            jsonb_build_object('employee_name', OLD.employee_name),
            jsonb_build_object('employee_name', NEW.employee_name),
            NULLIF(current_setting('app.change_reason', true), ''), v_by, CURRENT_DATE);
  END IF;
  RETURN NEW;
END $function$;
