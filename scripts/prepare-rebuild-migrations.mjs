import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const migrationDir = 'supabase/migrations';
const schemaPath = 'supabase/schema.sql';
const marker = '-- CRM operational engine: versioned workflows, work items, immutable activity, and explainable rules.';
const expectedCoreTables = [
  'company_accounts',
  'source_definitions',
  'employees',
  'employee_accounts',
  'import_batches',
  'import_rows',
  'source_records',
  'employee_field_observations',
  'employee_contradictions',
  'employee_documents',
  'employee_resignations',
  'payroll_entries',
  'insurance_invoice_entries',
  'employee_insurance_records',
  'employee_bank_accounts',
  'insurance_form_movements',
  'medical_records',
  'employee_requests',
  'employee_deductions',
  'employee_notes',
];
const expectedOldVersions = [
  '20261231134635',
  '20261231134726',
  '20261231134740',
  '20261231134939',
  '20261231134943',
  '20261231135003',
  '20261231135102',
];

function hash(value) {
  return createHash('sha256').update(value).digest('hex');
}

function sleepOneSecond() {
  execFileSync('sleep', ['1']);
}

function newCliMigration(name) {
  const before = new Set(readdirSync(migrationDir).filter((file) => file.endsWith('.sql')));
  execFileSync('supabase', ['migration', 'new', name], { stdio: 'inherit' });
  const added = readdirSync(migrationDir)
    .filter((file) => file.endsWith('.sql') && !before.has(file));
  if (added.length !== 1) {
    throw new Error(`Supabase CLI must create exactly one migration for ${name}; found: ${added.join(', ')}`);
  }
  return join(migrationDir, added[0]);
}

function writeCoreBaseline(target) {
  const schema = readFileSync(schemaPath, 'utf8');
  const splitAt = schema.indexOf(marker);
  if (splitAt < 0) throw new Error('CRM boundary marker was not found in supabase/schema.sql');
  const core = schema.slice(0, splitAt).trimEnd() + '\n';
  const actualTables = [...core.matchAll(/create\s+table\s+public\.([a-z0-9_]+)/gi)].map((match) => match[1]);
  if (actualTables.length !== expectedCoreTables.length) {
    throw new Error(`Core table count mismatch: expected ${expectedCoreTables.length}, found ${actualTables.length}`);
  }
  for (const table of expectedCoreTables) {
    if (!actualTables.includes(table)) throw new Error(`Core baseline is missing table: ${table}`);
  }
  if (/\bcrm_[a-z0-9_]+\b/i.test(core)) throw new Error('Core baseline unexpectedly contains CRM objects');
  if (/\bdrop\s+table\b|\bdelete\s+from\b/i.test(core)) {
    throw new Error('Core baseline must not contain destructive DROP TABLE or DELETE FROM statements');
  }
  writeFileSync(target, core, 'utf8');
  return { tables: actualTables, sha256: hash(core), bytes: Buffer.byteLength(core) };
}

function resequenceCrmMigrations(originals) {
  const files = readdirSync(migrationDir).filter((file) => file.endsWith('.sql'));
  if (files.length !== originals.length + 1) {
    throw new Error(`Expected exactly seven existing CRM migrations plus the new core baseline; found ${files.length} SQL files`);
  }

  const manifest = [];
  for (let index = 0; index < originals.length; index += 1) {
    const originalName = originals[index];
    const originalPath = join(migrationDir, originalName);
    const originalSql = readFileSync(originalPath, 'utf8');
    const originalHash = hash(originalSql);
    const suffix = originalName.replace(/^\d{14}_/, '').replace(/\.sql$/, '').replace(/^crm_\d{2}_/, '');
    const safeSuffix = suffix.replace(/[^a-zA-Z0-9_]+/g, '_').replace(/^_+|_+$/g, '');
    const cliName = `crm_${String(index + 1).padStart(2, '0')}_${safeSuffix}`;

    sleepOneSecond();
    const generatedPath = newCliMigration(cliName);
    writeFileSync(generatedPath, originalSql, 'utf8');
    const generatedSql = readFileSync(generatedPath, 'utf8');
    if (hash(generatedSql) !== originalHash) {
      throw new Error(`SQL content changed while resequencing ${originalName}`);
    }
    unlinkSync(originalPath);
    manifest.push({
      original: originalName,
      generated: generatedPath,
      sha256: originalHash,
      content_unchanged: true,
    });
  }
  return manifest;
}

