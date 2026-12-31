import assert from 'node:assert/strict';
import { getSourceDefinition } from '../lib/rebuild/sourceRegistry.ts';
import { detectHeaderRow, stageSourceRows } from '../lib/rebuild/staging.ts';

const source = getSourceDefinition('eg.database');
assert.ok(source);

const sheet = [
  ['كشف بيانات العاملين'],
  ['تاريخ التحديث', '31/12/2026'],
  ['الكود', 'الاسم', 'الرقم القومي', 'الوظيفة'],
  ['1001', 'أحمد', '29901011234567', 'محاسب'],
  ['', '', '', ''],
  ['الإجمالي', '', '', ''],
];
const detected = detectHeaderRow(sheet, source);
assert.equal(detected.status, 'found');
assert.equal(detected.headerRowIndex, 2);

const staged = stageSourceRows(sheet, detected.headerRowIndex, source);
assert.equal(staged.counts.ready, 1);
assert.equal(staged.counts.blank, 1);
assert.equal(staged.counts.totals, 1);
assert.equal(staged.rows[0].sourceRowNumber, 4);
assert.equal(staged.rows[0].values.employee_code, '1001');
assert.equal(staged.rows[0].values.national_id, '29901011234567');
assert.equal(staged.rows[0].rawValues[1], 'أحمد');

const ambiguousHeader = detectHeaderRow([
  ['الكود', 'الاسم'],
  ['الكود', 'الاسم'],
], source);
assert.equal(ambiguousHeader.status, 'ambiguous');
assert.equal(ambiguousHeader.headerRowIndex, null);

assert.throws(() => stageSourceRows(sheet, 99, source), RangeError);
console.log('PASS rebuild source staging');
