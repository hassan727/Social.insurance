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
  v_table_cols TEXT[];
  v_templates JSONB := '{}'::jsonb;
  v_sig TEXT; v_cols TEXT; v_vals TEXT;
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

  -- أعمدة الجدول تُقرأ مرة واحدة.
  SELECT array_agg(column_name) INTO v_table_cols
  FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = p_table
    AND column_name NOT IN ('id','identity_key','row_key','created_at');

  -- قالب إدراج واحد لكل مجموعة أعمدة مختلفة موجودة فعلًا في صفوف الدفعة.
  -- جملة الـINSERT تتكتب بأعمدة الصف اللي هي أعمدة جدول بس: أي عمود مش في الصف
  -- بياخد قيمته الافتراضية من القاعدة (فعمود NOT NULL DEFAULT جديد مش بيحتاج كود)،
  -- وأي مفتاح في الملف مش عمود في الجدول بيتجاهل.
  FOR v_sig, v_cols, v_vals IN
    SELECT sig,
           string_agg(quote_ident(col), ',' ORDER BY col),
           string_agg(format('r.%I', col), ',' ORDER BY col)
    FROM (
      SELECT DISTINCT
             (SELECT string_agg(k2, ',' ORDER BY k2)
                FROM jsonb_object_keys(e.row) AS k2
               WHERE k2 = ANY (v_table_cols)) AS sig,
             k AS col
      FROM jsonb_array_elements(COALESCE(p_rows, '[]'::jsonb)) AS e(row)
      CROSS JOIN LATERAL jsonb_object_keys(e.row) AS k
      WHERE k = ANY (v_table_cols)
    ) s
    GROUP BY sig
  LOOP
    v_templates := v_templates || jsonb_build_object(
      COALESCE(v_sig, ''), jsonb_build_object('c', v_cols, 'v', v_vals));
  END LOOP;

  -- الإدراج: صف صف، مع تسجيل الفاشل
  FOR r IN SELECT * FROM jsonb_array_elements(COALESCE(p_rows, '[]'::jsonb)) LOOP
    BEGIN
      v_sig := COALESCE((SELECT string_agg(k, ',' ORDER BY k)
                           FROM jsonb_object_keys(r) AS k
                          WHERE k = ANY (v_table_cols)), '');
      v_cols := v_templates -> v_sig ->> 'c';
      v_vals := v_templates -> v_sig ->> 'v';
      IF v_cols IS NULL THEN
        RAISE EXCEPTION 'الصف لا يحتوي أي عمود معروف في الجدول';
      END IF;
      EXECUTE format(
        'INSERT INTO public.%I (%s) SELECT %s FROM jsonb_populate_record(NULL::public.%I, $1) AS r',
        p_table, v_cols, v_vals, p_table
      ) USING r;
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

-- إرجاع proconfig لحالته الأصلية (نسخة 20261229000001 المؤقتة كانت بتحط statement_timeout).
-- النسخة دي مش محتاجة سقف زمني: بتكتب الشهر الكامل في ثوانٍ.
ALTER FUNCTION public.import_month_atomic(TEXT, UUID, JSONB, INT, INT, INT) RESET statement_timeout;