if (!existsSync(migrationDir)) throw new Error('supabase/migrations directory is missing');
const existingBefore = readdirSync(migrationDir).filter((file) => file.endsWith('.sql')).sort();
let originalCrmFiles;
if (existingBefore.length === expectedOldVersions.length) {
  originalCrmFiles = expectedOldVersions.map((version) => {
    const matches = existingBefore.filter((file) => file.startsWith(version + '_'));
    if (matches.length !== 1) throw new Error(`Expected exactly one original CRM migration for ${version}; found ${matches.length}`);
    return matches[0];
  });
} else if (existingBefore.length === 9) {
  const baseline = existingBefore.filter((file) => file.endsWith('_core_baseline.sql'));
  const fieldSchema = existingBefore.filter((file) => file.endsWith('_source_field_schema.sql'));
  originalCrmFiles = existingBefore.filter((file) => /_crm_\d{2}_.*\.sql$/.test(file));
  if (baseline.length !== 1 || fieldSchema.length !== 1 || originalCrmFiles.length !== 7) {
    throw new Error(`Existing prepared migration chain is not the expected 1 baseline + 7 CRM + 1 source schema; found ${existingBefore.length} files`);
  }
  // Rebuild generated wrappers from their preserved SQL bodies so reruns are deterministic.
  unlinkSync(join(migrationDir, baseline[0]));
  unlinkSync(join(migrationDir, fieldSchema[0]));
  originalCrmFiles.sort();
} else {
  throw new Error(`Expected seven original CRM migrations or a prepared nine-file chain; found ${existingBefore.length}`);
}

const corePath = newCliMigration('core_baseline');
const core = writeCoreBaseline(corePath);
sleepOneSecond();
const crm = resequenceCrmMigrations(originalCrmFiles);

sleepOneSecond();
const fieldSchemaPath = newCliMigration('source_field_schema');
const generatedFieldSchema = spawnSync(
  process.execPath,
  ['--experimental-strip-types', 'scripts/generate-source-field-schema-sync.mjs'],
  { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
);
if (generatedFieldSchema.status !== 0) {
  throw new Error(`Source field-schema generator failed: ${generatedFieldSchema.stderr || generatedFieldSchema.stdout}`);
}
writeFileSync(fieldSchemaPath, generatedFieldSchema.stdout, 'utf8');

const finalFiles = readdirSync(migrationDir).filter((file) => file.endsWith('.sql')).sort();
const versions = finalFiles.map((file) => file.slice(0, 14));
if (finalFiles.length !== 9 || new Set(versions).size !== 9) {
  throw new Error(`Expected nine uniquely timestamped migrations after preparation; found ${finalFiles.length}`);
}
for (let index = 1; index < versions.length; index += 1) {
  if (versions[index] <= versions[index - 1]) {
    throw new Error('CLI-generated migration timestamps are not strictly increasing');
  }
}
if (!finalFiles[0].endsWith('_core_baseline.sql')) {
  throw new Error('Core baseline is not the first migration after timestamp sorting');
}
if (!finalFiles.at(-1).endsWith('_source_field_schema.sql')) {
  throw new Error('Source field-schema sync is not the last migration');
}

mkdirSync('migration-artifacts', { recursive: true });
const manifest = {
  cli_version: execFileSync('supabase', ['--version'], { encoding: 'utf8' }).trim(),
  core_baseline: { file: corePath, ...core },
  crm_migrations: crm,
  source_field_schema: {
    file: fieldSchemaPath,
    sha256: hash(generatedFieldSchema.stdout),
    bytes: Buffer.byteLength(generatedFieldSchema.stdout),
  },
  final_migrations: finalFiles,
};
writeFileSync('migration-artifacts/manifest.json', JSON.stringify(manifest, null, 2) + '\n');
console.log(JSON.stringify(manifest, null, 2));
