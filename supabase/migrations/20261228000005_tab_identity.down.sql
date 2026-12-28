DROP FUNCTION IF EXISTS public.retry_failed_sheets(uuid, integer);
ALTER TABLE public.import_sheet_runs DROP COLUMN IF EXISTS retry_count;

DO $m$
DECLARE
    t text; v_expr text; v_idx text;
BEGIN
    FOREACH t IN ARRAY ARRAY['monthly_payroll_records','monthly_insurance_records'] LOOP
        SELECT generation_expression INTO v_expr FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = t AND column_name = 'row_key';
        IF v_expr LIKE '%source_tab_key%' THEN
            SELECT indexname INTO v_idx FROM pg_indexes
             WHERE schemaname = 'public' AND tablename = t
               AND indexdef ILIKE '%unique%' AND indexdef ILIKE '%(row_key)%';
            IF v_idx IS NOT NULL THEN EXECUTE format('DROP INDEX public.%I', v_idx); END IF;
            EXECUTE format('ALTER TABLE public.%I DROP COLUMN row_key', t);
            EXECUTE format('ALTER TABLE public.%I ADD COLUMN row_key text GENERATED ALWAYS AS (%s) STORED', t, replace(v_expr, ' || coalesce(''|t'' || source_tab_key, '''')', ''));
            EXECUTE format('CREATE UNIQUE INDEX %I ON public.%I (row_key)', coalesce(v_idx, 'uq_' || t || '_row_key'), t);
        END IF;
        EXECUTE format('ALTER TABLE public.%I DROP COLUMN IF EXISTS source_tab_key', t);
    END LOOP;
END $m$;

DROP TRIGGER IF EXISTS trg_src_tab_key_consistent ON exact_sheets.src_tab;
DROP FUNCTION IF EXISTS exact_sheets.assert_tab_key_consistent();
DROP INDEX IF EXISTS exact_sheets.idx_src_tab_key;
ALTER TABLE exact_sheets.src_tab DROP COLUMN IF EXISTS source_tab_key;
DROP FUNCTION IF EXISTS exact_sheets.tab_key_for(text);
