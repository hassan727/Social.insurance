// A row's identity is read through the one synonym table, whatever the file calls its
// columns. The May 2026 payroll file has «رقم الاداء الجديد» and no national-ID column at
// all; October's is «رقم اداء» with the national ID in scientific notation. Before this,
// the importer knew three spellings of the code, read none of these, and created 2,944
// employees with no code.
// lib/rowIdentity.ts reads the fields from the columns the column dictionary bound.
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const out = mkdtempSync(join(tmpdir(), 'row-identity-'));
execFileSync(join(process.cwd(), 'node_modules/.bin/tsc'), [
  '--target', 'es2022', '--module', 'commonjs', '--moduleResolution', 'node', '--outDir', out,
  'lib/rowIdentity.ts', 'lib/columnDictionary.ts',
], { stdio: 'inherit' });
const require = createRequire(import.meta.url);
const { readRowIdentity } = require(join(out, 'rowIdentity.js'));

const bind = (list) => list.map(([header, field], index) => ({ index, header, field, method: field ? 'exact' : 'none', candidates: [] }));

let failures = 0;
const check = (name, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  (' + extra + ')' : ''}`);
  if (!cond) failures++;
};

// ── May 2026 (Modern Gas): code + name, no national-ID column ───────────────
const mayHeaders = ['م', 'رقم الاداء الجديد', 'الاسم', 'تاريخ الالتحاق بالعمل', 'تاريخ الانقطاع', 'الوظيفة', 'موقع العمل', ' المرتب ', ' الاجمالى   '];
const mayBind = bind([['م', null], ['رقم الاداء الجديد', 'employee_code'], ['الاسم', 'employee_name'], ['تاريخ الالتحاق بالعمل', 'hire_date'], ['تاريخ الانقطاع', 'end_date'], ['الوظيفة', 'job_title'], ['موقع العمل', 'region'], [' المرتب ', 'salary'], [' الاجمالى   ', 'gross_total']]);
const mayRow = [1, '50003', 'رنا كمال الدين محمد شاكر', '2010/09/01', '1900/01/00', 'كاتب', 'العريش', ' 6,288.17 ', ' 7,988.17 '];
let r = readRowIdentity({}, mayBind, mayRow);
check('May: the code is read from «رقم الاداء الجديد»', r.code === '50003', String(r.code));
check('May: the name is read', r.name === 'رنا كمال الدين محمد شاكر', String(r.name));
check('May: no national ID, and none invented', r.nationalId === null, String(r.nationalId));

// ── October 2026: «رقم اداء» and a national ID written as 2.91033E+13 ──────
const octRow = ['50003', 'رنا كمال الدين محمد شاكر', '2.91033E+13', 'كاتب', 'العريش', '6768.31', '6768.31'];
const octBind = bind([['رقم اداء', 'employee_code'], ['الاسم', 'employee_name'], ['الرقم القومى ', 'national_id'], ['الوظيفة', 'job_title'], ['موقع العمل', 'region'], ['مرتب اكتوبر ', 'salary'], ['صافى التحويل', 'net_pay']]);
r = readRowIdentity({}, octBind, octRow);
check('October: the code is read from «رقم اداء»', r.code === '50003', String(r.code));
check('October: the name is read', r.name === 'رنا كمال الدين محمد شاكر', String(r.name));
check('October: the national-ID cell is read as written', r.nationalId === '2.91033E+13', String(r.nationalId));

// ── A registered sheet: the importer's own field keys ──────────────────────
r = readRowIdentity({ employee_code: '50062', national_id: '28403141802871', employee_name: 'باسم احمد مصطفى احمد' }, [], []);
check('a registered mapping is read by its own keys', r.code === '50062' && r.nationalId === '28403141802871' && r.name === 'باسم احمد مصطفى احمد');

// ── The formatted value wins over the raw cell ─────────────────────────────
r = readRowIdentity({ employee_code: '50062' }, bind([['رقم الاداء الجديد', 'employee_code']]), ['50062.0']);
check('the importer\'s formatted value wins over the raw cell', r.code === '50062', String(r.code));

// ── A column the dictionary never bound is not guessed ────────────────────
r = readRowIdentity({}, bind([['الاسم', 'employee_name'], ['كود الصرف', null]]), ['محمد حسن', 'A-1']);
check('an unbound column gives no code', r.code === null, String(r.code));

// ── An empty row is empty ─────────────────────────────────────────────────
r = readRowIdentity({}, mayBind, []);
check('an empty row has no identity fields', r.code === null && r.name === null && r.nationalId === null);

console.log(`\n${failures === 0 ? 'ALL PASS' : failures + ' FAILURE(S)'}`);
process.exit(failures === 0 ? 0 : 1);
