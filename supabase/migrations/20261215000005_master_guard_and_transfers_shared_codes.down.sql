-- 20261215000005_master_guard_and_transfers_shared_codes.down.sql
-- Puts the three functions 20261215000005 rewrote back exactly as they were before it.
-- Every body below is copied verbatim from the migration that owned it:
--   * assign_employee_identity()        <- 20261128000001_person_identity_and_numbers.sql
--   * apply_due_company_transfers(uuid) <- 20261125000006_transfer_effective_dating.sql
--   * confirm_account_transfer(...)     <- 20261125000006_transfer_effective_dating.sql
-- (This is the rollback the migration's own header names. It is not a re-run of the whole
-- files, only of these three CREATE OR REPLACE statements, so nothing else moves.)
--
-- After the rollback: an upload may overwrite a filled code again, no 'code_assigned'
-- history row is written for a promotion, and a transfer is blocked again by
-- 'uid_collision' when two people in the account share a code.
--
-- CREATE OR REPLACE keeps each function's existing grants, so the ACL set by
-- 20261128000001 / 20261125000006 still applies (service_role only for the transfers).
-- The trigger that calls assign_employee_identity() is untouched: the same trigger, an
-- older body.

BEGIN;

CREATE OR REPLACE FUNCTION public.assign_employee_identity() RETURNS TRIGGER AS $$
DECLARE
    v_nid        TEXT;
    v_code       TEXT;
    v_person     UUID;
    v_holder     UUID;
    v_seq        BIGINT;
    v_acc_code   TEXT;
    v_op         TEXT;
    v_by         TEXT := NULLIF(current_setting('app.confirmed_by', true), '');
    v_old_nid    TEXT;
    v_old_code   TEXT;
