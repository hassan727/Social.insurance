import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const service = readFileSync(new URL('../lib/rebuild/importBatchService.ts', import.meta.url), 'utf8');
const schema = readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8');
const route = readFileSync(new URL('../app/api/rebuild/import-batches/route.ts', import.meta.url), 'utf8');
const sqlChecks = readFileSync(new URL('../supabase/tests/rebuild_assertions.sql', import.meta.url), 'utf8');

assert.match(service, /rpc\('save_import_batch_preview'/);
assert.doesNotMatch(service, /from\('import_batches'\)\s*\.insert/);
assert.doesNotMatch(service, /from\('import_rows'\)\s*\.insert/);
assert.match(schema, /create or replace function public\.save_import_batch_preview/);
assert.match(schema, /security invoker[\s\S]*?set search_path = ''/);
assert.match(schema, /on conflict \(source_definition_id, file_sha256\) do nothing/);
assert.match(schema, /revoke all on function public\.save_import_batch_preview[\s\S]*?from public, anon, authenticated/);
assert.match(schema, /grant execute on function public\.save_import_batch_preview[\s\S]*?to service_role/);

const readOnlyGuard = route.indexOf('if (isReadOnlyRebuildEnvironment())');
const bodyRead = route.indexOf('await request.json()');
assert.ok(readOnlyGuard >= 0 && bodyRead > readOnlyGuard, 'preview write guard must run before reading the request body');
assert.match(route, /status: 403/);

assert.match(sqlChecks, /TEST_FORCED_IMPORT_ROW_FAILURE/);
assert.match(sqlChecks, /REBUILD_SYNTHETIC_DUPLICATE_GUARD_FAILED/);
assert.match(sqlChecks, /REBUILD_SYNTHETIC_RESIGNATION_ROWS_LOST/);
assert.match(sqlChecks, /REBUILD_SYNTHETIC_IMPORT_CREATED_EMPLOYEES/);

console.log('PASS atomic import-batch service and database guard checks');
