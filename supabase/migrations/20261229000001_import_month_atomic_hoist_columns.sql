-- القفل + الفحص + الإدراج في transaction واحدة: الـ advisory lock في lock_month_if_empty
-- بيتحرر بعد الدالة، فالرفعان المتزامنان ممكن يعدّوا الفحص. دي RPC ذرية.
-- (DeepSeek, تقييم a2085df، البند ٣ / اختبار ٧.)
CREATE OR REPLACE FUNCTION public.import_month_atomic(
  p_table TEXT, p_import_id UUID, p_rows JSONB,
  p_account INT, p_year INT, p_month INT
)
RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE
  v_count INT; v_inserted INT := 0; v_refused JSONB := '[]'::jsonb;
  v_cols TEXT; v_vals TEXT;
  r JSONB;
BEGIN
  IF p_table NOT IN ('monthly_payroll_records', 'monthly_insurance_records') THEN
    RAISE EXCEPTION 'unsupported table %', p_table;
  END IF;

  -- القفل: يمنع أي import تاني لنفس (account, year, month)
  PERFORM pg_advisory_xact_lock(hashtext('month|' || COALESCE(p_account::text, 'null') || '|' || p_year || '|' || p_month));

  -- الفحص: الشهر موجود؟ (باستثناء المؤرشف)
  EXECUTE format('SELECT COUNT(*) FROM public.%I WHERE account_id = $1 AND period_year = $2 AND period_month = $3 AND is_archived = FALSE', p_table)
    INTO v_count USING p_account, p_year, p_month;
  IF v_count > 0 THEN
    RETURN jsonb_build_object('status', 'month_exists', 'inserted', 0, 'refused', '[]'::jsonb);
  END IF;

  -- قائمة الأعمدة تُحسب مرة واحدة قبل اللوب: كانت تُقرأ من information_schema
  -- مرتين لكل صف، وهو ما جعل شهرًا كاملًا (4,719 صف) يتجاوز مهلة 8 ثوانٍ فيُلغى كله.
  SELECT string_agg(quote_ident(column_name), ',' ORDER BY ordinal_position),
         string_agg(
           CASE WHEN column_name = 'import_id' THEN format('COALESCE(r.%I, $2)', column_name)
                WHEN column_name = 'is_archived' THEN 'COALESCE(r.is_archived, false)'
                ELSE format('r.%I', column_name) END,
           ',' ORDER BY ordinal_position)
    INTO v_cols, v_vals
  FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = p_table
    AND column_name NOT IN ('id','identity_key','row_key','created_at');

  -- الإدراج: صف صف، مع تسجيل الفاشل
  FOR r IN SELECT * FROM jsonb_array_elements(COALESCE(p_rows, '[]'::jsonb)) LOOP
    BEGIN
      EXECUTE format(
        'INSERT INTO public.%I (%s) SELECT %s FROM jsonb_populate_record(NULL::public.%I, $1) AS r',
        p_table, v_cols, v_vals, p_table
      ) USING r, p_import_id;
      v_inserted := v_inserted + 1;
    EXCEPTION WHEN OTHERS THEN
      v_refused := v_refused || jsonb_build_object(
        'source_row', r->>'source_row', 'national_id', r->>'national_id',
        'employee_name', r->>'employee_name', 'error', SQLERRM);
    END;
  END LOOP;

  RETURN jsonb_build_object('status', 'ok', 'inserted', v_inserted, 'refused', v_refused);
END $$;
REVOKE EXECUTE ON FUNCTION public.import_month_atomic(TEXT, UUID, JSONB, INT, INT, INT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.import_month_atomic(TEXT, UUID, JSONB, INT, INT, INT) TO service_role;

-- سقف زمني للدالة وحدها: الشهر الكامل (7,500 صف) بيتكتب في ثوانٍ، والحد الافتراضي
-- للقاعدة 8 ثوانٍ كان بيلغي الكتابة كلها. الحد ده بيسري على استدعاء الدالة بس.
ALTER FUNCTION public.import_month_atomic(TEXT, UUID, JSONB, INT, INT, INT) SET statement_timeout = '120s';
