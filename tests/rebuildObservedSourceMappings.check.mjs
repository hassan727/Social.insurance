import assert from 'node:assert/strict';
import { getSourceDefinition } from '../lib/rebuild/sourceRegistry.ts';
import { mapHeaders } from '../lib/rebuild/headerMapping.ts';

const egPayroll = getSourceDefinition('eg.monthly-payroll');
assert.ok(egPayroll);
const egHeaders = [
  'الرقم القومي', 'الكود', 'الاسم', 'الوظيفة نهائي', 'عدد ايام الحضور',
  'صافى التحويل', 'الادارة نهائي', 'المنطقة نهائي', 'اجمالي المستحق',
  'كود الساب', "NOTE'", 'الميديكال', 'النفقه', 'CIB', 'ADIB', 'DOPAY',
];
const egMapped = mapHeaders(egHeaders, egPayroll);
assert.equal(egMapped.ambiguities.length, 0);
assert.equal(egMapped.duplicateFields.length, 0);
assert.equal(egMapped.ready, true);
const egByHeader = new Map(egMapped.matches.map((item) => [item.rawHeader, item.fieldKey]));
assert.equal(egByHeader.get('الوظيفة نهائي'), 'actual_job');
assert.equal(egByHeader.get('عدد ايام الحضور'), 'attendance_days');
assert.equal(egByHeader.get('صافى التحويل'), 'net_transfer');
assert.equal(egByHeader.get('كود الساب'), 'sap_code');
assert.equal(egByHeader.get("NOTE'"), 'notes');

const mgPayroll = getSourceDefinition('mg.monthly-payroll');
assert.ok(mgPayroll);
const mgHeaders = [
  'Net', 'cib', 'Note', 'adib', 'saib', 'CIB-P', 'ADIB-P', 'Note-P',
  'Saib-P', 'سلف', 'نفقه', 'الاسم', 'الوظيفة', 'رقم اداء',
  'موقع العمل', 'الرقم القومى', 'صافى التحويل',
];
const mgMapped = mapHeaders(mgHeaders, mgPayroll);
assert.equal(mgMapped.ambiguities.length, 0);
assert.equal(mgMapped.duplicateFields.length, 0);
const mgByHeader = new Map(mgMapped.matches.map((item) => [item.rawHeader, item.fieldKey]));
assert.equal(mgByHeader.get('رقم اداء'), 'employee_code');
assert.equal(mgByHeader.get('موقع العمل'), 'actual_site');
assert.equal(mgByHeader.get('صافى التحويل'), 'net_transfer');
assert.equal(mgByHeader.get('CIB-P'), 'cib_p');
assert.equal(mgByHeader.get('Note-P'), 'notes_p');
assert.equal(mgByHeader.get('ADIB-P'), 'adib_p');
assert.equal(mgByHeader.get('Saib-P'), 'saib_p');

const invoices = getSourceDefinition('eg.monthly-insurance-invoices');
assert.ok(invoices);
const octoberInvoiceHeaders = [
  'الرقم القومي', 'القومي', 'الكود', 'الاسم',
  'الوظيفة', 'الوظيفة نهائي',
  'الإدارة', 'الادارة نهائي',
  'المنطقة', 'المنطقة نهائي',
  'الأجر التأميني', 'الاجر التاميني',
];
const invoiceMapped = mapHeaders(octoberInvoiceHeaders, invoices);
assert.equal(invoiceMapped.ambiguities.length, 0);
const duplicateKeys = new Set(invoiceMapped.duplicateFields.map((item) => item.fieldKey));
for (const key of ['national_id', 'actual_job', 'department', 'region', 'insured_wage']) {
  assert.ok(duplicateKeys.has(key), `October duplicate semantic columns must be reviewed: ${key}`);
}
assert.equal(invoiceMapped.ready, false);

const mgInsurance = getSourceDefinition('mg.social-insurance');
assert.ok(mgInsurance);
const insuranceMapped = mapHeaders(['الوظيفة في الاستمارة'], mgInsurance);
assert.equal(insuranceMapped.matches[0]?.fieldKey, 'form_job_title');

const mgArchives = getSourceDefinition('mg.archives');
assert.ok(mgArchives);
const archiveMapped = mapHeaders(
  ['كارنيه النقابه - الرخصه', 'الحاله', 'نموذج 111 / ملاحظات', 'رقم البوكس', 'نموذح 111'],
  mgArchives,
);
assert.equal(archiveMapped.ambiguities.length, 0);
const archiveByHeader = new Map(archiveMapped.matches.map((item) => [item.rawHeader, item.fieldKey]));
assert.equal(archiveByHeader.get('كارنيه النقابه - الرخصه'), 'union_card_license');
assert.equal(archiveByHeader.get('الحاله'), 'archive_status');
assert.equal(archiveByHeader.get('نموذج 111 / ملاحظات'), 'form_111_notes');
assert.equal(archiveByHeader.get('نموذح 111'), 'form_111');

const mgMedical = getSourceDefinition('mg.medical');
assert.ok(mgMedical);
const repeatedDates = mapHeaders(['تاريخ الاصدار', 'تاريخ الاصدار'], mgMedical);
assert.equal(repeatedDates.ambiguities.length, 2);
assert.equal(repeatedDates.ready, false);

console.log('PASS observed EG/MG payroll, insurance, archive, and duplicate medical-header mappings');
