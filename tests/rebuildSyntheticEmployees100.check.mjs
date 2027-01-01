import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createImportPreview } from '../lib/rebuild/importPreview.ts';
import { parseWorkbook } from '../lib/rebuild/workbookParser.ts';
import { resolveIdentity } from '../lib/rebuild/identity.ts';
import { getSourceDefinition } from '../lib/rebuild/sourceRegistry.ts';

const fixture = new URL('./fixtures/synthetic-employees-100.csv', import.meta.url);
const csv = readFileSync(fixture, 'utf8').trimEnd();
const parsedWorkbook = parseWorkbook('synthetic-employees-100.csv', new TextEncoder().encode(csv));
assert.equal(parsedWorkbook.fileType, 'csv');
assert.equal(parsedWorkbook.sheets.length, 1);
const matrix = parsedWorkbook.sheets[0].rows;

assert.equal(matrix.length, 101, 'fixture has one header and exactly 100 synthetic rows');
assert.equal(matrix[0][0], 'الكود');
assert.equal(matrix[0][2], 'الرقم القومي');

const nationalId = (n) => '9999999999' + String(n).padStart(4, '0');
const existing = [];

// 30 ordinary employees already in EG.
for (let i = 1; i <= 30; i++) {
  existing.push({ id: `eg-existing-${i}`, nationalId: nationalId(i), accountId: 'EG', employeeCode: String(1000 + i) });
}

// 10 IDs intentionally duplicated in the existing master: they must go to review.
for (let i = 71; i <= 80; i++) {
  existing.push({ id: `duplicate-a-${i}`, nationalId: nationalId(i), accountId: 'EG', employeeCode: `A${i}` });
  existing.push({ id: `duplicate-b-${i}`, nationalId: nationalId(i), accountId: 'EG', employeeCode: `B${i}` });
}

// 10 new NIDs reuse an EG employee code: code collision must never attach them.
for (let i = 81; i <= 90; i++) {
  existing.push({ id: `code-holder-${i}`, nationalId: nationalId(200 + i), accountId: 'EG', employeeCode: String(1000 + i) });
}

// 10 people already exist in MG. Their same NID must resolve the person, not
// create a second person just because this import belongs to EG.
for (let i = 91; i <= 100; i++) {
  existing.push({ id: `mg-existing-${i}`, nationalId: nationalId(i), accountId: 'MG', employeeCode: String(1000 + i) });
}

const databaseSource = getSourceDefinition('eg.database');
assert.ok(databaseSource);
const preview = createImportPreview(matrix, databaseSource, existing);

assert.equal(preview.header.status, 'found');
assert.equal(preview.rows.length, 100);
assert.deepEqual(preview.counts, {
  readyExisting: 40,
  readyNewPerson: 30,
  review: 30,
  blank: 0,
  totals: 0,
});

for (const row of preview.rows) {
  assert.equal(row.rowStatus, 'ready', `source row ${row.sourceRowNumber} is staged without structural errors`);
}
assert.equal(preview.rows[0].sourceRowNumber, 2, 'source row numbering starts after the header');
assert.equal(preview.rows[99].sourceRowNumber, 101, 'source row numbering preserves the original row');

for (let i = 0; i < 30; i++) {
  assert.equal(preview.rows[i].finalStatus, 'ready_existing');
  assert.equal(preview.rows[i].identity?.kind, 'matched');
}
for (let i = 30; i < 45; i++) {
  assert.equal(preview.rows[i].finalStatus, 'ready_new_person');
  assert.equal(preview.rows[i].identity?.kind, 'new_person');
}
for (let i = 45; i < 60; i++) {
  assert.equal(preview.rows[i].finalStatus, 'ready_new_person');
}
for (let i = 60; i < 70; i++) {
  assert.equal(preview.rows[i].finalStatus, 'review');
  assert.equal(preview.rows[i].identity?.kind, 'review');
}
for (let i = 70; i < 80; i++) {
  assert.equal(preview.rows[i].finalStatus, 'review');
  assert.equal(preview.rows[i].identity?.kind, 'review');
  assert.equal(preview.rows[i].identity?.kind === 'review' ? preview.rows[i].identity.reason : '', 'duplicate_national_id');
}
for (let i = 80; i < 90; i++) {
  assert.equal(preview.rows[i].finalStatus, 'review');
  assert.equal(preview.rows[i].identity?.kind, 'review');
  assert.equal(preview.rows[i].identity?.kind === 'review' ? preview.rows[i].identity.reason : '', 'code_conflict');
}
for (let i = 90; i < 100; i++) {
  assert.equal(preview.rows[i].finalStatus, 'ready_existing');
  assert.equal(preview.rows[i].identity?.kind, 'matched');
  assert.equal(preview.rows[i].identity?.kind === 'matched' ? preview.rows[i].identity.matchedBy : '', 'national_id');
}

// RES rows containing only '-' as a name and a national ID remain eligible as
// pending identities; the resignation row does not require a name or code.
const resignationSource = getSourceDefinition('eg.res');
assert.ok(resignationSource);
const resignationRows = matrix.slice(31, 46);
const resignationMatrix = [matrix[0], ...resignationRows];
const resignationPreview = createImportPreview(resignationMatrix, resignationSource, existing);
assert.equal(resignationPreview.rows.length, 15);
assert.equal(resignationPreview.counts.readyNewPerson, 15);
assert.ok(resignationPreview.rows.every((row) => row.values.employee_name === '-'));
assert.ok(resignationPreview.rows.every((row) => row.values.last_work_day === '2026-11-29'));

// Account codes are scoped: an MG-only code is never enough to attach a code-only
// row to an EG employee. A national ID, however, identifies the same person.
const codeOnlyAcrossAccounts = resolveIdentity(
  { nationalId: null, accountId: 'EG', employeeCode: 'MG-ONLY-77' },
  [{ id: 'mg-code-only', nationalId: nationalId(777), accountId: 'MG', employeeCode: 'MG-ONLY-77' }],
);
assert.equal(codeOnlyAcrossAccounts.kind, 'review');
assert.equal(codeOnlyAcrossAccounts.kind === 'review' ? codeOnlyAcrossAccounts.reason : '', 'not_found');

console.log('PASS 100 synthetic employee import-preview scenarios (dry-run only)');
