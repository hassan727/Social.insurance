// The totals line of a payroll sheet is not a person.
//
//   node --experimental-strip-types tests/totalsRow.check.mjs
//
// Hassan, 2026-12-29: a 4,720-row payroll sheet produced 4,719 people and one row
// in review — the totals line, read as an employee with a bad national id. The old
// rule needed the code AND the name cells to be empty, but a totals line carries its
// label in the name column, so it never matched.
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const out = mkdtempSync(join(tmpdir(), 'totals-row-'));
execFileSync(join(process.cwd(), 'node_modules/.bin/tsc'), [
  '--target', 'es2022', '--module', 'commonjs', '--outDir', out, 'lib/totalsRow.ts',
], { stdio: 'inherit' });
const require = createRequire(import.meta.url);
const { isTotalsRow } = require(join(out, 'totalsRow.js'));

let failures = 0;
const check = (name, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  (' + extra + ')' : ''}`);
  if (!cond) failures++;
};

// The shape that failed today: the label sits in the name column, the numbers fill
// the rest of the row, and the code/national-id cells are not empty.
check('label in the name column is a totals row',
  isTotalsRow(['52064', 'أحمد أشرف', 'الإجمالي', '4720', '150000.00', '81.25']));
check('label in the first cell is a totals row',
  isTotalsRow(['الإجمالى', '4720', '150000.00']));
check('spelling without hamza is a totals row', isTotalsRow(['اجمالى', '4720']));
check('spelling with hamza under the alef is a totals row', isTotalsRow(['إجمالي', '4720']));
check('tatweel inside the label is a totals row', isTotalsRow(['الإجــمالى', '4720']));
check('trailing colon is a totals row', isTotalsRow(['الإجمالي:', '4720']));
check('English total is a totals row', isTotalsRow(['TOTAL', '4720']));
check('an ordinary employee row is not', !isTotalsRow(['52064', 'أحمد أشرف عبد المنعم عمار', '30004251702594', '18']));
check('a name that merely contains the word is not', !isTotalsRow(['52064', 'شركة الإجمالي للتجارة', '30004251702594']));
check('empty cells are not a totals row', !isTotalsRow(['', '   ', null]));

console.log(failures === 0 ? 'RESULT pass' : `RESULT fail=${failures}`);
process.exit(failures === 0 ? 0 : 1);