BEGIN
    v_nid  := NULLIF(REGEXP_REPLACE(COALESCE(NEW.national_id, ''), '[^0-9]', '', 'g'), '');
    IF v_nid IS NOT NULL AND LENGTH(v_nid) <> 14 THEN v_nid := NULL; END IF;
    v_code := NULLIF(REGEXP_REPLACE(COALESCE(NEW.employee_code, ''), '[^0-9a-zA-Z]', '', 'g'), '');

    IF TG_OP = 'UPDATE' THEN
        IF NEW.person_id IS DISTINCT FROM OLD.person_id AND OLD.person_id IS NOT NULL THEN
            RAISE EXCEPTION 'person_id is permanent and cannot be changed (employee %)', OLD.id;
        END IF;
        v_person := COALESCE(OLD.person_id, NEW.person_id);
    ELSE
        v_person := NEW.person_id;
    END IF;

    -- 1) Resolve the person: existing current NID first; otherwise a new person.
    IF v_person IS NULL AND v_nid IS NOT NULL THEN
        SELECT person_id INTO v_person FROM public.person_identifiers
        WHERE kind = 'national_id' AND value = v_nid AND is_current;
    END IF;
    IF v_person IS NULL THEN
        INSERT INTO public.persons DEFAULT VALUES RETURNING id INTO v_person;
    END IF;
    NEW.person_id := v_person;

    -- 2) National ID identifier (history on change, never a new person).
    IF v_nid IS NOT NULL THEN
        SELECT person_id INTO v_holder FROM public.person_identifiers
        WHERE kind = 'national_id' AND value = v_nid AND is_current;
        IF v_holder IS NOT NULL AND v_holder <> v_person THEN
            RAISE EXCEPTION 'identity_conflict: national id % already belongs to another person', v_nid
                USING ERRCODE = '23505';
        END IF;
        IF v_holder IS NULL THEN
            SELECT value INTO v_old_nid FROM public.person_identifiers
            WHERE person_id = v_person AND kind = 'national_id' AND is_current;
            UPDATE public.person_identifiers SET is_current = FALSE, valid_to = NOW()
            WHERE person_id = v_person AND kind = 'national_id' AND is_current;
            INSERT INTO public.person_identifiers(person_id, kind, value, reason, recorded_by)
            VALUES (v_person, 'national_id', v_nid,
                    CASE WHEN v_old_nid IS NULL THEN 'initial' ELSE 'correction' END, v_by);
        END IF;
    END IF;

    -- 3) Employee code identifier (per account).
    IF v_code IS NOT NULL AND NEW.account_id IS NOT NULL THEN
        IF NOT EXISTS (SELECT 1 FROM public.person_identifiers
                       WHERE person_id = v_person AND kind = 'employee_code'
                         AND account_id = NEW.account_id AND value = v_code AND is_current) THEN
            SELECT value INTO v_old_code FROM public.person_identifiers
            WHERE person_id = v_person AND kind = 'employee_code' AND account_id = NEW.account_id AND is_current;
            UPDATE public.person_identifiers SET is_current = FALSE, valid_to = NOW()
            WHERE person_id = v_person AND kind = 'employee_code' AND account_id = NEW.account_id AND is_current;
            INSERT INTO public.person_identifiers(person_id, kind, value, account_id, reason, recorded_by)
            VALUES (v_person, 'employee_code', v_code, NEW.account_id,
                    CASE WHEN v_old_code IS NULL THEN 'initial' ELSE 'code_change' END, v_by);
        END IF;
    END IF;

    -- 4) Operating number for this account: reuse if the person had one here.
    IF NEW.account_id IS NOT NULL THEN
        SELECT operating_no INTO v_op FROM public.person_account_numbers
        WHERE person_id = v_person AND account_id = NEW.account_id;
        IF v_op IS NULL THEN
            SELECT account_code INTO v_acc_code FROM public.company_accounts WHERE id = NEW.account_id;
            v_seq := public.next_number('ACC:' || NEW.account_id);
            v_op := v_acc_code || '-' || LPAD(v_seq::text, 6, '0');
            INSERT INTO public.person_account_numbers(person_id, account_id, seq, operating_no)
            VALUES (v_person, NEW.account_id, v_seq, v_op);
        END IF;
        NEW.operating_no := v_op;
    ELSE
        NEW.operating_no := NULL;
    END IF;
    SELECT person_uid INTO NEW.person_uid FROM public.persons WHERE id = v_person;

    -- 5) Audit trail on the existing history table (updates only: the row
    --    must exist for the foreign key).
    IF TG_OP = 'UPDATE' AND (v_old_nid IS NOT NULL OR v_old_code IS NOT NULL) THEN
        INSERT INTO public.employee_history(employee_id, change_type, from_employee_code, to_employee_code,
            changed_fields, old_values, new_values, change_reason, confirmed_by, effective_date)
        VALUES (OLD.id, 'identity_change', OLD.employee_code, NEW.employee_code,
            ARRAY_REMOVE(ARRAY[CASE WHEN v_old_nid IS NOT NULL THEN 'national_id' END,
                               CASE WHEN v_old_code IS NOT NULL THEN 'employee_code' END], NULL),
            jsonb_build_object('national_id', OLD.national_id, 'employee_code', OLD.employee_code,
                               'person_uid', OLD.person_uid, 'operating_no', OLD.operating_no),
            jsonb_build_object('national_id', NEW.national_id, 'employee_code', NEW.employee_code,
                               'person_uid', NEW.person_uid, 'operating_no', NEW.operating_no),
            NULLIF(current_setting('app.change_reason', true), ''), v_by, CURRENT_DATE);
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION public.apply_due_company_transfers(p_employee_id UUID)
RETURNS jsonb AS $$
DECLARE
    v_emp public.employees_master%ROWTYPE;
    v_current TEXT;
    v_candidate_uid TEXT;
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM public.employee_history
        WHERE employee_id = p_employee_id AND effective_date <= CURRENT_DATE
    ) THEN
        RETURN jsonb_build_object('changed', false, 'reason', 'no_due_events');
    END IF;

    v_current := public.canonical_company_text(public.resolve_current_company(p_employee_id, CURRENT_DATE));
    IF v_current IS NULL THEN
        RETURN jsonb_build_object('changed', false, 'reason', 'no_events');
    END IF;

    SELECT * INTO v_emp FROM public.employees_master WHERE id = p_employee_id FOR UPDATE;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('changed', false, 'error', 'employee_not_found');
    END IF;

    IF v_emp.company_account IS NOT DISTINCT FROM v_current THEN
        RETURN jsonb_build_object('changed', false, 'current_company', v_emp.company_account);
    END IF;

    -- A colliding row may have arrived in the target account AFTER the event
    -- was confirmed. Fail closed: keep the stored snapshot, surface the block.
    v_candidate_uid := public.compute_account_employee_uid(v_current, v_emp.employee_code, v_emp.national_id, v_emp.id);
    IF EXISTS (
        SELECT 1 FROM public.employees_master
        WHERE account_employee_uid = v_candidate_uid AND id <> p_employee_id
    ) THEN
        RETURN jsonb_build_object('changed', false, 'error', 'uid_collision_at_maturity', 'candidate_uid', v_candidate_uid);
    END IF;

    UPDATE public.employees_master
    SET company_account = v_current, last_updated_at = NOW()
    WHERE id = p_employee_id;

    RETURN jsonb_build_object(
        'changed', true,
        'from', v_emp.company_account,
        'to', v_current,
        'current_company', v_current
    );
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION public.confirm_account_transfer(
    p_employee_id UUID,
    p_to_company_account TEXT,
    p_effective_date DATE DEFAULT NULL,
    p_change_type TEXT DEFAULT 'account_transfer',
    p_change_reason TEXT DEFAULT NULL,
    p_notes TEXT DEFAULT NULL,
    p_confirmed_by TEXT DEFAULT NULL,
    p_expected_current_company TEXT DEFAULT NULL,
    p_import_id UUID DEFAULT NULL
) RETURNS jsonb AS $$
DECLARE
    v_emp public.employees_master%ROWTYPE;
    v_target_code TEXT;
    v_canonical TEXT;
    v_current_canonical TEXT;
    v_candidate_uid TEXT;
    v_current TEXT;
    v_history_id UUID;
    v_applied BOOLEAN := false;
