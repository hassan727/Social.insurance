import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { SOURCE_REGISTRY, serializeSourceFieldSchema } from '../lib/rebuild/sourceRegistry.ts';

const result = spawnSync(
  process.execPath,
  ['--experimental-strip-types', 'scripts/generate-source-field-schema-sync.mjs'],
  { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
);

assert.equal(
  result.status,
  0,
  `source field schema generator must execute successfully: ${result.stderr || result.stdout}`,
);

const sql = result.stdout;
assert.match(sql, /^-- Generated from lib\/rebuild\/sourceRegistry\.ts/m);
assert.match(sql, /begin;[\s\S]*do \$sync\$[\s\S]*commit;/i);
assert.match(sql, /SOURCE_REGISTRY_DATABASE_DRIFT/);
assert.match(sql, /SOURCE_REGISTRY_DATABASE_COUNT_MISMATCH/);

const payloadMatch = sql.match(/jsonb_array_elements\('((?:''|[^'])*)'::jsonb\)/);
assert.ok(payloadMatch, 'generated SQL must contain one safely quoted JSON registry payload');
const payload = JSON.parse(payloadMatch[1].replaceAll("''", "'"));

const expected = SOURCE_REGISTRY.map((source) => ({
  id: source.id,
  company_code: source.company,
  spreadsheet_key: source.spreadsheet,
  tab_name: source.tab,
  source_kind: source.kind,
  authority: source.authority,
  is_enabled: source.enabled,
  field_schema: serializeSourceFieldSchema(source),
}));

assert.deepEqual(payload, expected, 'generated SQL payload must exactly preserve all 27 registry definitions');
assert.equal(payload.length, 27);
assert.equal(new Set(payload.map((source) => source.id)).size, 27);
assert.match(sql, /set field_schema = item -> 'field_schema'/);
assert.doesNotMatch(sql, /\bdrop\s+table\b|\bdelete\s+from\b/i);

console.log('PASS source field schema SQL generator output');
