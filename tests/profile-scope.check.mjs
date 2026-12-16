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

const { seed, reset, markMissing, setRpc } = await import('./_stub-supabase-data.mjs');
const { getEmployeeFullDetails } = await import('../lib/lookupService.ts');
const { EMPTY_VALUE, emptyOr } = await import('../lib/uiText.ts');
const { resignationIsRecorded, resignationsFromLatestImport, rowsOfAccount, resignationRowsOf } = await import('../lib/profileScope.ts');
const { statusWordOf } = await import('../lib/employeeState.ts');
const { toFieldSourceView } = await import('../lib/effectiveFields.ts');
const { WARAD_COLUMNS, waradValueOf, waradDisplayValue, recordedS1Value } = await import('../lib/waradColumns.ts');
const { dateCellTextByHeader, dateOrderOfFormat, dateOrderLabel, dateCellOrderByHeader, sheetDateOrderOf } = await import('../lib/sheetCellText.ts');
const { waradDateOrder } = await import('../lib/waradColumns.ts');
const { parsePrintSheet } = await import('../lib/printParser.ts');
const { sheetDateTextOf } = await import('../lib/sheetCellText.ts');
const { resignationChipLabel } = await import('../lib/sheetDates.ts');
const { searchEmployees } = await import('../lib/lookupService.ts');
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


// ── the sheet's own text for a date, not the calendar day ────────────────────
// The importer stores a date cell as 2026-12-03; the sheet writes 12/3/2026 and the
// exact copy of the tab keeps that text. The card shows the sheet's text.
const startCol = WARAD_COLUMNS.find((c) => c.key === 'subscription_start_date');
check(
  waradDisplayValue({ subscription_start_date: '2026-12-03' }, { 'تاريخ بدايه الاشتراك': '12/3/2026' }, startCol) === '12/3/2026',
  'a sheet date shows as the sheet wrote it'
);
check(
  waradDisplayValue({ subscription_start_date: '2026-12-03' }, {}, startCol) === '2026-12-03',
  'without the exact copy the stored text shows unchanged, never reformatted'
);
check(
  emptyOr(waradDisplayValue({ subscription_start_date: null }, {}, startCol)) === EMPTY_VALUE,
  'an empty date prints --'
);

// and the details carry the exact copy's cells for his warad tab
reset();
seed('company_accounts', [
  { id: 1, account_code: 'EG', account_name: 'غاز مصر', aliases: ['E.G', 'غاز مصر'], is_active: true },
]);
seed('employees_master', [
  { id: 'm-gas', national_id: GAS_NID, employee_code: '51020', employee_name: person.employee_name, company_account: 'E.G', account_id: 1, current_status: 'Active', consolidated_data: null, person_uid: 'p-1' },
]);
seed('monthly_payroll_records', [
  { id: 'p-gas', account_id: 1, national_id: GAS_NID, employee_code: '51020', employee_name: person.employee_name, period_year: 2026, period_month: 11, attendance_days: '30', import_id: 'imp-gas' },
]);
seed('monthly_insurance_records', []);
seed('incoming_insurance_records', [
  { id: 'raw-1', national_id: GAS_NID, employee_code: '51020', employee_name: person.employee_name, company_account: 'E.G', insurance_number: '1234567', insurance_status: 'تم التوريد', form_type: 'س1', subscription_start_date: '2026-12-03', record_date: '2026-03-15', import_id: 'imp-gas', created_at: '2026-03-15T00:00:00Z' },
]);
seed('resignation_records', []);
seed('import_logs', [{ id: 'imp-gas', account_id: 1, source_type: 'incoming_insurance', file_name: 'gas.xlsx', created_at: '2026-03-15T00:00:00Z' }]);
markMissing('v_incoming_current');
setRpc('exact_person_rows', [
  {
    account_code: 'EG', workbook: 'gas.xlsx', tab: 'ارقام وارد التامين', row_number: 3782, basis: 'national_id',
    nid_seen: GAS_NID,
    cells: { 'الكود': '51020', 'الاسم': person.employee_name, 'الرقم القومى': GAS_NID, 'تاريخ بدايه الاشتراك': '12/3/2026', 'الحاله التامينية': 'تم التوريد', 'طريقه التوريد': 'عجوزه' },
  },
  // a different tab of the same workbook must not be used for the warad row
  { account_code: 'EG', workbook: 'gas.xlsx', tab: 'Medical', row_number: 12, basis: 'national_id', nid_seen: GAS_NID, cells: { '111': 'تم' } },
]);

