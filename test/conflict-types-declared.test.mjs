// The conflict queue is the only place a refused import row can be reviewed, and
// matching_conflicts.conflict_type is a closed list enforced by a CHECK
// constraint. On 2026-12-15 the import path wrote two types that were not in the
// list ('invalid_national_id', 'cross_account_national_id'): PostgreSQL rejected
// every insert, the import counted them as queued anyway, and 11,728 refused
// payroll rows disappeared from the review screen without a trace.
//
// This test holds the two sides together with no database: every type the code
// writes, and every type the review API knows how to label, must be in the list
// declared by the newest migration.
import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';

const ROOT = new URL('..', import.meta.url).pathname;
const MIG_DIR = join(ROOT, 'supabase/migrations');
let failures = 0;
const check = (name, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  (' + extra + ')' : ''}`);
  if (!cond) failures++;
};

// 1. The declared list, from the newest migration that (re)defines it.
const migrationFiles = readdirSync(MIG_DIR).filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql')).sort();
let declared = null;
let declaredIn = '';
for (const f of migrationFiles) {
  const sql = readFileSync(join(MIG_DIR, f), 'utf8');
  if (!/matching_conflicts_type_check/.test(sql)) continue;
  const blocks = [...sql.matchAll(/conflict_type\s*(?:in\s*\(|= ANY \(ARRAY\[)([\s\S]*?)(?:\)|\]\))/g)];
  if (!blocks.length) continue;
  const last = blocks[blocks.length - 1][1];
  declared = new Set([...last.matchAll(/'([a-z0-9_]+)'/g)].map((m) => m[1]));
  declaredIn = f;
}
check('the closed list of conflict types is declared somewhere', !!declared && declared.size > 0, declaredIn);
check(
  'the newest list keeps every type the older migrations allowed',
  !!declared && ['import_no_national_id', 'import_code_conflict', 'code_nid_conflict', 'duplicate_person_variant'].every((t) => declared.has(t)),
  declared ? `${declared.size} types` : ''
);

// 2. Every type the import engine writes.
const engine = readFileSync(join(ROOT, 'lib/smartImportService.ts'), 'utf8');
const written = new Set([...engine.matchAll(/recordConflict\(\s*'([a-z_]+)'/g)].map((m) => m[1]));
check('the import engine writes at least one conflict type', written.size > 0, [...written].join(', '));
for (const t of written) check(`import writes a declared type: ${t}`, !!declared?.has(t));

// 3. Every type the review API can label and settle.
const route = readFileSync(join(ROOT, 'app/api/conflicts/route.ts'), 'utf8');
const labelled = new Set([...route.matchAll(/^\s{2}([a-z0-9_]+):\s*\{\s*$/gm)].map((m) => m[1]));
check('the review API labels at least one type', labelled.size > 0, `${labelled.size} specs`);
for (const t of labelled) check(`review API labels a declared type: ${t}`, !!declared?.has(t));
// The other direction matters too: a declared type with no spec reaches the
// review screen with its raw English name, which is what the operator saw.
for (const t of declared ?? []) check(`declared type has a label: ${t}`, labelled.has(t));

// 4. A refused row must never be counted as queued when the queue rejected it.
check(
  'the queue write reports its own failure instead of counting a lost row',
  /conflictsWritten\+\+[\s\S]{0,400}?if\s*\(error\)/.test(engine) || /if\s*\(error\)[\s\S]{0,400}?conflictsWritten\+\+/.test(engine),
  'recordConflict checks the insert error'
);

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
