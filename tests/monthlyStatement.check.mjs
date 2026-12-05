// Plain node check for lib/reports/statement.ts and the field reader it uses.
//   node --experimental-strip-types tests/monthlyStatement.check.mjs
// The module under test imports its siblings without a file extension (that is
// what Next needs), so it is compiled to plain JavaScript first and then loaded.
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const out = mkdtempSync(join(tmpdir(), 'statement-build-'));
execFileSync(join(process.cwd(), 'node_modules/.bin/tsc'), [
  '--target', 'es2022', '--module', 'commonjs', '--outDir', out,
  'lib/reports/statement.ts',
], { stdio: 'inherit' });
const require = createRequire(import.meta.url);
const { buildStatement, STATEMENT_COLUMNS } = require(join(out, 'reports/statement.js'));
const { DEFAULT_RULES } = require(join(out, 'reportRules.js'));
const { readFieldValue, readNumberField } = require(join(out, 'importMapping.js'));

let pass = 0;
let fail = 0;
const failures = [];
const check = (ok, label, detail) => {
  if (ok) pass++;
  else {
    fail++;
    failures.push(`${label}: ${detail}`);
  }
};

// ---- the reader finds the figure whatever the header was called ----
const insRaw = {
  'م': '1',
  'رقم الاداء': '50021',
  'الاسم': 'مصطفى محمد عبد الله',
  'الوظيفة': 'عامل',
  'الموقع': 'المركزية',
  'الرقم التأمينى': '43660004',
  'الرقم القومى': '28710010125572',
  'الحالة التامينية': 'مؤمن عليه',
  'الأجر الشهرى التأميني': '7000',
  'حصة الموظف 11%': '770',
  'حصة الشركة 18.75%': '1312.5',
  'اجمالي مبلغ الاشتراك الشهري': '2082.5',
};
check(readNumberField(insRaw, 'insured_wage') === 7000, 'read wage from the real header', String(readNumberField(insRaw, 'insured_wage')));
check(readNumberField(insRaw, 'employee_share') === 770, 'read employee share from «حصة الموظف 11%»', String(readNumberField(insRaw, 'employee_share')));
check(readNumberField(insRaw, 'employer_share') === 1312.5, 'read employer share from «حصة الشركة 18.75%»', String(readNumberField(insRaw, 'employer_share')));
check(readNumberField(insRaw, 'total_contribution') === 2082.5, 'read total', String(readNumberField(insRaw, 'total_contribution')));
check(readFieldValue(insRaw, 'employee_code') === '50021', 'read code from «رقم الاداء»', String(readFieldValue(insRaw, 'employee_code')));
check(readFieldValue(insRaw, 'employee_name') === 'مصطفى محمد عبد الله', 'read name', String(readFieldValue(insRaw, 'employee_name')));

const otherSpelling = { 'الاجر التأميني': '6500', 'حصة العامل': '715', 'حصة صاحب العمل': '1218.75' };
check(readNumberField(otherSpelling, 'insured_wage') === 6500, 'read the other wage spelling', String(readNumberField(otherSpelling, 'insured_wage')));
check(readNumberField(otherSpelling, 'employee_share') === 715, 'read the other share spelling', String(readNumberField(otherSpelling, 'employee_share')));

const payrollRaw = { 'مرتب شهر يونيو /2026': '8,500.50', 'صافى التحويل': '7٬200', 'خصو سلفة /نفقة': '300', 'رقم الاداء الجديد': '50021' };
check(readNumberField(payrollRaw, 'salary') === 8500.5, 'read salary with a comma', String(readNumberField(payrollRaw, 'salary')));
check(readNumberField(payrollRaw, 'net_pay') === 7200, 'read net with Arabic digits', String(readNumberField(payrollRaw, 'net_pay')));
check(readNumberField(payrollRaw, 'deductions') === 300, 'read deductions from «خصو سلفة /نفقة»', String(readNumberField(payrollRaw, 'deductions')));
check(readNumberField({}, 'salary') === null, 'missing value is null', String(readNumberField({}, 'salary')));

// ---- the statement ----
const payroll = [
  { id: 'p1', personId: 'person-a', nationalId: '28710010125572', employeeCode: '50021', employeeName: 'مصطفى محمد', jobTitle: 'عامل', region: 'المركزية', department: null, insuranceNumber: null, raw: { 'مرتب شهر يونيو /2026': '8000', 'صافى التحويل': '7000', 'خصو سلفة /نفقة': '1000' } },
  { id: 'p2', personId: 'person-b', nationalId: '29212202100054', employeeCode: '50558', employeeName: 'احمد مصطفى', jobTitle: 'سائق', region: 'العريش', department: null, insuranceNumber: null, raw: { 'مرتب شهر يونيو /2026': '4000' } },
  { id: 'p3', personId: null, nationalId: null, employeeCode: '50999', employeeName: 'صف مش مربوط', jobTitle: null, region: null, department: null, insuranceNumber: null, raw: { 'مرتب شهر يونيو /2026': '6000' } },
];
const insurance = [
  { id: 'i1', personId: 'person-a', nationalId: '28710010125572', employeeCode: '50021', employeeName: 'مصطفى محمد', jobTitle: 'عامل', region: 'المركزية', department: null, insuranceNumber: '43660004', raw: { 'الأجر الشهرى التأميني': '7000', 'حصة الموظف 11%': '770', 'حصة الشركة 18.75%': '1312.5', 'اجمالي مبلغ الاشتراك الشهري': '2082.5' } },
  { id: 'i2', personId: 'person-c', nationalId: '29103293400141', employeeCode: '50003', employeeName: 'رنا كمال', jobTitle: 'عامل', region: 'العريش', department: null, insuranceNumber: '82370609', raw: { 'الأجر الشهرى التأميني': '9000' } },
  { id: 'i3', personId: 'person-b', nationalId: '29212202100054', employeeCode: '50558', employeeName: 'احمد مصطفى', jobTitle: 'سائق', region: 'العريش', department: null, insuranceNumber: '69094256', raw: { 'الأجر الشهرى التأميني': '20000' } },
];
const numbers = new Map([
  ['2:person-a', 'MG-000001'],
  ['2:person-b', 'MG-000002'],
  ['2:person-c', 'MG-000003'],
  ['1:person-a', 'EG-000001'],
]);

