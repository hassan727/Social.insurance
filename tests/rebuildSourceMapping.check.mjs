import assert from 'node:assert/strict';
import { SOURCE_REGISTRY, getSourceDefinition, listEnabledSources, canCreateEmployeeFromSource, getSourceRegistryDrift, listEnabledSourcesForCompany, isSourceSheetCompatible, isSourceAssignmentCompatible } from '../lib/rebuild/sourceRegistry.ts';
import { mapHeaders, normalizeHeader } from '../lib/rebuild/headerMapping.ts';
import { validateSourceAssignment, serializeSourceFieldSchema } from '../lib/rebuild/sourceRegistry.ts';

assert.equal(SOURCE_REGISTRY.length, 27);
for (const source of SOURCE_REGISTRY) {
  const serialized = serializeSourceFieldSchema(source);
  assert.deepEqual(serialized, source.fields.map((field) => ({
    key: field.key, label: field.label, aliases: [...field.aliases],
    ...(field.required === undefined ? {} : { required: field.required }),
  })), `field schema serialization must preserve every definition for ${source.id}`);
}
for (const source of listEnabledSources()) {
  assert.ok(source.fields.length > 0, `enabled source ${source.id} must define fields`);
  const keys = source.fields.map((field) => field.key);
  assert.equal(new Set(keys).size, keys.length, `source ${source.id} has duplicate field keys`);
  for (const field of source.fields) {
    assert.ok(field.aliases.includes(field.label), `field ${source.id}.${field.key} must include its label alias`);
    assert.ok(field.aliases.every((alias) => typeof alias === 'string' && alias.trim().length > 0));
  }
}
const persistedRegistry = SOURCE_REGISTRY.map((source) => ({
  id: source.id,
  company_code: source.company,
  spreadsheet_key: source.spreadsheet,
  tab_name: source.tab,
  source_kind: source.kind,
  authority: source.authority,
  is_enabled: source.enabled,
}));
assert.deepEqual(getSourceRegistryDrift(persistedRegistry), []);
assert.ok(getSourceRegistryDrift(persistedRegistry.filter((source) => source.id !== 'mg.new'))
  .includes('missing_database_source:mg.new'));
assert.ok(getSourceRegistryDrift(persistedRegistry.map((source) => source.id === 'mg.new'
  ? { ...source, company_code: 'EG' }
  : source)).includes('source_metadata_mismatch:mg.new:company_code'));
assert.ok(getSourceRegistryDrift([...persistedRegistry, {
  id: 'unexpected.source', company_code: 'MG', spreadsheet_key: 'modern_gas',
  tab_name: 'Unexpected', source_kind: 'documents', authority: 'supporting', is_enabled: true,
}]).includes('unregistered_database_source:unexpected.source'));
assert.equal(getSourceDefinition('eg.incoming-insurance-excluded')?.enabled, false);
assert.equal(getSourceDefinition('eg.incoming-insurance-excluded')?.authority, 'excluded');
assert.equal(getSourceDefinition('mg.social-insurance')?.authority, 'incomplete');
assert.equal(getSourceDefinition('mg.social-insurance')?.enabled, false);
assert.equal(getSourceDefinition('eg.monthly-payroll')?.kind, 'payroll');
assert.equal(getSourceDefinition('mg.monthly-payroll')?.kind, 'payroll');
assert.equal(getSourceDefinition('eg.monthly-insurance-invoices')?.authority, 'supporting');
assert.equal(canCreateEmployeeFromSource(getSourceDefinition('eg.database')), true);
assert.equal(canCreateEmployeeFromSource(getSourceDefinition('eg.new')), true);
assert.equal(getSourceDefinition('mg.new')?.company, 'MG');
assert.equal(getSourceDefinition('mg.new')?.spreadsheet, 'modern_gas');
assert.equal(getSourceDefinition('mg.new')?.tab, 'New');
assert.equal(getSourceDefinition('mg.new')?.kind, 'new_hires');
assert.ok(listEnabledSourcesForCompany('MG').some((source) => source.id === 'mg.new'));
assert.ok(listEnabledSourcesForCompany('EG').some((source) => source.id === 'eg.new'));
assert.ok(!listEnabledSourcesForCompany('EG').some((source) => source.id === 'mg.new'));
assert.ok(!listEnabledSourcesForCompany('MG').some((source) => source.id === 'eg.new'));
assert.equal(isSourceSheetCompatible(getSourceDefinition('eg.new'), 'New'), true);
assert.equal(isSourceSheetCompatible(getSourceDefinition('eg.new'), 'Database'), false);
assert.equal(isSourceSheetCompatible(getSourceDefinition('mg.new'), 'New'), true);
assert.equal(isSourceSheetCompatible(getSourceDefinition('mg.new'), 'Archives'), false);
assert.equal(isSourceSheetCompatible(getSourceDefinition('mg.monthly-payroll'), 'Payroll January'), true);
assert.equal(isSourceAssignmentCompatible(getSourceDefinition('eg.new'), 'EG', 'New'), true);
assert.equal(isSourceAssignmentCompatible(getSourceDefinition('eg.new'), 'MG', 'New'), false);
assert.equal(isSourceAssignmentCompatible(getSourceDefinition('mg.new'), 'MG', 'Database'), false);
assert.equal(isSourceAssignmentCompatible(getSourceDefinition('mg.monthly-payroll'), 'MG', 'Payroll January'), true);
assert.equal(isSourceAssignmentCompatible(getSourceDefinition('mg.new'), 'MG', ''), false);
const registeredEgNew = getSourceDefinition('eg.new');
assert.ok(registeredEgNew);
const persistedEgNew = {
  id: registeredEgNew.id,
  company_code: registeredEgNew.company,
  spreadsheet_key: registeredEgNew.spreadsheet,
  tab_name: registeredEgNew.tab,
  source_kind: registeredEgNew.kind,
  authority: registeredEgNew.authority,
  is_enabled: registeredEgNew.enabled,
};
assert.equal(validateSourceAssignment(registeredEgNew, persistedEgNew, 'EG', 'New'), null);
assert.equal(validateSourceAssignment(registeredEgNew, persistedEgNew, 'MG', 'New'), 'SOURCE_ACCOUNT_MISMATCH');
assert.equal(validateSourceAssignment(registeredEgNew, persistedEgNew, 'EG', 'Archives'), 'SOURCE_TAB_MISMATCH');
assert.equal(validateSourceAssignment(registeredEgNew, { ...persistedEgNew, tab_name: 'Archives' }, 'EG', 'New'), 'SOURCE_REGISTRY_DATABASE_DRIFT');
assert.equal(validateSourceAssignment(registeredEgNew, { ...persistedEgNew, authority: 'excluded' }, 'EG', 'New'), 'SOURCE_REGISTRY_DATABASE_DRIFT');
assert.equal(validateSourceAssignment(registeredEgNew, { ...persistedEgNew, is_enabled: false }, 'EG', 'New'), 'SOURCE_REGISTRY_DATABASE_DRIFT');
const registeredPayroll = getSourceDefinition('mg.monthly-payroll');
assert.ok(registeredPayroll);
const persistedPayroll = {
  id: registeredPayroll.id,
  company_code: registeredPayroll.company,
  spreadsheet_key: registeredPayroll.spreadsheet,
  tab_name: registeredPayroll.tab,
  source_kind: registeredPayroll.kind,
  authority: registeredPayroll.authority,
  is_enabled: registeredPayroll.enabled,
};
assert.equal(validateSourceAssignment(registeredPayroll, persistedPayroll, 'MG', 'Payroll December'), null);

