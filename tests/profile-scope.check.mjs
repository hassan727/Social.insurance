// The account rule and the empty-value rule, run through the REAL read path.
//   node --experimental-strip-types tests/profile-scope.check.mjs
//
// Hassan, 2026-12-16: a person is found by his 14-digit national id and every
// sheet read for him is confined to his own account; an empty cell prints «--»,
// not a sentence. The case that started this: employee 29412031701771 has a Gas
// record and a Modern resignation row with nothing in it, and the Gas card used
// to print «استقالة».
//
// The fixtures are synthetic (no production data is read here) and they carry
// that same national id in both accounts, so the check is about the rule.
import { register } from 'node:module';
register('./_route-loader-data.mjs', import.meta.url);

const { seed, reset, markMissing } = await import('./_stub-supabase-data.mjs');
const { getEmployeeFullDetails } = await import('../lib/lookupService.ts');
const { EMPTY_VALUE, emptyOr } = await import('../lib/uiText.ts');
const { resignationIsRecorded, rowsOfAccount, resignationRowsOf } = await import('../lib/profileScope.ts');
const { WARAD_COLUMNS, waradValueOf } = await import('../lib/waradColumns.ts');
const { computeActivity } = await import('../lib/activityStatus.ts');

let pass = 0;
let fail = 0;
const failures = [];
const check = (ok, label, detail = '') => {
  if (ok) pass++;
  else {
    fail++;
    failures.push(`${label}${detail ? ` — ${detail}` : ''}`);
  }
};

// ── the pure rules ───────────────────────────────────────────────────────────
check(
  resignationIsRecorded({ resignation_date: null, last_working_day: null, resignation_type: null }) === false,
  'an empty resignation row is not a resignation'
);
check(resignationIsRecorded({ resignation_date: '2026-09-30' }) === true, 'a row with a date is a resignation');
check(resignationIsRecorded({ resignation_type: 'استقالة' }) === true, 'a row with a type is a resignation');
check(resignationIsRecorded({ resignation_date: '—' }) === false, 'a dash is not a date');

const split = rowsOfAccount(
  [{ id: 'a', account_id: 1 }, { id: 'b', account_id: 2 }, { id: 'c', account_id: null }],
  1,
  (r) => r.account_id
);
check(split.kept.length === 1 && split.kept[0].id === 'a', 'rowsOfAccount keeps the account and nothing else');
check(split.otherAccount === 1 && split.unknownAccount === 1, 'rowsOfAccount counts what it dropped');

const resSplit = resignationRowsOf(
  [
    { national_id: 'x', account_id: 2, resignation_date: null },
    { national_id: 'x', account_id: 1, resignation_date: null },
  ],
  1,
  (r) => r.account_id
);
check(resSplit.recorded.length === 0, 'an empty row of his own account still records no resignation');

check(WARAD_COLUMNS.length === 19, 'the warad row is nineteen columns', String(WARAD_COLUMNS.length));
check(
  WARAD_COLUMNS.map((c) => c.label).join('|') ===
    'الكود|الاسم|الرقم القومى|الوظيفه|الحاله|الشركه|الرقم التاميني|الحاله التامينية|سبب الانتهاء|نوع الاستماره|الوظيفه في التامينات|تاريخ بدايه الاشتراك|تاريخ نهاية الاشتراك|طريقه التوريد|رقم ال CRM|التاريخ|note|المصدر|ملاحظة',
  'the nineteen columns keep the sheet order'
);
check(emptyOr(null) === EMPTY_VALUE && emptyOr('  ') === EMPTY_VALUE && emptyOr('0') === '0', 'emptyOr: empty -> --, a real zero stays');

// ── the activity rule ────────────────────────────────────────────────────────
const ctx = {
  accounts: new Map(),
  resignedNids: new Set(['29412031701771']),
  resignedAccounts: new Map([['29412031701771', new Set([2])]]),
  resignedDates: new Map([['29412031701771', '2026-09-30']]),
  rezainNids: new Set(),
  rezainLoaded: true,
  loadedAt: Date.now(),
};
const gasPerson = { company_account: 'E.G', employee_code: '51020', national_id: '29412031701771', employee_name: 'موظف' };
const modernPerson = { company_account: 'M.G', employee_code: '50523', national_id: '29412031701771', employee_name: 'موظف' };
const gasActivity = computeActivity(gasPerson, ctx);
const modernActivity = computeActivity(modernPerson, ctx);
check(gasActivity.state !== 'resigned', 'a Modern resignation does not mark the Gas employee resigned', gasActivity.state);
check(modernActivity.state === 'resigned', 'the same resignation still marks the Modern employee', modernActivity.state);

