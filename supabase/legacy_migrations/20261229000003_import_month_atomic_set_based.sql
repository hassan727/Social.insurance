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
  v_pairs JSONB[] := '{}';
  v_sig TEXT; v_cols TEXT; v_vals TEXT;
  v_group JSONB; v_queue JSONB[]; v_chunk JSONB; v_mid INT;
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

  -- أعمدة الجدول مرة واحدة.
  SELECT array_agg(column_name) INTO v_table_cols
  FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = p_table
    AND column_name NOT IN ('id','identity_key','row_key','created_at');

  -- كل صف ومجموعة أعمدته (تقاطع مفاتيح الصف مع أعمدة الجدول)، مرة واحدة للدفعة كلها.
  v_pairs := ARRAY(
    SELECT jsonb_build_object('sig', COALESCE(s.sig, ''), 'row', e.row)
    FROM jsonb_array_elements(COALESCE(p_rows, '[]'::jsonb)) AS e(row)
    CROSS JOIN LATERAL (
      SELECT (SELECT string_agg(k, ',' ORDER BY k)
                FROM jsonb_object_keys(e.row) AS k
               WHERE k = ANY (v_table_cols)) AS sig
    ) s
  );

  -- قالب إدراج واحد لكل مجموعة أعمدة مختلفة: الأعمدة اللي في الصف بس.
  -- أي عمود مش في الصف بياخد قيمته الافتراضية من القاعدة، وأي مفتاح في الملف
  -- مش عمود في الجدول بيتجاهل.
  FOR v_sig, v_cols, v_vals IN
    SELECT d.sig,
           string_agg(quote_ident(d.k), ',' ORDER BY d.k),
           string_agg(format('r.%I', d.k), ',' ORDER BY d.k)
    FROM (
      SELECT DISTINCT p->>'sig' AS sig, k
      FROM unnest(v_pairs) AS p
      CROSS JOIN LATERAL jsonb_object_keys(p->'row') AS k
      WHERE k = ANY (v_table_cols)
    ) d
    GROUP BY d.sig
  LOOP
    SELECT COALESCE(jsonb_agg(p->'row' ORDER BY ord), '[]'::jsonb) INTO v_group
    FROM unnest(v_pairs) WITH ORDINALITY AS u(p, ord)
    WHERE p->>'sig' = v_sig;

    IF v_cols IS NULL THEN
      FOR r IN SELECT * FROM jsonb_array_elements(v_group) LOOP
        v_refused := v_refused || jsonb_build_object(
          'source_row', r->>'source_row', 'national_id', r->>'national_id',
          'employee_name', r->>'employee_name',
          'error', 'الصف لا يحتوي أي عمود معروف في الجدول');
      END LOOP;
      CONTINUE;
    END IF;

    -- جملة واحدة لكل قالب: الصفوف كلها في INSERT واحد (jsonb_populate_recordset).
    -- لو الجملة فشلت تتقسم نصين وتتعاد، لحد ما الصف المرفوض يبقى لوحده ويتسجل
    -- برسالة القاعدة — نفس منطق بوابة الكتابة، وبلا subtransaction لكل صف.
    v_queue := ARRAY[v_group];
    WHILE COALESCE(array_length(v_queue, 1), 0) > 0 LOOP
      v_chunk := v_queue[1];
      v_queue := v_queue[2:];
      BEGIN
        EXECUTE format(
          'INSERT INTO public.%I (%s) SELECT %s FROM jsonb_populate_recordset(NULL::public.%I, $1) AS r',
          p_table, v_cols, v_vals, p_table
        ) USING v_chunk;
        v_inserted := v_inserted + jsonb_array_length(v_chunk);
      EXCEPTION WHEN OTHERS THEN
        IF jsonb_array_length(v_chunk) = 1 THEN
          r := v_chunk->0;
          v_refused := v_refused || jsonb_build_object(
            'source_row', r->>'source_row', 'national_id', r->>'national_id',
            'employee_name', r->>'employee_name', 'error', SQLERRM);
        ELSE
          v_mid := jsonb_array_length(v_chunk) / 2;
          v_queue := v_queue || ARRAY[
            (SELECT COALESCE(jsonb_agg(x), '[]'::jsonb) FROM (SELECT jsonb_array_elements(v_chunk) AS x LIMIT v_mid) a),
            (SELECT COALESCE(jsonb_agg(x), '[]'::jsonb) FROM (SELECT jsonb_array_elements(v_chunk) AS x OFFSET v_mid) b)
          ];
        END IF;
      END;
    END LOOP;
  END LOOP;

  RETURN jsonb_build_object('status', 'ok', 'inserted', v_inserted, 'refused', v_refused);
END $$;
REVOKE EXECUTE ON FUNCTION public.import_month_atomic(TEXT, UUID, JSONB, INT, INT, INT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.import_month_atomic(TEXT, UUID, JSONB, INT, INT, INT) TO service_role;

-- مفيش سقف زمني: الشهر الكامل بيتكتب في جملة واحدة، فالـ8 ثوانٍ الافتراضية كافية.
ALTER FUNCTION public.import_month_atomic(TEXT, UUID, JSONB, INT, INT, INT) RESET statement_timeout;
