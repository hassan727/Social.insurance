import { SOURCE_REGISTRY, serializeSourceFieldSchema } from '../lib/rebuild/sourceRegistry.ts';

const payload = SOURCE_REGISTRY.map((source) => ({
  id: source.id,
  company_code: source.company,
  spreadsheet_key: source.spreadsheet,
  tab_name: source.tab,
  source_kind: source.kind,
  authority: source.authority,
  is_enabled: source.enabled,
  field_schema: serializeSourceFieldSchema(source),
}));

const json = JSON.stringify(payload).replaceAll("'", "''");
process.stdout.write(`-- Generated from lib/rebuild/sourceRegistry.ts. Do not edit by hand.\n-- Review the generated file before applying it to any database.\n\nbegin;\ndo $sync$\ndeclare\n  item jsonb;\n  changed integer;\nbegin\n  for item in select value from jsonb_array_elements('${json}'::jsonb) loop\n    update public.source_definitions\n    set field_schema = item -> 'field_schema'\n    where id = item ->> 'id'\n      and company_code = item ->> 'company_code'\n      and spreadsheet_key = item ->> 'spreadsheet_key'\n      and tab_name = item ->> 'tab_name'\n      and source_kind = item ->> 'source_kind'\n      and authority = item ->> 'authority'\n      and is_enabled = (item ->> 'is_enabled')::boolean;\n    get diagnostics changed = row_count;\n    if changed <> 1 then\n      raise exception 'SOURCE_REGISTRY_DATABASE_DRIFT: %', item ->> 'id';\n    end if;\n  end loop;\n  if (select count(*) from public.source_definitions) <> jsonb_array_length('${json}'::jsonb) then\n    raise exception 'SOURCE_REGISTRY_DATABASE_COUNT_MISMATCH';\n  end if;\nend;\n$sync$;\ncommit;\n`);