BEGIN
    IF p_change_type NOT IN ('account_transfer', 'stamp_correction') THEN
        RETURN jsonb_build_object('success', false, 'error', 'invalid_change_type');
    END IF;
    IF p_change_type = 'account_transfer' AND p_effective_date IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'effective_date_required');
    END IF;
    IF p_effective_date IS NULL THEN
        p_effective_date := CURRENT_DATE;
    END IF;
    IF p_effective_date > CURRENT_DATE THEN
        RETURN jsonb_build_object('success', false, 'error', 'future_effective_date');
    END IF;
    IF p_to_company_account IS NULL OR BTRIM(p_to_company_account) = '' THEN
        RETURN jsonb_build_object('success', false, 'error', 'to_company_required');
    END IF;
    IF p_confirmed_by IS NULL OR BTRIM(p_confirmed_by) = '' THEN
        RETURN jsonb_build_object('success', false, 'error', 'confirmed_by_required');
    END IF;

    SELECT * INTO v_emp FROM public.employees_master WHERE id = p_employee_id FOR UPDATE;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'error', 'employee_not_found');
    END IF;

    IF p_expected_current_company IS NOT NULL
       AND v_emp.company_account IS DISTINCT FROM p_expected_current_company THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'concurrent_update',
            'actual_current_company', v_emp.company_account
        );
    END IF;

    SELECT account_code INTO v_target_code
    FROM public.company_accounts
    WHERE account_code = UPPER(TRIM(p_to_company_account))
       OR TRIM(p_to_company_account) = ANY(aliases)
       OR LOWER(TRIM(p_to_company_account)) = ANY(aliases)
    LIMIT 1;
    IF v_target_code IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'unknown_company_account');
    END IF;
    v_canonical := public.canonical_company_text(p_to_company_account);
    v_current_canonical := public.canonical_company_text(v_emp.company_account);

    IF v_current_canonical IS NOT NULL AND v_current_canonical = v_canonical THEN
        RETURN jsonb_build_object('success', false, 'error', 'self_transfer');
    END IF;

    v_candidate_uid := public.compute_account_employee_uid(v_canonical, v_emp.employee_code, v_emp.national_id, v_emp.id);
    IF EXISTS (
        SELECT 1 FROM public.employees_master
        WHERE account_employee_uid = v_candidate_uid AND id <> p_employee_id
    ) THEN
        RETURN jsonb_build_object('success', false, 'error', 'uid_collision', 'candidate_uid', v_candidate_uid);
    END IF;

    INSERT INTO public.employee_history (
        employee_id, change_type,
        from_company_account, to_company_account,
        from_employee_code, to_employee_code,
        changed_fields, old_values, new_values,
        import_id, change_reason, notes,
        confirmed_by, effective_date
    ) VALUES (
        v_emp.id, p_change_type,
        v_emp.company_account, v_canonical,
        v_emp.employee_code, v_emp.employee_code,
        ARRAY['company_account'],
        jsonb_build_object(
            'company_account', v_emp.company_account,
            'account_id', v_emp.account_id,
            'account_employee_uid', v_emp.account_employee_uid
        ),
        jsonb_build_object('company_account', v_canonical),
        p_import_id, p_change_reason, p_notes,
        p_confirmed_by, p_effective_date
    )
    RETURNING id INTO v_history_id;

    v_current := public.canonical_company_text(public.resolve_current_company(v_emp.id, CURRENT_DATE));
    IF v_current IS NOT NULL AND v_current IS DISTINCT FROM v_emp.company_account THEN
        UPDATE public.employees_master
        SET company_account = v_current, last_updated_at = NOW()
        WHERE id = v_emp.id;
        v_applied := true;
    END IF;

    RETURN jsonb_build_object(
        'success', true,
        'employee_id', v_emp.id,
        'history_id', v_history_id,
        'change_type', p_change_type,
        'from_company_account', v_emp.company_account,
        'to_company_account', v_canonical,
        'effective_date', p_effective_date,
        'applied_now', v_applied,
        'scheduled', false,
        'current_company', COALESCE(v_current, v_emp.company_account)
    );
END;
$$ LANGUAGE plpgsql;

COMMIT;