const sheetText = await getEmployeeFullDetails({ national_id: GAS_NID, company_account: 'EG' });
check(
  sheetText.warad_cells?.['تاريخ بدايه الاشتراك'] === '12/3/2026',
  'the exact copy of his warad tab supplies the sheet text',
  JSON.stringify(sheetText.warad_cells)
);
check(
  waradDisplayValue(sheetText.warad_row, sheetText.warad_cells, startCol) === '12/3/2026',
  'the card prints 12/3/2026, not the stored calendar day',
  String(waradDisplayValue(sheetText.warad_row, sheetText.warad_cells, startCol))
);


// ── the importer keeps the sheet's text for a date cell ──────────────────────
// The raw read turns the cell into a calendar day; the text read keeps «12/3/2026».
// Only the date cells are copied, and only into raw_data.
const headers = ['الكود', 'تاريخ بدايه الاشتراك', 'الاسم'];
const rawRow = ['51020', new Date(2026, 11, 3), person.employee_name];
const textRow = ['51020', '12/3/2026', person.employee_name];
const kept = dateCellTextByHeader(rawRow, textRow, headers);
check(kept['تاريخ بدايه الاشتراك'] === '12/3/2026', 'the importer keeps the sheet text of a date cell', JSON.stringify(kept));
check(!('الكود' in kept) && !('الاسم' in kept), 'only date cells are copied, nothing else');
check(dateCellTextByHeader(['51020', '12/3/2026', 'x'], textRow, headers)['تاريخ بدايه_الاشتراك'] === undefined, 'a text cell is not treated as a date');

// raw_data is the first display source, before the exact copy of the tab
const startCol2 = WARAD_COLUMNS.find((c) => c.key === 'subscription_start_date');
check(
  waradDisplayValue(
    { subscription_start_date: '2026-12-03', raw_data: { 'تاريخ بدايه الاشتراك': '12/3/2026' } },
    { 'تاريخ بدايه الاشتراك': '3/12/2026' },
    startCol2
  ) === '12/3/2026',
  'raw_data wins: the text the import saved is the one shown'
);
check(
  waradDisplayValue(
    { subscription_start_date: '2026-12-03', raw_data: { 'تاريخ بدايه الاشتراك': '12/3/2026' } },
    {},
    startCol2
  ) === '12/3/2026',
  'raw_data alone is enough, with no exact copy'
);


// ── the official print keeps the sheet's text too ────────────────────────────
const printMatrix = [
  ['الكود', 'الاسم', 'الرقم القومى', 'تاريخ بداية المده', 'تاريخ بداية الاجر'],
  ['51020', person.employee_name, GAS_NID, 46389, 46389],
];
const printText = [
  ['الكود', 'الاسم', 'الرقم القومى', 'تاريخ بداية المده', 'تاريخ بداية الاجر'],
  ['51020', person.employee_name, GAS_NID, '3/11/2026', '3/11/2026'],
];
const printParsed = parsePrintSheet(printMatrix, printText);
check(printParsed.rows.length === 1, 'the print parser still reads its row');
check(printParsed.rows[0].raw['تاريخ بداية المده'] === '3/11/2026', 'the print keeps the sheet text of a date cell', JSON.stringify(printParsed.rows[0].raw));
check(typeof printParsed.rows[0].subscription_start_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(printParsed.rows[0].subscription_start_date), 'and still computes the calendar day for the rules', String(printParsed.rows[0].subscription_start_date));
check(parsePrintSheet(printMatrix).rows[0].raw['تاريخ بداية المده'] === 46389, 'without the text grid nothing changes for the old caller');


// ── display text vs the parsed day, and the resignation chip ─────────────────
check(
  sheetDateTextOf({ raw_data: { 'تاريخ بدايه الاشتراك': '12/3/2026' } }, ['تاريخ بدايه الاشتراك']) === '12/3/2026',
  'sheetDateTextOf reads the sheet text the import saved'
);
check(sheetDateTextOf({ raw_data: {} }, ['تاريخ بدايه الاشتراك']) === null, 'and says nothing when it is not there');
check(
  resignationChipLabel('2026-12-03', '12/3/2026') === 'استقالة 12/3/2026',
  'the resignation chip prints the sheet text when it has one',
  resignationChipLabel('2026-12-03', '12/3/2026')
);
check(resignationChipLabel('2026-12-03') === 'استقالة 03/12/2026', 'and keeps the old shape without it', resignationChipLabel('2026-12-03'));

// the search result carries both: the day the form writes, the text the screen shows
reset();
seed('company_accounts', [
  { id: 1, account_code: 'EG', account_name: 'غاز مصر', aliases: ['E.G', 'غاز مصر'], is_active: true },
]);
seed('employees_master', [
  { id: 'm-gas', national_id: GAS_NID, employee_code: '51020', employee_name: person.employee_name, company_account: 'E.G', account_id: 1, current_status: 'Active' },
]);
seed('v_incoming_current', [
  {
    id: 'w-gas', national_id: GAS_NID, employee_code: '51020', employee_name: person.employee_name,
    company_account: 'E.G', insurance_number: '1234567', insurance_status: 'تم التوريد',
    subscription_start_date: '2026-12-03', import_id: 'imp-gas', created_at: '2026-03-15T00:00:00Z',
    raw_data: { 'تاريخ بدايه الاشتراك': '12/3/2026' },
  },
]);
seed('monthly_payroll_records', []);
seed('monthly_insurance_records', []);
seed('resignation_records', []);
seed('import_logs', [{ id: 'imp-gas', account_id: 1, source_type: 'incoming_insurance', file_name: 'gas.xlsx', created_at: '2026-03-15T00:00:00Z' }]);

