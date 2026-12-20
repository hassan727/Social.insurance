-- Identity without a national ID: the code and the name, inside the account.
--
-- Owner rule (Hassan, 2026-12-20): «بما إني اخترت الأكونت ورفعت الملف، يبقى كود الأداء
-- والرقم القومي والاسم مرتبطين بالموظف في الأكونت تلقائي». A payroll file may carry no
-- national-ID column at all (May 2026), and its rows are still the same people.
--
-- assign_employee_identity() used to resolve a person by national id only, so every row
-- without one became a NEW person — a second record of a man who already exists. It now
-- falls back, before creating anyone, to the performance code the person already carries
-- in the same account: exactly one current holder of that code. A code that two people
-- share inside the account identifies nobody (codes repeat inside one company too) and
-- still ends as a new person for the import's review list. The name is not a condition
-- here, for the same reason it is not one in the import: it warns, it never decides.
--
-- Nothing else about the trigger changes: a code is still never overwritten by an upload,
-- a person is still permanent, and a national id still decides first.
--
-- Rollback: 20261220000001_identity_by_code_and_name_without_national_id.down.sql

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

    -- 1) Resolve the person: the current national id first; otherwise the code the person
    --    already carries in THIS account (one holder, same name); otherwise a new person.
    --    Owner rule 2026-12-20: inside the account the operator chose, the code and the
    --    name identify the employee when the row carries no usable national id — a row is
    --    never a new person just because its national id is missing. A code held by more
    --    than one person in the account identifies nobody (it repeats inside one company
    --    too), so it falls through to a new person and the import's review list.
    IF v_person IS NULL AND v_nid IS NOT NULL THEN
        SELECT person_id INTO v_person FROM public.person_identifiers
        WHERE kind = 'national_id' AND value = v_nid AND is_current;
    END IF;
    IF v_person IS NULL AND v_nid IS NULL AND v_code IS NOT NULL AND NEW.account_id IS NOT NULL THEN
        SELECT (array_agg(pid.person_id))[1] INTO v_person
        FROM public.person_identifiers pid
        WHERE pid.kind = 'employee_code'
          AND pid.value = v_code
          AND pid.account_id = NEW.account_id
          AND pid.is_current
        HAVING count(*) = 1;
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

COMMIT;
