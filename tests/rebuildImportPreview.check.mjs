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

const archiveSource = getSourceDefinition('eg.archives');
assert.ok(archiveSource);
const newIdFromArchive = createImportPreview([
  ['الكود', 'الاسم', 'الرقم القومي'],
  ['300', 'ظهور أول في الأرشيف', '30201011234567'],
], archiveSource, existing);
assert.equal(newIdFromArchive.counts.readyNewPerson, 0);
assert.equal(newIdFromArchive.counts.review, 1);
assert.equal(newIdFromArchive.rows[0].finalStatus, 'review');
assert.ok(newIdFromArchive.rows[0].reasons.includes('identity:new_person_not_allowed_from_source'));

const resignationSource = getSourceDefinition('eg.res');
assert.ok(resignationSource);
const resignationOnlyPerson = createImportPreview([
  ['الكود', 'الاسم', 'الرقم القومي', 'تاريخ الاستقالة', 'اخر يوم عمل'],
  ['', '-', '30401011234567', '2026-10-01', '2026-09-30'],
], resignationSource, existing);
assert.equal(resignationOnlyPerson.counts.readyNewPerson, 1);
assert.equal(resignationOnlyPerson.rows[0].finalStatus, 'ready_new_person');
assert.equal(resignationOnlyPerson.rows[0].identity?.kind, 'new_person');

const resignationWithoutNationalId = createImportPreview([
  ['الكود', 'الاسم', 'الرقم القومي', 'تاريخ الاستقالة', 'اخر يوم عمل'],
  ['', '-', '', '2026-10-01', '2026-09-30'],
], resignationSource, existing);
assert.equal(resignationWithoutNationalId.counts.review, 1);
assert.equal(resignationWithoutNationalId.rows[0].finalStatus, 'review');

const bankSource = getSourceDefinition('bank.adib');
assert.ok(bankSource);
const newIdFromBank = createImportPreview([
  ['id', 'Customer name AR', 'Company name'],
  ['30301011234567', 'اسم جديد', 'شركة غاز مصر'],
], bankSource, existing);
assert.equal(newIdFromBank.counts.readyNewPerson, 0);
assert.equal(newIdFromBank.counts.review, 1);
assert.equal(newIdFromBank.rows[0].finalStatus, 'review');

const existingFromBank = createImportPreview([
  ['id', 'Customer name AR', 'Company name'],
  ['29901011234567', 'موظف موجود', 'شركة غاز مصر'],
], bankSource, existing);
assert.equal(existingFromBank.counts.readyExisting, 1);
assert.equal(existingFromBank.rows[0].finalStatus, 'ready_existing');

const unknownBankCompany = createImportPreview([
  ['id', 'Customer name AR', 'Company name'],
  ['29901011234567', 'موظف موجود', 'شركة غير معروفة'],
], bankSource, existing);
assert.equal(unknownBankCompany.counts.readyExisting, 0);
assert.equal(unknownBankCompany.counts.review, 1);
assert.ok(unknownBankCompany.rows[0].reasons.includes('account:unknown_company'));

const ambiguousBankHeader = createImportPreview([
  ['id', 'Customer name AR', 'Company name', 'Company name'],
  ['29901011234567', 'موظف موجود', 'شركة غاز مصر', 'شركة غاز مصر'],
], bankSource, existing);
assert.equal(ambiguousBankHeader.rows[0].finalStatus, 'review');
assert.ok(ambiguousBankHeader.rows[0].reasons.includes('duplicate_source_columns'));
assert.ok(!ambiguousBankHeader.rows[0].reasons.includes('account:unknown_company'));

console.log('PASS rebuild import preview');