const found = await searchEmployees(GAS_NID);
const cand = found.find((c) => String(c.national_id) === GAS_NID);
check(Boolean(cand), 'the search still finds him');
check(cand?.subscription_start_date === '2026-12-03', 'the form value stays the parsed day', String(cand?.subscription_start_date));
check(cand?.subscription_start_date_text === '12/3/2026', 'the display value is the sheet text', String(cand?.subscription_start_date_text));


// ── an OLD row: raw_data has no text and there is no exact copy ──────────────
// The saved row of the tab still carries the sheet's own cells, so the block must
// find «12/3/2026» there instead of printing the stored calendar day.
reset();
seed('company_accounts', [
  { id: 1, account_code: 'EG', account_name: 'غاز مصر', aliases: ['E.G', 'غاز مصر'], is_active: true },
]);
seed('employees_master', [
  { id: 'm-gas', national_id: GAS_NID, employee_code: '51020', employee_name: person.employee_name, company_account: 'E.G', account_id: 1, current_status: 'Active', consolidated_data: null, person_uid: null },
]);
seed('monthly_payroll_records', [
  { id: 'p-gas', account_id: 1, national_id: GAS_NID, employee_code: '51020', employee_name: person.employee_name, period_year: 2026, period_month: 11, attendance_days: '30', import_id: 'imp-gas' },
]);
seed('monthly_insurance_records', []);
seed('incoming_insurance_records', [
  { id: 'raw-1', national_id: GAS_NID, employee_code: '51020', employee_name: person.employee_name, company_account: 'E.G', insurance_number: '1234567', insurance_status: 'تم التوريد', form_type: 'س1', subscription_start_date: '2026-12-03', record_date: '2026-03-15', import_id: 'imp-gas', created_at: '2026-03-15T00:00:00Z', raw_data: { 'الكود': '51020' } },
]);
seed('sheet_data', [
  {
    id: 'sd-warad', sheet_id: 'sh-warad', employee_id: 'm-gas', row_national_id: GAS_NID, is_latest: true, created_at: '2026-03-15T00:00:00Z',
    row_data: { 'الكود': '51020', 'تاريخ بدايه الاشتراك': '12/3/2026', 'نوع الاستماره': 'س1' },
    dynamic_sheets: { sheet_name: 'ارقام وارد التامين (EG)', display_name: 'ارقام وارد التامين', account_id: 1 },
  },
]);
seed('resignation_records', []);
seed('import_logs', [{ id: 'imp-gas', account_id: 1, source_type: 'incoming_insurance', file_name: 'gas.xlsx', created_at: '2026-03-15T00:00:00Z' }]);
markMissing('v_incoming_current');
setRpc('exact_person_rows', []);

const oldRow = await getEmployeeFullDetails({ national_id: GAS_NID, company_account: 'EG' });
check(oldRow.warad_cells?.['تاريخ بدايه الاشتراك'] === '12/3/2026', 'the saved row of the tab supplies the text for an old row', JSON.stringify(oldRow.warad_cells));
check(
  waradDisplayValue(oldRow.warad_row, oldRow.warad_cells, startCol) === '12/3/2026',
  'an old row prints 12/3/2026 from the saved sheet row',
  String(waradDisplayValue(oldRow.warad_row, oldRow.warad_cells, startCol))
);


// ── the س١ line in the insurance section ────────────────────────────────────
const s1Old = recordedS1Value({ waradText: '12/3/2026', stored: '2026-12-03' });
check(s1Old.value === '12/3/2026' && s1Old.source === 'warad', 'the insurance section prints the sheet text, not the stored day', JSON.stringify(s1Old));
const s1Manual = recordedS1Value({ manual: '1/4/2019', waradText: '12/3/2026', stored: '2026-12-03' });
check(s1Manual.value === '1/4/2019' && s1Manual.source === 'manual', 'a hand edit still wins');
const s1Stored = recordedS1Value({ stored: '2026-12-03' });
check(s1Stored.value === '2026-12-03' && s1Stored.source === 'stored', 'with no sheet text the stored value shows as it is');
check(recordedS1Value({}).value === '' && recordedS1Value({}).source === 'none', 'and nothing recorded is empty, not invented');


