// A date in a sheet is a day, not an instant (Hassan, 2026-12-15).
// The old code used toISOString(), which in Cairo turned 2018-08-01 into 2018-07-31.
// These checks run the same assertions under Cairo and under UTC, because the answer
// must not depend on the server's timezone.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const out = mkdtempSync(join(tmpdir(), 'date-only-'));
execFileSync(join(process.cwd(), 'node_modules/.bin/tsc'), [
  '--target', 'es2022', '--module', 'commonjs', '--outDir', out, 'lib/dateOnly.ts',
], { stdio: 'inherit' });
const require = createRequire(import.meta.url);
const { dateOnly, fromExcelSerial, todayInSheets } = require(join(out, 'dateOnly.js'));
const out2 = mkdtempSync(join(tmpdir(), 'hr-date-'));
execFileSync(join(process.cwd(), 'node_modules/.bin/tsc'), [
  '--target', 'es2022', '--module', 'commonjs', '--outDir', out2, 'lib/hrLetterEngine.ts',
], { stdio: 'inherit' });

let failures = 0;
const check = (name, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  (' + extra + ')' : ''}`);
  if (!cond) failures++;
};

// The three cases Hassan named, plus the boundaries that break on a timezone shift.
check('a Date at Cairo midnight keeps its day', dateOnly(new Date(2018, 7, 1)) === '2018-08-01', String(dateOnly(new Date(2018, 7, 1))));
check('31/12 stays 31/12', dateOnly(new Date(2025, 11, 31)) === '2025-12-31', String(dateOnly(new Date(2025, 11, 31))));
check('1/1 stays 1/1', dateOnly(new Date(2026, 0, 1)) === '2026-01-01', String(dateOnly(new Date(2026, 0, 1))));
check('the last day of a month stays itself', dateOnly(new Date(2026, 1, 28)) === '2026-02-28');
check('a leap day stays itself', dateOnly(new Date(2024, 1, 29)) === '2024-02-29');
check('midnight UTC is the same day in Cairo', dateOnly(new Date('2018-08-01T00:00:00Z')) === '2018-08-01');
check('an instant late in the Cairo evening is still that day', dateOnly(new Date('2018-08-01T21:00:00Z')) === '2018-08-01', String(dateOnly(new Date('2018-08-01T21:00:00Z'))));
check('an instant after Cairo midnight is the next day', dateOnly(new Date('2018-08-01T22:30:00Z')) === '2018-08-02', String(dateOnly(new Date('2018-08-01T22:30:00Z'))));

// Excel day numbers are plain days: no timezone in them at all.
check('serial 43313 is 2018-08-01', fromExcelSerial(43313) === '2018-08-01', String(fromExcelSerial(43313)));
check('a serial with a time fraction keeps its day', fromExcelSerial(43313.75) === '2018-08-01');
check('serial for 31/12/2025', fromExcelSerial(46022) === '2025-12-31', String(fromExcelSerial(46022)));

// Text is stored exactly as written (Hassan, 2026-12-15): no parsing, no reordering.
check('text yyyy-mm-dd stays as written', dateOnly('2018-08-01') === '2018-08-01');
check('text dd/mm/yyyy stays as written', dateOnly('01/08/2018') === '01/08/2018', String(dateOnly('01/08/2018')));
check('31/12/2025 stays 31/12/2025', dateOnly('31/12/2025') === '31/12/2025');
check('1/1/2026 stays 1/1/2026', dateOnly('1/1/2026') === '1/1/2026');
check('a text with a time is not cut', dateOnly('2018-08-01T00:00:00.000Z') === '2018-08-01T00:00:00.000Z');
check('14-12-2025 stays as written', dateOnly('14-12-2025') === '14-12-2025');
check('even an impossible day is not rewritten', dateOnly('2018-02-31') === '2018-02-31');
check('surrounding spaces are trimmed, nothing else', dateOnly('  2018-08-01  ') === '2018-08-01');
check('empty is empty', dateOnly('') === null && dateOnly(null) === null && dateOnly(undefined) === null);
check('a word that is not a date is kept as a word', dateOnly('مستمر') === 'مستمر');

// The sheet round trip: an .xlsx cell holding 2018-08-01 read the way the importer
// reads it (cellDates: true) must still be 2018-08-01 — the original bug in one line.
const XLSX = require('xlsx');
const wb = XLSX.utils.book_new();
const ws = XLSX.utils.aoa_to_sheet([['تاريخ استلام العمل'], [new Date(Date.UTC(2018, 7, 1))]], { cellDates: true });
XLSX.utils.book_append_sheet(wb, ws, 'Database');
const file = join(out, 'probe.xlsx');
XLSX.writeFile(wb, file);
const read = XLSX.readFile ? XLSX.readFile(file, { cellDates: true }) : XLSX.read(require('node:fs').readFileSync(file), { type: 'buffer', cellDates: true });
const cell = read.Sheets['Database']['A2'];
check('the workbook cell comes back as a Date', cell.v instanceof Date, String(cell.v));
check('and its day is 2018-08-01', dateOnly(cell.v) === '2018-08-01', String(dateOnly(cell.v)));

check('today is a real yyyy-mm-dd in Cairo', /^\d{4}-\d{2}-\d{2}$/.test(todayInSheets()), todayInSheets());

// The letter keeps its «dd / mm / yyyy» shape, but only reorders the stored text.
const { egDate } = require(join(out2, 'hrLetterEngine.js'));
const plain = (x) => String(x).replace(/\u00A0/g, ' ');
check('the letter prints 01 / 08 / 2018 from a stored 2018-08-01', plain(egDate('2018-08-01')) === '01 / 08 / 2018', plain(egDate('2018-08-01')));
check('and 31 / 07 / 2018 from a stored 2018-07-31', plain(egDate('2018-07-31')) === '31 / 07 / 2018');
check('a stored dd/mm/yyyy is printed as it came', egDate('01/08/2018') === '01/08/2018');
check('a word is printed as it came', egDate('مستمر') === 'مستمر');
check('no day is added or removed', plain(egDate('2026-01-01')) === '01 / 01 / 2026');

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