const { rows, summary } = buildStatement({ accountId: 2, payroll, insurance, operatingNumbers: numbers, rules: DEFAULT_RULES });
const byKey = (k) => rows.find((r) => r.key === k);
const a = byKey('2:person-a');
const b = byKey('2:person-b');
const c = byKey('2:person-c');
const unlinked = rows.find((r) => !r.linked);

check(rows.length === 4, 'four people, one row each', String(rows.length));
check(!!a && !!b && !!c, 'people joined on account + person id', 'missing a joined row');
check(a.operatingNo === 'MG-000001', 'system number comes from the account map', String(a && a.operatingNo));
check(a.salary === 8000 && a.insuredWage === 7000, 'salary and insured wage side by side', JSON.stringify([a.salary, a.insuredWage]));
check(a.employeeShare === 770 && a.employerShare === 1312.5 && a.totalContribution === 2082.5, 'shares come from the file when present', JSON.stringify([a.employeeShare, a.employerShare, a.totalContribution]));
check(a.sharesComputed === false, 'file shares are not marked as computed', String(a.sharesComputed));
check(a.issues.length === 0, 'a complete row has no notes', JSON.stringify(a.issues));

check(!!c && c.hasInsurance && !c.hasPayroll, 'insurance-only person kept', 'missing');
check(c.issues.includes('مفيش مرتب الشهر ده'), 'insurance-only row says there is no payroll', JSON.stringify(c.issues));
check(c.sharesComputed === true, 'shares computed when the file has none', String(c.sharesComputed));
check(c.employeeShare === Math.round(9000 * 0.11 * 100) / 100, 'computed share follows the rules', String(c.employeeShare));
check(c.employerShare === Math.round(9000 * 0.1875 * 100) / 100, 'computed employer share follows the rules', String(c.employerShare));

check(b.insWageInBounds === false, 'wage above the range is flagged', String(b.insWageInBounds));
check(b.issues.some((i) => i.includes('خارج النطاق')), 'out of range note', JSON.stringify(b.issues));
check(b.minWageOk === false, 'salary under the floor is flagged', String(b.minWageOk));

check(!!unlinked && !unlinked.linked, 'an unlinked row stays visible', 'missing');
check(unlinked.issues.some((i) => i.includes('مش مربوط')), 'unlinked row says so', JSON.stringify(unlinked.issues));
check(rows[rows.length - 1].linked === false, 'unlinked rows sort last', 'order');

check(summary.people === 4 && summary.linked === 3 && summary.unlinked === 1, 'summary counts', JSON.stringify(summary));
check(summary.both === 2 && summary.payrollOnly === 1 && summary.insuranceOnly === 1, 'summary coverage', JSON.stringify(summary));
// two rows are under the floor: the person on 4,000 and the unlinked row on 6,000
check(summary.belowFloor === 2 && summary.outOfBounds === 1, 'summary flags', JSON.stringify(summary));
check(summary.totalSalary === 18000 && summary.totalInsuredWage === 36000, 'summary totals', JSON.stringify([summary.totalSalary, summary.totalInsuredWage]));

// a rule change must move the computed figures, with no code change
const raised = buildStatement({ accountId: 2, payroll, insurance, operatingNumbers: numbers, rules: { ...DEFAULT_RULES, employeeShare: 0.12 } });
check(raised.rows.find((r) => r.key === '2:person-c').employeeShare === 1080, 'a rule change moves the computed share', String(raised.rows.find((r) => r.key === '2:person-c').employeeShare));
const lowerFloor = buildStatement({ accountId: 2, payroll, insurance, operatingNumbers: numbers, rules: { ...DEFAULT_RULES, minWage: 3000 } });
check(lowerFloor.summary.belowFloor === 0, 'a lower floor clears the flag', String(lowerFloor.summary.belowFloor));

// a person in another account is never joined by accident
const noCrossAccount = buildStatement({ accountId: 2, payroll: [{ ...payroll[0], personId: 'person-z' }], insurance: [], operatingNumbers: numbers, rules: DEFAULT_RULES });
check(noCrossAccount.rows[0].operatingNo === null, 'no operating number from another account', String(noCrossAccount.rows[0].operatingNo));

check(STATEMENT_COLUMNS.length === 16, 'column list', String(STATEMENT_COLUMNS.length));

console.log(`RESULT pass=${pass} fail=${fail}`);
if (fail) {
  console.log('\nFAILURES:');
  failures.forEach((f) => console.log(' - ' + f));
  process.exitCode = 1;
}
