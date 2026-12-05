// Plain node check for lib/reports/exportStatement.ts
//   node tests/exportStatement.check.mjs
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

// built inside node_modules so the compiled file can still resolve 'xlsx'
const out = mkdtempSync(join(process.cwd(), 'node_modules', '.export-build-'));
execFileSync(join(process.cwd(), 'node_modules/.bin/tsc'), [
  '--target', 'es2022', '--module', 'commonjs', '--esModuleInterop', '--outDir', out,
  'lib/reports/exportStatement.ts',
], { stdio: 'inherit' });
const require = createRequire(import.meta.url);
const { buildStatementWorkbook, statementFileName } = require(join(out, 'reports/exportStatement.js'));
const { buildStatement, STATEMENT_COLUMNS } = require(join(out, 'reports/statement.js'));
const { DEFAULT_RULES, resolvePeriod } = require(join(out, 'reportRules.js'));
const XLSX = require(join(process.cwd(), 'node_modules/xlsx'));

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

const payroll = [
  { id: 'p1', personId: 'person-a', nationalId: '28710010125572', employeeCode: '50021', employeeName: 'مصطفى محمد', jobTitle: 'عامل', region: 'المركزية', department: null, insuranceNumber: null, raw: { 'مرتب شهر يونيو /2026': '8000', 'صافى التحويل': '7000' } },
  { id: 'p2', personId: null, nationalId: null, employeeCode: '50999', employeeName: 'صف مش مربوط', jobTitle: null, region: null, department: null, insuranceNumber: null, raw: { 'مرتب شهر يونيو /2026': '6000' } },
];
const insurance = [
  { id: 'i1', personId: 'person-a', nationalId: '28710010125572', employeeCode: '50021', employeeName: 'مصطفى محمد', jobTitle: 'عامل', region: 'المركزية', department: null, insuranceNumber: '43660004', raw: { 'الأجر الشهرى التأميني': '7000' } },
];
const numbers = new Map([['2:person-a', 'MG-000001']]);
const { rows, summary } = buildStatement({ accountId: 2, payroll, insurance, operatingNumbers: numbers, rules: DEFAULT_RULES });
const period = resolvePeriod({ year: 2026, month: 6 }, new Date('2026-12-05T10:00:00'));

const buffer = buildStatementWorkbook({ accountLabel: 'MG', period, rules: DEFAULT_RULES, rows, summary });
check(Buffer.isBuffer(buffer) && buffer.length > 2000, 'a real xlsx buffer comes back', `${buffer && buffer.length} bytes`);

const wb = XLSX.read(buffer, { type: 'buffer' });
check(wb.SheetNames.length === 2, 'two sheets', wb.SheetNames.join(','));
check(wb.SheetNames[0] === 'الكشف' && wb.SheetNames[1] === 'الملخص', 'sheet names', wb.SheetNames.join(','));

const sheet = XLSX.utils.sheet_to_json(wb.Sheets['الكشف'], { header: 1, raw: true, defval: '' });
check(sheet.length === rows.length + 1, 'header plus one row per person', String(sheet.length));
const header = sheet[0];
check(header.length === STATEMENT_COLUMNS.length, 'column count', String(header.length));
check(header[0] === 'رقم النظام' && header[8] === 'المرتب', 'header labels', header.slice(0, 10).join(' | '));

const first = sheet[1];
check(first[0] === 'MG-000001', 'system number in the first cell', String(first[0]));
check(first[8] === 8000, 'salary stays a number', JSON.stringify(first[8]));
check(first[11] === 7000, 'insured wage stays a number', JSON.stringify(first[11]));
check(typeof first[15] === 'string' && first[15].includes('الحصص محسوبة'), 'notes are joined text', String(first[15]));

const last = sheet[sheet.length - 1];
check(String(last[2]).includes('صف مش مربوط'), 'the unlinked row is exported too', String(last[2]));
check(String(last[15]).includes('مش مربوط'), 'the unlinked row says so in the notes', String(last[15]));

const summarySheet = XLSX.utils.sheet_to_json(wb.Sheets['الملخص'], { header: 1, raw: true, defval: '' });
const flat = summarySheet.map((r) => r.join(' | ')).join('\n');
check(flat.includes('MG'), 'account on the summary', 'missing account');
check(flat.includes('يونيو 2026'), 'period on the summary', 'missing period');
check(flat.includes('7000') && flat.includes('2700') && flat.includes('16700'), 'the rules that were applied', 'rules missing');
check(flat.includes('إجمالي المرتبات') && flat.includes('14000'), 'totals on the summary', 'missing totals');

const name = statementFileName('MG', period);
check(name === 'كشف-MG-2026-06.xlsx', 'file name', name);
check(statementFileName('E/G:M*G', period).indexOf('/') === -1, 'file name is safe', statementFileName('E/G:M*G', period));

console.log(`RESULT pass=${pass} fail=${fail}`);
if (fail) {
  console.log('\nFAILURES:');
  failures.forEach((f) => console.log(' - ' + f));
  process.exitCode = 1;
}
