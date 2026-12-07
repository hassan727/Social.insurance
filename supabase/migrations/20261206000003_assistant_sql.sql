-- The only way the assistant reaches the database. Every query the model writes
-- goes through here: one SELECT or WITH, nothing else, inside a read-only
-- transaction with a five second statement timeout and a row cap. A write is
-- refused by Postgres itself, not by an instruction in a prompt.

create or replace function public.assistant_sql(p_sql text, p_max_rows int default 200)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_sql text := btrim(coalesce(p_sql, ''));
  v_rows jsonb;
  v_total bigint;
  v_limit int := least(greatest(coalesce(p_max_rows, 200), 1), 500);
begin
  if v_sql = '' then
    raise exception 'الاستعلام فاضي';
  end if;
  v_sql := rtrim(v_sql, ' ;');
  if position(';' in v_sql) > 0 then
    raise exception 'استعلام واحد بس مسموح';
  end if;
  if v_sql !~* '^(select|with)\s' then
    raise exception 'قراءة فقط: الاستعلام لازم يبدأ بـ SELECT أو WITH';
  end if;
  if v_sql ~* '\m(insert|update|delete|truncate|drop|alter|create|grant|revoke|copy|vacuum|analyze|comment|merge|call|do|execute|lock|refresh|reindex)\M' then
    raise exception 'قراءة فقط: ممنوع أي أمر كتابة';
  end if;
  if v_sql ~* '\m(pg_catalog|information_schema|pg_authid|pg_shadow|pg_read_file|pg_ls_dir|dblink|lo_import|lo_export|set_config|pg_terminate_backend)\M' then
    raise exception 'قراءة فقط: الكتالوجات والدوال دي غير متاحة';
  end if;

  -- Postgres refuses any write from here on, whatever the text of the query.
  execute 'set transaction read only';
  perform set_config('statement_timeout', '5000', true);

  execute format('select count(*) from (%s) q', v_sql) into v_total;
  execute format('select coalesce(jsonb_agg(t), ''[]''::jsonb) from (select * from (%s) q limit %s) t', v_sql, v_limit)
    into v_rows;

  return jsonb_build_object(
    'rows', v_rows,
    'returned', jsonb_array_length(v_rows),
    'total', coalesce(v_total, 0),
    'cap', v_limit
  );
end
$function$;

grant execute on function public.assistant_sql(text, int) to service_role;
