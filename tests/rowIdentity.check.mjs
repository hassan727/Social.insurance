// A row's identity is read through the one synonym table, whatever the file calls its
// columns. The May 2026 payroll file has «رقم الاداء الجديد» and no national-ID column at
// all; October's is «رقم اداء» with the national ID in scientific notation. Before this,
// the importer knew three spellings of the code, read none of these, and created 2,944
// employees with no code.
// lib/rowIdentity.ts reads the synonym table from lib/importMapping.ts, so both are
// compiled together and loaded as CommonJS — the pattern tests/personIdentity.check.mjs uses.
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const out = mkdtempSync(join(tmpdir(), 'row-identity-'));
execFileSync(join(process.cwd(), 'node_modules/.bin/tsc'), [
  '--target', 'es2022', '--module', 'commonjs', '--moduleResolution', 'node', '--outDir', out,
  'lib/rowIdentity.ts', 'lib/importMapping.ts', 'lib/dateOnly.ts',
], { stdio: 'inherit' });
const require = createRequire(import.meta.url);
const { readRowIdentity } = require(join(out, 'rowIdentity.js'));

let failures = 0;
const check = (name, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  (' + extra + ')' : ''}`);
  if (!cond) failures++;
};

// ── May 2026 (Modern Gas): code + name, no national-ID column ───────────────
const mayHeaders = ['م', 'رقم الاداء الجديد', 'الاسم', 'تاريخ الالتحاق بالعمل', 'تاريخ الانقطاع', 'الوظيفة', 'موقع العمل', ' المرتب ', ' الاجمالى   '];
const mayRow = [1, '50003', 'رنا كمال الدين محمد شاكر', '2010/09/01', '1900/01/00', 'كاتب', 'العريش', ' 6,288.17 ', ' 7,988.17 '];
let r = readRowIdentity({}, mayHeaders, mayRow);
check('May: the code is read from «رقم الاداء الجديد»', r.code === '50003', String(r.code));
check('May: the name is read', r.name === 'رنا كمال الدين محمد شاكر', String(r.name));
check('May: no national ID, and none invented', r.nationalId === null, String(r.nationalId));

// ── October 2026: «رقم اداء» and a national ID written as 2.91033E+13 ──────
const octHeaders = ['رقم اداء', 'الاسم', 'الرقم القومى ', 'الوظيفة', 'موقع العمل', 'مرتب اكتوبر ', 'صافى التحويل'];
const octRow = ['50003', 'رنا كمال الدين محمد شاكر', '2.91033E+13', 'كاتب', 'العريش', '6768.31', '6768.31'];
r = readRowIdentity({}, octHeaders, octRow);
check('October: the code is read from «رقم اداء»', r.code === '50003', String(r.code));
check('October: the name is read', r.name === 'رنا كمال الدين محمد شاكر', String(r.name));
check('October: the national-ID cell is read as written', r.nationalId === '2.91033E+13', String(r.nationalId));

// ── A registered sheet: the importer's own field keys ──────────────────────
r = readRowIdentity({ employee_code: '50062', national_id: '28403141802871', employee_name: 'باسم احمد مصطفى احمد' }, [], []);
check('a registered mapping is read by its own keys', r.code === '50062' && r.nationalId === '28403141802871' && r.name === 'باسم احمد مصطفى احمد');

// ── The formatted value wins over the raw cell ─────────────────────────────
r = readRowIdentity({ employee_code: '50062' }, ['رقم الاداء الجديد'], ['50062.0']);
check('the importer\'s formatted value wins over the raw cell', r.code === '50062', String(r.code));

// ── English headers ───────────────────────────────────────────────────────
r = readRowIdentity({}, ['Employee Code', 'Name', 'National ID'], ['51234', 'Ali Hassan', '29001011234567']);
check('English headers are read too', r.code === '51234' && r.name === 'Ali Hassan' && r.nationalId === '29001011234567');

// ── A file with no code column ────────────────────────────────────────────
r = readRowIdentity({}, ['الاسم', 'الرقم القومى'], ['محمد حسن', '29102022345678']);
check('no code column means no code — nothing is invented', r.code === null, String(r.code));

// ── An empty row is empty ─────────────────────────────────────────────────
r = readRowIdentity({}, mayHeaders, []);
check('an empty row has no identity fields', r.code === null && r.name === null && r.nationalId === null);

console.log(`\n${failures === 0 ? 'ALL PASS' : failures + ' FAILURE(S)'}`);
process.exit(failures === 0 ? 0 : 1);
