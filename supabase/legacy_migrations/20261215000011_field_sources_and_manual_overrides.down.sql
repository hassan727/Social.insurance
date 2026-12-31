-- Reversal of 20261215000011_field_sources_and_manual_overrides.sql
--
-- Removes the value-source layer and the manual override layer, and puts
-- apply_conflict_decision back to its previous behaviour. The master columns
-- keep whatever value they hold right now: nothing is recomputed and no imported
-- value is written back, because a reversal must not invent data.
--
-- Nothing is deleted from sheet_data, import_logs or employee_history: the import
-- record stays as it is.

begin;

-- 1. triggers
drop trigger if exists zzz_employees_master_manual_override on public.employees_master;
drop trigger if exists zzy_employees_master_overrides        on public.employees_master;
drop trigger if exists trg_employee_manual_overrides_touch   on public.employee_manual_overrides;
drop trigger if exists trg_employee_field_map_keys           on public.employee_field_map;

-- 2. functions added by the migration
drop function if exists public.cancel_manual_override(uuid, text, text);
drop function if exists public.set_manual_override(uuid, text, text, text, text);
drop function if exists public.write_manual_value(uuid, text, text, text, text, uuid, text);
drop function if exists public.record_manual_edit_as_override();
drop function if exists public.write_manual_value_with_baseline(uuid,text,text,text,text,uuid,text,boolean,text);
drop function if exists public.rebuild_employee_override_triggers();
drop function if exists public.enforce_manual_overrides();
drop function if exists public.employee_override_columns();
drop function if exists public.employee_effective_fields(uuid);
drop function if exists public.preview_field_sources(integer);
drop function if exists public.employee_field_import_history(uuid, text);
drop function if exists public.computed_field_sources(uuid);
drop function if exists public.field_source_value(uuid,text,integer);
drop function if exists public.employee_card_source_rule(text);
drop function if exists public.computed_field_sources(uuid[]);
drop function if exists public.refresh_field_keys(text);
drop function if exists public.employee_field_map_keep_keys();
drop function if exists public.touch_employee_manual_overrides();

-- 3. tables
drop table if exists public.employee_manual_overrides;
drop table if exists public.employee_field_key;
drop table if exists public.employee_field_map;

-- 4. helpers
drop function if exists public.same_field_value(text, text);
drop function if exists public.norm_field_value(text);
drop function if exists public.norm_sheet_key(text);

-- 5. put the conflict decision back the way it was (plain write + conflict_resolved)
create or replace function public.apply_conflict_decision(
    conflict_id_param UUID,
    decision TEXT,
    merged_val TEXT DEFAULT NULL,
    reviewed_by_param TEXT DEFAULT 'User'
)
RETURNS BOOLEAN AS $$
DECLARE
    cf RECORD;
    final_value TEXT;
BEGIN
    SELECT * INTO cf FROM field_conflicts WHERE id = conflict_id_param AND status = 'pending';
    IF NOT FOUND THEN
        RAISE EXCEPTION 'التعارض غير موجود أو تمت معالجته بالفعل: %', conflict_id_param;
    END IF;

    IF decision = 'approved' THEN
        final_value := cf.proposed_value;
    ELSIF decision = 'rejected' THEN
        final_value := cf.current_value;
    ELSIF decision = 'merged' THEN
        final_value := merged_val;
    ELSE
        RAISE EXCEPTION 'قرار غير معروف: %', decision;
    END IF;

    IF decision IN ('approved', 'merged') AND final_value IS NOT NULL THEN
        EXECUTE format(
            'UPDATE employees_master SET %I = $1, last_updated_at = NOW() WHERE id = $2',
            cf.field_name
        ) USING final_value, cf.employee_id;

        INSERT INTO employee_history(
            employee_id, change_type, changed_fields, old_values, new_values
        ) VALUES (
            cf.employee_id,
            'conflict_resolved',
            ARRAY[cf.field_name],
            jsonb_build_object(cf.field_name, cf.current_value),
            jsonb_build_object(cf.field_name, final_value)
        );
    END IF;

    UPDATE field_conflicts
    SET status = decision,
        merged_value = merged_val,
        reviewed_by = reviewed_by_param,
        reviewed_at = NOW()
    WHERE id = conflict_id_param;

    RETURN TRUE;
END;
$$ LANGUAGE plpgsql;

COMMENT ON FUNCTION apply_conflict_decision IS
    'يطبق قرار المراجعة (قبول/رفض/دمج) على employees_master ويسجل في التاريخ';

commit;
