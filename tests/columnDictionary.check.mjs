// The column dictionary: what the uploaded sheets themselves call each field.
// Hassan, 2026-12-20: «بدل نص ثابت، اعمل قاموس/دفتر لرؤوس الأعمدة بيتعلم من الشيتات نفسها».
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const out = mkdtempSync(join(tmpdir(), 'col-dict-'));
execFileSync(join(process.cwd(), 'node_modules/.bin/tsc'), [
  '--target', 'es2022', '--module', 'commonjs', '--moduleResolution', 'node', '--outDir', out,
  'lib/columnDictionary.ts',
], { stdio: 'inherit' });
const require = createRequire(import.meta.url);
const { buildDictionary, bindHeaders, unboundHeaders, foldHeader } = require(join(out, 'columnDictionary.js'));

let failures = 0;
const check = (name, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  (' + extra + ')' : ''}`);
  if (!cond) failures++;
};

// The dictionary as the database seeds it: the registered sheets' own spellings, and the
// headers the stored rows actually carry (unbound until something places them).
const dict = buildDictionary([
  { field: 'employee_code', alias: 'الكود' },
  { field: 'employee_code', alias: 'code' },
  { field: 'employee_code', alias: 'رقم الاداء' },
  { field: 'national_id', alias: 'الرقم القومي' },
  { field: 'national_id', alias: 'national_id' },
  { field: 'employee_name', alias: 'الاسم' },
  { field: 'employee_name', alias: 'name' },
  { field: 'insured_wage', alias: 'الأجر الشهرى التأميني' },
  { field: null, alias: 'رقم الاداء الجديد' },
  { field: null, alias: 'رقم اداء' },
  { field: null, alias: 'ID' },
]);

// ── folding: two spellings of one header are one header ─────────────────────
check('الرقم القومى and الرقم القومي fold the same', foldHeader('الرقم القومى ') === foldHeader('الرقم القومي'));
check('spaces and marks do not make a new header', foldHeader('الرقم  القومي') === foldHeader('الرقم القومي'));

// ── exact: a spelling the dictionary already knows ─────────────────────────
const may = bindHeaders(['م', 'رقم الاداء الجديد', 'الاسم', 'المرتب'], dict, [
  [1, '50003', 'رنا كمال الدين محمد شاكر', '6288.17'],
  [2, '50004', 'احمد بدر حسين بدر بركات', '10747.05'],
  [3, '50005', 'خالد عيد احمد محمد حميدة', '9000'],
  [4, '50006', 'محمد حسن سيد', '8000'],
  [5, '50007', 'سامي فؤاد محمود', '7000'],
]);
const byHeader = (list, h) => list.find((b) => b.header === h);
check('الاسم binds exactly', byHeader(may, 'الاسم')?.field === 'employee_name');
check('رقم الاداء الجديد binds by its start', byHeader(may, 'رقم الاداء الجديد')?.field === 'employee_code',
  byHeader(may, 'رقم الاداء الجديد')?.method);
check('a one-letter counter claims nothing', byHeader(may, 'م')?.field === null);

// ── the English payroll file: ID means nothing, the values mean everything ──
const nov = bindHeaders(['ID', 'Code', 'Name', 'Insurance Wage'], dict, [
  ['29103293400141', '50003', 'رنا كمال الدين محمد شاكر', '4284'],
  ['28211011307937', '50004', 'احمد بدر حسين بدر بركات', '3800'],
  ['29511190101294', '50005', 'خالد عيد احمد محمد حميدة', '4200'],
  ['29001011234567', '50006', 'محمد حسن سيد', '3900'],
  ['29102022345678', '50007', 'سامي فؤاد محمود', '4100'],
]);
check('Code binds by the spelling the dictionary knows', byHeader(nov, 'Code')?.field === 'employee_code');
check('Name binds by the spelling the dictionary knows', byHeader(nov, 'Name')?.field === 'employee_name');
check('ID binds by what the column holds', byHeader(nov, 'ID')?.field === 'national_id', byHeader(nov, 'ID')?.method);
check('Insurance Wage is not forced onto a field', byHeader(nov, 'Insurance Wage')?.field !== 'employee_code');

// ── October: «رقم اداء» and a national ID written as a scientific number ───
const oct = bindHeaders(['رقم اداء', 'الاسم', 'الرقم القومى', 'مرتب اكتوبر'], dict, [
  ['50003', 'رنا كمال الدين محمد شاكر', '2.91033E+13', '6768.31'],
  ['50004', 'احمد بدر حسين بدر بركات', '2.8711E+13', '10076.15'],
  ['50005', 'خالد عيد احمد محمد حميدة', '2.89033E+13', '9000'],
  ['50006', 'محمد حسن سيد', '2.9001E+13', '8000'],
  ['50007', 'سامي فؤاد محمود', '2.9102E+13', '7000'],
]);
check('رقم اداء binds to the code', byHeader(oct, 'رقم اداء')?.field === 'employee_code', byHeader(oct, 'رقم اداء')?.method);
check('الرقم القومى binds to the national ID', byHeader(oct, 'الرقم القومى')?.field === 'national_id');

// ── a header nothing can place is reported, never guessed ──────────────────
const odd = bindHeaders(['كود الصرف', 'الاسم'], dict, [['A-1', 'اسم'], ['A-2', 'اسم تاني']]);
const unbound = unboundHeaders(odd, [['A-1', 'اسم'], ['A-2', 'اسم تاني']]);
check('a header nothing places is unbound', unbound.some((b) => b.header === 'كود الصرف'), JSON.stringify(unbound.map((b) => b.header)));
check('an empty column is not an unbound header', !unbound.some((b) => b.header === ''));

console.log(`\n${failures === 0 ? 'ALL PASS' : failures + ' FAILURE(S)'}`);
process.exit(failures === 0 ? 0 : 1);
