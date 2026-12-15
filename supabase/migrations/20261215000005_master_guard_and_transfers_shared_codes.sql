-- 20261215000005 — the code becomes fill-only for uploads, and transfers stop keying on it.
--
-- Owner decision 2026-12-15 09:13 (points 1 and 3): the code is not an identifier, a
-- new employee («النيو») is promoted to his code by updating the SAME record, and a
-- transfer must not be blocked because two people share a code.
--
-- WHAT CHANGES
--   1. assign_employee_identity():
--      * an upload may FILL an empty employee_code (the promotion of a new employee who
--        has just been given one) and that fill is written to employee_history as
--        'code_assigned';
--      * an upload may never overwrite a code that already has a value — the value is
--        put back before any identifier is written, so a refused code leaves no trace in
--        the identity history and the display uid is recomputed from the accepted code;
--      * only a manual edit (app.manual_edit = 'on', set by edit_master_core /
--        edit_employee_profile) may change a filled code.
--   2. confirm_account_transfer() / apply_due_company_transfers(): the
--      'uid_collision' block is replaced by a person check. Two people in one account
--      may legitimately share a code, so a code collision must not stop a transfer;
--      what must never happen is a second row for the same person in the target
--      account.
--
-- Rollback: re-run the previous definitions —
--   supabase/migrations/20261128000001_person_identity_and_numbers.sql (identity trigger)
--   supabase/migrations/20261125000006_transfer_effective_dating.sql (both transfer functions)
-- (both are CREATE OR REPLACE, so re-running them restores the old bodies).

BEGIN;

CREATE OR REPLACE FUNCTION public.assign_employee_identity() RETURNS TRIGGER LANGUAGE plpgsql AS $fn$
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
    v_promotion  BOOLEAN := FALSE;
    v_prefix     TEXT;
BEGIN
    v_nid  := NULLIF(REGEXP_REPLACE(COALESCE(NEW.national_id, ''), '[^0-9]', '', 'g'), '');
    IF v_nid IS NOT NULL AND LENGTH(v_nid) <> 14 THEN v_nid := NULL; END IF;
    v_code := NULLIF(REGEXP_REPLACE(COALESCE(NEW.employee_code, ''), '[^0-9a-zA-Z]', '', 'g'), '');

    -- 0) The code is a value, not an identity (owner rule 2026-12-15).
    --    An upload may fill an empty code — that is how a new employee («النيو») is
    --    promoted to his code on the SAME record — but it may never overwrite a code
    --    that already has a value. Only a manual edit changes a filled code.
    IF TG_OP = 'UPDATE' AND NEW.employee_code IS DISTINCT FROM OLD.employee_code
       AND COALESCE(current_setting('app.manual_edit', true), '') <> 'on' THEN
        IF NULLIF(btrim(COALESCE(OLD.employee_code, '')), '') IS NOT NULL THEN
            NEW.employee_code := OLD.employee_code;
            v_code := NULLIF(REGEXP_REPLACE(COALESCE(NEW.employee_code, ''), '[^0-9a-zA-Z]', '', 'g'), '');
            -- the display label was derived from the refused code; rebuild it from the
            -- accepted one so the row never shows a code it does not have
            v_prefix := COALESCE((SELECT account_code FROM public.company_accounts WHERE id = NEW.account_id), 'UNASSIGNED');
            IF v_code IS NOT NULL THEN
                NEW.account_employee_uid := v_prefix || '-' || v_code;
            ELSIF v_nid IS NOT NULL THEN
                NEW.account_employee_uid := v_prefix || '-NID' || v_nid;
            ELSE
                NEW.account_employee_uid := v_prefix || '-ID' || SUBSTRING(COALESCE(NEW.id::text, gen_random_uuid()::text), 1, 8);
            END IF;
        ELSE
            v_promotion := TRUE;
        END IF;
    END IF;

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

    -- 3) Employee code identifier (per account, history kept; not unique).
    IF TG_OP = 'UPDATE' AND OLD.account_id IS NOT NULL AND NEW.account_id IS DISTINCT FROM OLD.account_id THEN
        UPDATE public.person_identifiers
           SET is_current = FALSE, valid_to = NOW(), reason = 'account_transfer'
         WHERE person_id = v_person AND kind = 'employee_code'
           AND account_id = OLD.account_id AND is_current;
    END IF;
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

    -- 4b) A promotion has its own history row: the code that was empty now has a value.
    IF v_promotion AND TG_OP = 'UPDATE' AND v_code IS NOT NULL THEN
        INSERT INTO public.employee_history(employee_id, change_type, from_employee_code, to_employee_code,
            changed_fields, old_values, new_values, change_reason, confirmed_by, effective_date)
        VALUES (OLD.id, 'code_assigned', OLD.employee_code, NEW.employee_code, ARRAY['employee_code'],
            jsonb_build_object('employee_code', OLD.employee_code),
            jsonb_build_object('employee_code', NEW.employee_code),
            COALESCE(NULLIF(current_setting('app.change_reason', true), ''),
                     'promotion: first code assigned to a new employee'),
            COALESCE(v_by, 'upload (filled while empty)'), CURRENT_DATE);
    END IF;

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
$fn$;

-- ── Transfers: the person, not the code, decides ──────────────────────────
CREATE OR REPLACE FUNCTION public.confirm_account_transfer(p_employee_id uuid, p_to_company_account text, p_effective_date date DEFAULT NULL::date, p_change_type text DEFAULT 'account_transfer'::text, p_change_reason text DEFAULT NULL::text, p_notes text DEFAULT NULL::text, p_confirmed_by text DEFAULT NULL::text, p_expected_current_company text DEFAULT NULL::text, p_import_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb LANGUAGE plpgsql AS $function$
DECLARE
    v_emp public.employees_master%ROWTYPE;
    v_target_code TEXT;
    v_target_id INTEGER;
    v_canonical TEXT;
    v_current_canonical TEXT;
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

    SELECT id, account_code INTO v_target_id, v_target_code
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

    -- The code is not an identity: two people in one account may share it, so a code
    -- collision is not a reason to block. A second row for the SAME person in the
    -- target account is.
    IF EXISTS (
        SELECT 1 FROM public.employees_master m
        WHERE m.person_id = v_emp.person_id AND m.id <> v_emp.id AND m.account_id = v_target_id
    ) THEN
        RETURN jsonb_build_object('success', false, 'error', 'person_already_in_account',
                                  'person_uid', v_emp.person_uid, 'target_account', v_target_code);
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
$function$;

CREATE OR REPLACE FUNCTION public.apply_due_company_transfers(p_employee_id uuid)
 RETURNS jsonb LANGUAGE plpgsql AS $function$
DECLARE
    v_emp public.employees_master%ROWTYPE;
    v_current TEXT;
    v_target_id INTEGER;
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

    SELECT id INTO v_target_id FROM public.company_accounts
     WHERE account_code = UPPER(TRIM(v_current))
        OR TRIM(v_current) = ANY(aliases)
        OR LOWER(TRIM(v_current)) = ANY(aliases)
     LIMIT 1;

    -- Same rule as confirm_account_transfer: the person, not the code, decides.
    IF v_target_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.employees_master m
        WHERE m.person_id = v_emp.person_id AND m.id <> p_employee_id AND m.account_id = v_target_id
    ) THEN
        RETURN jsonb_build_object('changed', false, 'error', 'person_already_in_account_at_maturity',
                                  'person_uid', v_emp.person_uid, 'target_account', v_current);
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
$function$;

COMMIT;
