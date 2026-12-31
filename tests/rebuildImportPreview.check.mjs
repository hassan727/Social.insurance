import assert from 'node:assert/strict';
import { createImportPreview } from '../lib/rebuild/importPreview.ts';
import { getSourceDefinition } from '../lib/rebuild/sourceRegistry.ts';

const source = getSourceDefinition('eg.database');
assert.ok(source);
const existing = [{
  id: 'person-1',
  nationalId: '29901011234567',
  accountId: 'EG',
  employeeCode: '100',
}];

const preview = createImportPreview([
  ['كشف بيانات'],
  ['الكود', 'الاسم', 'الرقم القومي', 'الوظيفة'],
  ['100', 'موظف موجود', '29901011234567', 'محاسب'],
  ['101', 'موظف جديد', '30101011234567', 'فني'],
  ['102', 'بدون قومي', '', 'عامل'],
], source, existing);

assert.equal(preview.header.status, 'found');
assert.equal(preview.counts.readyExisting, 1);
assert.equal(preview.counts.readyNewPerson, 1);
assert.equal(preview.counts.review, 1);
assert.equal(preview.rows[0].finalStatus, 'ready_existing');
assert.equal(preview.rows[1].finalStatus, 'ready_new_person');
assert.equal(preview.rows[2].finalStatus, 'review');
assert.ok(preview.rows[2].reasons.some((reason) => reason.includes('not_found')));

const noHeader = createImportPreview([['no useful columns']], source, existing);
assert.equal(noHeader.header.status, 'not_found');
assert.equal(noHeader.rows.length, 0);

const payrollSource = getSourceDefinition('eg.monthly-payroll');
assert.ok(payrollSource);
const codeOnlyPayroll = createImportPreview([
  ['الكود', 'الاسم', 'صافى التحويل'],
  ['200', 'موظف من ملف المرتبات', '12500'],
], payrollSource, existing);
assert.equal(codeOnlyPayroll.header.status, 'found');
assert.equal(codeOnlyPayroll.counts.review, 1);
assert.equal(codeOnlyPayroll.rows[0].finalStatus, 'review');
assert.ok(codeOnlyPayroll.rows[0].reasons.some((reason) => reason.includes('identity:')));

console.log('PASS rebuild import preview');