// ── which number comes first, from the cell's own format ─────────────────────
check(dateOrderOfFormat('m/d/yyyy') === 'mdy', 'm/d/yyyy is month first');
check(dateOrderOfFormat('d/m/yyyy') === 'dmy', 'd/m/yyyy is day first');
check(dateOrderOfFormat('dd/mm/yyyy') === 'dmy', 'dd/mm/yyyy is day first');
check(dateOrderOfFormat('yyyy-mm-dd') === null, 'a year-first format says nothing to disambiguate');
check(dateOrderOfFormat('General') === null && dateOrderOfFormat(null) === null, 'a cell with no date format gets no label');
check(dateOrderOfFormat('mmm') === null, 'a format with no day says nothing');
check(dateOrderLabel('mdy') === 'شهر / يوم / سنة' && dateOrderLabel('dmy') === 'يوم / شهر / سنة', 'the two labels');
check(dateOrderLabel(null) === null, 'no order, no label');
const orderMap = dateCellOrderByHeader(['51020', new Date(2026, 11, 3), 'نص'], [null, 'm/d/yyyy', 'd/m/yyyy'], ['الكود', 'تاريخ بدايه الاشتراك', 'ملاحظة']);
check(orderMap['تاريخ بدايه الاشتراك'] === 'mdy', 'the order is kept for the date cell only', JSON.stringify(orderMap));
check(!('ملاحظة' in orderMap), 'a text cell gets no order');
const withOrder = { raw_data: { 'تاريخ بدايه الاشتراك': '12/3/2026', __date_order: { 'تاريخ بدايه الاشتراك': 'mdy' } } };
check(sheetDateOrderOf(withOrder, ['تاريخ بدايه الاشتراك']) === 'mdy', 'the saved order is read back');
check(dateOrderLabel(waradDateOrder(withOrder, startCol)) === 'شهر / يوم / سنة', 'and becomes the label under the value');
check(waradDateOrder({ raw_data: {} }, startCol) === null, 'an old row with no saved format prints no label');


// ── a resignation counts only in the newest resignation sheet of its account ──
const resOldRow = { national_id: '29412031701771', resignation_date: '2026-01-01', import_id: 'imp-old' };
const resNewRow = { national_id: '29902060101038', resignation_date: '2026-05-05', import_id: 'imp-new' };
const resOtherRow = { national_id: '29412031701771', resignation_date: '2026-02-02', import_id: 'imp-modern' };
const accountOf = (id) => (String(id).startsWith('imp-modern') ? 2 : 1);
const latest = new Map([[1, 'imp-new'], [2, 'imp-modern']]);
const resKept = resignationsFromLatestImport([resOldRow, resNewRow, resOtherRow], accountOf, latest);
check(resKept.length === 2, 'a row the newest resignation sheet no longer has is cancelled', JSON.stringify(resKept.map((r) => r.import_id)));
check(!resKept.some((r) => r.import_id === 'imp-old'), 'the dropped row does not mark him resigned');
check(resKept.some((r) => r.import_id === 'imp-modern'), 'another account keeps its own row');
const resNoUpload = resignationsFromLatestImport([resOldRow], accountOf, new Map());
check(resNoUpload.length === 1, 'with no upload record nothing is cancelled on a guess');
const resUnknown = resignationsFromLatestImport([{ ...resOldRow, import_id: 'imp-unknown' }], () => null, latest);
check(resUnknown.length === 0, 'a row whose account nothing proves marks nobody');


// ── the status word is computed, never read from a stored cell ───────────────
check(statusWordOf('active') === 'Active', 'in the last payroll month(s) is Active');
check(statusWordOf('not_active') === 'Not active', 'absent from them is Not active');
check(statusWordOf('resigned') === 'استقالة', 'a recorded resignation is استقالة');
check(statusWordOf('unknown') === null, 'no payroll data has no word, and the card prints «--»');
check(statusWordOf(null) === null, 'nothing computed, nothing claimed');


// ── no stored status can reach a screen through the field-source map ────────
const view = toFieldSourceView({
  current_status: { field_name: 'current_status', label_ar: 'حالة العمل', effective_value: 'استقالة', source_sheet: 'Database', is_manual: false, is_overridable: true, imported_value: 'استقالة', has_disagreement: false },
  job_title: { field_name: 'job_title', label_ar: 'الوظيفة', effective_value: 'اداري', source_sheet: 'Database', is_manual: false, is_overridable: true, imported_value: 'اداري', has_disagreement: false },
});
check(!('current_status' in view), 'a stored status is dropped from the field-source map');
check(view.job_title?.effective_value === 'اداري', 'other fields keep their value');

console.log(`RESULT pass=${pass} fail=${fail}`);
for (const f of failures) console.log('FAIL', f);
process.exit(fail === 0 ? 0 : 1);