// ── the read path, over fixtures ─────────────────────────────────────────────
const GAS_NID = '29412031701771';
const MODERN_NID = '29412031701799';
const person = { employee_name: 'محمد أحمد علي' };

reset();
seed('company_accounts', [
  { id: 1, account_code: 'EG', account_name: 'غاز مصر', aliases: ['E.G', 'غاز مصر'], is_active: true },
  { id: 2, account_code: 'MG', account_name: 'مودرن جاس', aliases: ['M.G', 'مودرن جاس'], is_active: true },
]);
seed('employees_master', [
  {
    id: 'm-gas', national_id: GAS_NID, employee_code: '51020', employee_name: person.employee_name,
    company_account: 'E.G', account_id: 1, current_status: 'Active', consolidated_data: null,
    person_uid: null, insurance_number: '1234567', current_job_title: 'فني', hire_date: '2016-11-27',
  },
  {
    id: 'm-mg', national_id: MODERN_NID, employee_code: '50523', employee_name: 'سامي محمد حسن',
    company_account: 'M.G', account_id: 2, current_status: 'Active', consolidated_data: null,
    person_uid: null, insurance_number: '7654321', current_job_title: 'محاسب', hire_date: '2019-04-01',
  },
]);
seed('monthly_payroll_records', [
  { id: 'p-gas', account_id: 1, national_id: GAS_NID, employee_code: '51020', employee_name: person.employee_name, period_year: 2026, period_month: 11, attendance_days: '30', import_id: 'imp-gas' },
  { id: 'p-mg', account_id: 2, national_id: MODERN_NID, employee_code: '50523', employee_name: 'سامي محمد حسن', period_year: 2026, period_month: 10, attendance_days: '30', import_id: 'imp-mg' },
]);
seed('monthly_insurance_records', [
  { id: 'i-gas', account_id: 1, national_id: GAS_NID, employee_code: '51020', employee_name: person.employee_name, period_year: 2026, period_month: 11, insurance_number: '1234567', import_id: 'imp-gas' },
  { id: 'i-mg', account_id: 2, national_id: MODERN_NID, employee_code: '50523', employee_name: 'سامي محمد حسن', period_year: 2026, period_month: 10, insurance_number: '7654321', import_id: 'imp-mg' },
]);
seed('v_incoming_current', [
  {
    id: 'w-gas', national_id: GAS_NID, employee_code: '51020', employee_name: person.employee_name,
    company_account: 'E.G', job_title: 'فني', status: 'Active', insurance_number: '1234567',
    insurance_status: 'تم التوريد', insurance_state: 'مؤمن', procedure_status: 'تم التأمين', supply_status: 'تم التوريد',
    form_type: 'س1', insurance_job_title: 'فني', subscription_start_date: '12/3/2026', subscription_end_date: null,
    supply_method: 'عجوزه', crm_number: '16824503', record_date: '2026-03-15', note: null,
    termination_reason: null, import_id: 'imp-gas', created_at: '2026-03-15T00:00:00Z',
    raw_data: { 'المصدر': 'وارد التامين', 'ملاحظة': null },
  },
  {
    id: 'w-mg', national_id: MODERN_NID, employee_code: '50523', employee_name: 'سامي محمد حسن',
    company_account: 'M.G', job_title: 'محاسب', status: 'Resigned', insurance_number: '7654321',
    insurance_status: 'تم التوريد', insurance_state: 'غير مؤمن', procedure_status: 'تم التأمين', supply_status: 'تم التوريد',
    form_type: 'س6', insurance_job_title: 'محاسب', subscription_start_date: '1/4/2019', subscription_end_date: '30/9/2026',
    supply_method: 'المكتب', crm_number: null, record_date: '2026-09-30', note: null,
    termination_reason: 'استقالة', import_id: 'imp-mg', created_at: '2026-09-30T00:00:00Z',
    raw_data: { 'المصدر': 'وارد التامين', 'ملاحظة': 'ملاحظة نصية' },
  },
]);
seed('resignation_records', [
  // the reported case: a Modern row for the Gas employee, with nothing recorded in it
  { id: 'r-gas-modern', national_id: GAS_NID, employee_code: '50523', employee_name: person.employee_name, resignation_date: null, last_working_day: null, resignation_type: null, supply_date: null, import_id: 'imp-mg' },
  // a real resignation, inside its own account
  { id: 'r-mg', national_id: MODERN_NID, employee_code: '50523', employee_name: 'سامي محمد حسن', resignation_date: '2026-09-30', last_working_day: '2026-09-30', resignation_type: 'استقالة', supply_date: '2026-10-02', import_id: 'imp-mg' },
]);
seed('sheet_data', [
  // his row in the Gas workbook, and a Medical row that sits in the Modern workbook
  { id: 'sd-gas', sheet_id: 'sh-gas', employee_id: 'm-gas', row_national_id: GAS_NID, is_latest: true, created_at: '2026-03-15T00:00:00Z',
    row_data: { '111': 'تم', 'بطاقه علاجيه': 'صادرة' },
    dynamic_sheets: { sheet_name: 'Medical', display_name: 'Medical', account_id: 1 } },
  { id: 'sd-mg', sheet_id: 'sh-mg', employee_id: 'm-mg', row_national_id: GAS_NID, is_latest: true, created_at: '2026-09-30T00:00:00Z',
    row_data: { '111': 'لم يتم', 'بطاقه علاجيه': 'غير صادرة' },
    dynamic_sheets: { sheet_name: 'Medical', display_name: 'Medical', account_id: 2 } },
]);
seed('import_logs', [
  { id: 'imp-gas', account_id: 1, source_type: 'incoming_insurance', file_name: 'gas.xlsx', created_at: '2026-03-15T00:00:00Z' },
  { id: 'imp-mg', account_id: 2, source_type: 'incoming_insurance', file_name: 'modern.xlsx', created_at: '2026-09-30T00:00:00Z' },
]);

