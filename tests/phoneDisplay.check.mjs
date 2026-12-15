// One phone number on screen, eleven digits starting 01 (Hassan, 2026-12-16).
//
// The stored value is never changed: the sheet keeps what it wrote. These checks
// pin the display rule and the shapes it refuses to guess at.
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const out = mkdtempSync(join(tmpdir(), 'phone-display-'));
execFileSync(join(process.cwd(), 'node_modules/.bin/tsc'), [
  '--target', 'es2022', '--module', 'commonjs', '--outDir', out, 'lib/sheetFields.ts',
], { stdio: 'inherit' });
const require = createRequire(import.meta.url);
const { displayPhone, mergePhones, phonesAsText } = require(join(out, 'sheetFields.js'));

let failures = 0;
let passes = 0;
const check = (name, got, want) => {
  const ok = got === want;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  (${JSON.stringify(got)}${ok ? '' : ' ≠ ' + JSON.stringify(want)})`);
  if (ok) passes++; else failures++;
};

// 10 digits starting with 1 → a 0 in front
check('sheet 10 digits', displayPhone('1277174015'), '01277174015');
check('sheet 10 digits, 011 prefix', displayPhone('1012345678'), '01012345678');
// already 11 digits starting 01 → as it is
check('already 11 digits', displayPhone('01277174015'), '01277174015');
// +20 and 0020 → drop the code, put the 0
check('+20', displayPhone('+201277174015'), '01277174015');
check('0020', displayPhone('00201277174015'), '01277174015');
check('+20 with spaces', displayPhone('+20 127 717 4015'), '01277174015');
// anything else is shown exactly as stored — no guessing
check('short number', displayPhone('12345'), '12345');
check('letters', displayPhone('غير مسجل'), 'غير مسجل');
check('landline 8 digits', displayPhone('0223456789'), '0223456789');
check('10 digits starting 0 but not 01', displayPhone('0123456789'), '0123456789');
check('empty', displayPhone(''), '');
check('dash', displayPhone('—'), '');
check('null', displayPhone(null), '');
// the number itself is a stored value: the input object is untouched
const row = { phone: '1277174015' };
displayPhone(row.phone);
check('stored value unchanged', row.phone, '1277174015');

// ── every number, not one ────────────────────────────────────────────────────
// Two sheets, the same number written two ways: one line, both sources.
const same = mergePhones([
  { value: '1277174015', source_sheet: 'غاز — Database' },
  { value: '01277174015', source_sheet: 'غاز — New' },
]);
check('same number twice → one line', same.length, 1);
check('…with both sources', same[0]?.sources.join('|'), 'غاز — Database|غاز — New');
// Two different numbers: both kept, neither chosen.
const two = mergePhones([
  { value: '1277174015', source_sheet: 'غاز — Database' },
  { value: '1099998888', source_sheet: 'مودرن — Database' },
]);
check('two different numbers → two lines', two.length, 2);
check('first number', two[0]?.value, '01277174015');
check('second number', two[1]?.value, '01099998888');
// An empty cell is not a number.
check('empty rows dropped', mergePhones([{ value: '', source_sheet: 'x' }, { value: '0', source_sheet: 'y' }]).length, 0);
// The list and the export carry all of them on one line.
check('phones as text', phonesAsText(two), '01277174015، 01099998888');
check('phones as text falls back', phonesAsText([], '1277174015'), '01277174015');

console.log(`RESULT pass=${passes} fail=${failures}`);
process.exit(failures ? 1 : 0);
