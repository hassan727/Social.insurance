// Checks the field reads the old reports use for insurance figures.
// Both real header spellings must land on the same field, so a Modern row and a Gas
// row of the same shape read the same way. Run: npx tsx tests/reportsEngineFields.check.mjs
import { mkdtempSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const buildDir = mkdtempSync(join(tmpdir(), 'reports-fields-'));
execFileSync(join(process.cwd(), 'node_modules/.bin/tsc'), [
  '--target', 'es2022', '--module', 'commonjs', '--esModuleInterop', '--outDir', buildDir, 'lib/importMapping.ts',
], { stdio: 'inherit' });
const require = createRequire(import.meta.url);
const { readNumberField, readFieldValue } = require(join(buildDir, 'importMapping.js'));

let pass = 0;
let fail = 0;
function ok(name, got, want) {
  if (got === want) { pass++; return; }
  fail++;
  console.log(`FAIL ${name}: got ${JSON.stringify(got)} want ${JSON.stringify(want)}`);
}

// A Modern insurance row as it is stored today (sheet header الأجر الشهرى التأميني).
const modern = {
  'م': '2580',
  'الاسم': 'خالد السيد عبد السلام ابراهيم',
  'الموقع': 'ابو زعبل',
  'الوظيفة': 'مساعد براد',
  'الرقم التأميني': '1234567',
  'الأجر الشهرى التأميني': '5385',
  'حصة العامل': '592.35',
  'حصة صاحب العمل': '1009.69',
  'الاجمالي': '1602.04',
};

// A Gas insurance row as it is stored today (sheet header الاجر التاميني).
const gas = {
  'الاسم': 'محمد احمد',
  'الموقع': 'العبور',
  'الوظيفة': 'براد منتج',
  'الرقم التأميني': '7654321',
  'الاجر التاميني': '5944',
  'حصة العامل': '653.84',
  'حصة صاحب العمل': '1114.5',
  'الاجمالي': '1768.34',
};

ok('modern wage', readNumberField(modern, 'insured_wage'), 5385);
ok('gas wage', readNumberField(gas, 'insured_wage'), 5944);
ok('modern worker share', readNumberField(modern, 'employee_share'), 592.35);
ok('modern employer share', readNumberField(modern, 'employer_share'), 1009.69);
// The insurance sheets write the total under «الاجمالي», which the shared mapping calls
// gross_total. The engine reads total_contribution first, then gross_total, then adds the
// two shares itself. This pins that order.
ok('modern total is not under the contribution name', readNumberField(modern, 'total_contribution'), null);
ok('modern total under gross_total', readNumberField(modern, 'gross_total'), 1602.04);
ok('modern total as the engine reads it',
  readNumberField(modern, 'total_contribution') ?? readNumberField(modern, 'gross_total'), 1602.04);
ok('gas total as the engine reads it',
  readNumberField(gas, 'total_contribution') ?? readNumberField(gas, 'gross_total'), 1768.34);
ok('gas employer share', readNumberField(gas, 'employer_share'), 1114.5);
ok('modern job', readFieldValue(modern, 'job_title'), 'مساعد براد');
ok('gas job', readFieldValue(gas, 'job_title'), 'براد منتج');
ok('modern region', readFieldValue(modern, 'region'), 'ابو زعبل');
ok('modern insurance number', readFieldValue(modern, 'insurance_number'), '1234567');

// A sheet with no share columns at all: the engine falls back to the settings rates.
ok('missing share reads null', readNumberField({ 'الأجر الشهرى التأميني': '5385' }, 'employer_share'), null);

// A wage written with an Arabic-Indic digits and a comma must still read as a number.
ok('arabic digits and comma', readNumberField({ 'الاجر التاميني': '٥٬٣٨٥' }, 'insured_wage'), 5385);

console.log(`RESULT pass=${pass} fail=${fail}`);
if (fail > 0) process.exit(1);