const gasDetails = await getEmployeeFullDetails({ national_id: GAS_NID, company_account: 'EG' });
check(gasDetails.resignation.found === false, 'Gas card: no resignation is shown', JSON.stringify(gasDetails.resignation.records?.length));
check(gasDetails.account_scope?.resignation.otherAccount === 1, 'Gas card: the Modern row was seen and left out', String(gasDetails.account_scope?.resignation.otherAccount));
check(gasDetails.warad_row?.id === 'w-gas', 'Gas card: the warad row is the Gas one', String(gasDetails.warad_row?.id));
check(
  emptyOr(waradValueOf(gasDetails.warad_row, 'termination_reason')) === EMPTY_VALUE,
  'Gas card: an empty warad column prints --'
);
check(
  waradValueOf(gasDetails.warad_row, 'subscription_start_date') === '12/3/2026',
  'the warad date is shown exactly as the sheet writes it',
  String(waradValueOf(gasDetails.warad_row, 'subscription_start_date'))
);
check(gasDetails.account_scope?.warad.otherAccount === 0, 'Gas card: no warad row of another account was dropped');

check(
  gasDetails.unifiedProfile?.medical?.exam111Status === 'تم',
  'Gas card: the Medical row shown is the Gas workbook one',
  String(gasDetails.unifiedProfile?.medical?.exam111Status)
);

check(
  gasDetails.conflicts.some((c) => c.includes('حساب آخر')),
  'Gas card: the Modern workbook row was seen and left out',
  JSON.stringify(gasDetails.conflicts)
);

const modernDetails = await getEmployeeFullDetails({ national_id: MODERN_NID, company_account: 'MG' });
check(modernDetails.resignation.found === true, 'Modern card: the recorded resignation is shown');
check(modernDetails.resignation.resignation_date === '2026-09-30', 'Modern card: the sheet date is the one shown', String(modernDetails.resignation.resignation_date));
check(modernDetails.warad_row?.id === 'w-mg', 'Modern card: the warad row is the Modern one', String(modernDetails.warad_row?.id));
check(
  waradValueOf(modernDetails.warad_row, 'raw:ملاحظة') === 'ملاحظة نصية',
  'a column the import kept in raw_data is shown too'
);