assert.equal(canCreateEmployeeFromSource(getSourceDefinition('mg.new')), true);
assert.equal(canCreateEmployeeFromSource(getSourceDefinition('eg.archives')), false);
assert.equal(canCreateEmployeeFromSource(getSourceDefinition('eg.monthly-payroll')), false);
assert.equal(canCreateEmployeeFromSource(getSourceDefinition('bank.adib')), false);
assert.equal(getSourceDefinition('eg.social-insurance')?.authority, 'primary');
assert.ok(!listEnabledSources().some((source) => source.id === 'eg.incoming-insurance-excluded'));
assert.ok(!listEnabledSources().some((source) => source.id === 'mg.social-insurance'));

assert.equal(normalizeHeader('الإدارة'), normalizeHeader('الاداره'));
assert.equal(normalizeHeader('الرقم القومي'), normalizeHeader('الرقم   القومي'));

const database = getSourceDefinition('eg.database');
assert.ok(database);
const mapped = mapHeaders(
  ['الكود', 'الاسم', 'الرقم القومي', 'الوظيفة', 'المنطقة', 'الإدارة', 'تاريخ استلام العمل', 'عنوان غير معروف'],
  database,
);
assert.equal(mapped.ready, true);
assert.deepEqual(mapped.matches.map((m) => m.fieldKey), [
  'employee_code', 'employee_name', 'national_id', 'actual_job', 'region', 'department', 'work_start_date',
]);
assert.equal(mapped.unmapped.length, 1);

const social = getSourceDefinition('eg.social-insurance');
assert.ok(social);
const socialMap = mapHeaders(
  ['الكود', 'الاسم', 'القومي', 'الحالة التأمينية', 'الرقم التأميني', 'الأجر التأميني', 'الوظيفة في التأمينات'],
  social,
);
assert.ok(socialMap.matches.some((m) => m.fieldKey === 'insurance_number'));
assert.ok(socialMap.matches.some((m) => m.fieldKey === 'insured_job'));

const repeated = mapHeaders(['الاسم', 'الاسم'], database);
assert.equal(repeated.ready, false);
assert.equal(repeated.duplicateFields.length, 1);
assert.deepEqual(repeated.duplicateFields[0].columnIndexes, [0, 1]);

const ambiguousSource = {
  fields: [
    { key: 'field_a', label: 'الحالة', aliases: ['الحالة'] },
    { key: 'field_b', label: 'حالة', aliases: ['الحالة'] },
  ],
};
const ambiguous = mapHeaders(['الحالة'], ambiguousSource);
assert.equal(ambiguous.ready, false);
assert.equal(ambiguous.ambiguities.length, 1);

console.log('PASS rebuild source registry and header mapping');