// The Modern employee's own card never borrows the Gas warad row, and the Gas
// employee's never borrows Modern's: the account is the boundary in both directions.
check(modernDetails.warad_row?.company_account === 'M.G', 'Modern card: the warad company is its own');
check(gasDetails.warad_row?.company_account === 'E.G', 'Gas card: the warad company is its own');


// ── the same card on a database that does not have the current-row view ──────
// Production has not applied migration 20261215000009, so v_incoming_current does
// not exist there. The nineteen columns must still show (Hassan, 2026-12-16).
reset();
seed('company_accounts', [
  { id: 1, account_code: 'EG', account_name: 'غاز مصر', aliases: ['E.G', 'غاز مصر'], is_active: true },
  { id: 2, account_code: 'MG', account_name: 'مودرن جاس', aliases: ['M.G', 'مودرن جاس'], is_active: true },
]);
seed('employees_master', [
  { id: 'm-gas', national_id: GAS_NID, employee_code: '51020', employee_name: person.employee_name, company_account: 'E.G', account_id: 1, current_status: 'Active', consolidated_data: null, person_uid: null },
]);
seed('monthly_payroll_records', [
  { id: 'p-gas', account_id: 1, national_id: GAS_NID, employee_code: '51020', employee_name: person.employee_name, period_year: 2026, period_month: 11, attendance_days: '30', import_id: 'imp-gas' },
]);
seed('monthly_insurance_records', [
  { id: 'i-gas', account_id: 1, national_id: GAS_NID, employee_code: '51020', employee_name: person.employee_name, period_year: 2026, period_month: 11, insurance_number: '1234567', import_id: 'imp-gas' },
]);
// the base table only: no derived columns, no view
seed('incoming_insurance_records', [
  {
    id: 'raw-1', national_id: GAS_NID, employee_code: '51020', employee_name: person.employee_name,
    company_account: 'E.G', job_title: 'فني', status: 'Active', insurance_number: '1234567',
    insurance_status: 'تم التوريد', form_type: 'س1', insurance_job_title: 'فني',
    subscription_start_date: '12/3/2026', subscription_end_date: null, supply_method: 'عجوزه',
    crm_number: '16824503', record_date: '2026-03-15', note: null, termination_reason: null,
    import_id: 'imp-gas', created_at: '2026-03-15T00:00:00Z', raw_data: { 'المصدر': 'وارد التامين' },
  },
  // an older duplicate of the same operation: the newest one is the current row
  {
    id: 'raw-0', national_id: GAS_NID, employee_code: '51020', employee_name: person.employee_name,
    company_account: 'E.G', job_title: 'فني', status: 'Active', insurance_number: '1234567',
    insurance_status: 'جارى التامين', form_type: 'س1', insurance_job_title: 'فني',
    subscription_start_date: '12/3/2026', subscription_end_date: null, supply_method: 'عجوزه',
    crm_number: '16824503', record_date: '2026-03-15', note: null, termination_reason: null,
    import_id: 'imp-gas', created_at: '2026-02-01T00:00:00Z', raw_data: null,
  },
]);
seed('resignation_records', []);
seed('import_logs', [{ id: 'imp-gas', account_id: 1, source_type: 'incoming_insurance', file_name: 'gas.xlsx', created_at: '2026-03-15T00:00:00Z' }]);
markMissing('v_incoming_current');

const noViewDetails = await getEmployeeFullDetails({ national_id: GAS_NID, company_account: 'EG' });
check(noViewDetails.warad_row?.id === 'raw-1', 'no view: the warad row still shows, from the base table', String(noViewDetails.warad_row?.id));
check(
  waradValueOf(noViewDetails.warad_row, 'form_type') === 'س1',
  'no view: the columns keep their values',
  String(waradValueOf(noViewDetails.warad_row, 'form_type'))
);
check(
  waradValueOf(noViewDetails.warad_row, 'subscription_start_date') === '12/3/2026',
  'no view: the date is still the sheet text'
);
check(
  emptyOr(waradValueOf(noViewDetails.warad_row, 'termination_reason')) === EMPTY_VALUE,
  'no view: an empty column still prints --'
);
check(noViewDetails.warad_row?.insurance_status === 'تم التوريد', 'no view: the newest row of the operation wins', String(noViewDetails.warad_row?.insurance_status));

console.log(`RESULT pass=${pass} fail=${fail}`);
for (const f of failures) console.log('FAIL', f);
process.exit(fail === 0 ? 0 : 1);
