// A resignation row belongs to the account whose RES. sheet it came from
// (Hassan, 2026-12-17): «الموظف مستقيل بمجرد إن رقم قومي بتاعه موجود في صف في شيت
// الاستقالات (RES.) الخاص بأكونته»، وصف من أكونت تاني مينفعش يعلّمه مستقيل.
//
// The rule lives in lib/resignationScope.ts (pure) and is applied in
// lib/activityStatus.ts (the state) and lib/lookupService.ts (the card). This check
// drives the real module and then proves the two callers cannot fall back to the
// account-blind set.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const out = mkdtempSync(join(tmpdir(), 'resignation-scope-'));
execFileSync(join(process.cwd(), 'node_modules/.bin/tsc'), [
  '--target', 'es2022', '--module', 'commonjs', '--outDir', out,
  'lib/resignationScope.ts',
], { stdio: 'inherit' });
const require = createRequire(import.meta.url);
const {
  resignationAccountOfFile,
  groupResignationsByAccount,
  rowsForAccount,
  GAS_ACCOUNT_ID,
  MODERN_ACCOUNT_ID,
} = require(join(out, 'resignationScope.js'));

let failures = 0;
const check = (name, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  (' + extra + ')' : ''}`);
  if (!cond) failures++;
};

// ── the file names the account ───────────────────────────────────────────────
check('«Modern Gas.xlsx» is Modern', resignationAccountOfFile('Modern Gas.xlsx') === MODERN_ACCOUNT_ID);
check('«EGYPT GAS.xlsx» is Gas', resignationAccountOfFile('EGYPT GAS.xlsx') === GAS_ACCOUNT_ID);
check('«EGYPT GAS (3).xlsx» is Gas', resignationAccountOfFile('EGYPT GAS (3).xlsx') === GAS_ACCOUNT_ID);
check('a file that names no account attributes nothing', resignationAccountOfFile('RES.xlsx') === null);
check('an empty file name attributes nothing', resignationAccountOfFile(null) === null);

// ── the real case: the same national id in Modern's sheet only ───────────────
// 29412031701771 is a Gas employee (code 51020, payroll through 11/2026 in Gas).
// His only resignation row came from «Modern Gas.xlsx» with no date and no type.
const files = new Map([
  ['imp-gas', 'EGYPT GAS.xlsx'],
  ['imp-modern', 'Modern Gas.xlsx'],
  ['imp-unknown', 'RES.xlsx'],
]);
const rows = [
  { national_id: '29412031701771', resignation_date: null, import_id: 'imp-modern' },
  { national_id: '29001010101234', resignation_date: null, import_id: 'imp-gas' },
  { national_id: '29505050505432', resignation_date: '2026-11-30', import_id: 'imp-gas' },
  { national_id: '29606060606543', resignation_date: '2026-10-01', import_id: 'imp-unknown' },
];
const grouped = groupResignationsByAccount(rows, files);

check('a Modern row is not in the Gas set', !grouped.byAccount.get(GAS_ACCOUNT_ID).has('29412031701771'));
check('a Modern row is in the Modern set', grouped.byAccount.get(MODERN_ACCOUNT_ID).has('29412031701771'));
check('a row with the national id alone counts (no date, no type)',
  grouped.byAccount.get(GAS_ACCOUNT_ID).has('29001010101234'));
check('a row whose file names no account decides nothing',
  !grouped.allNids.has('29606060606543') || grouped.unattributed === 1);
check('the unattributed row is counted', grouped.unattributed === 1);
check('every national id is still listed for display only',
  grouped.allNids.has('29412031701771') && grouped.allNids.has('29001010101234'));

// ── the dates are the account's own ──────────────────────────────────────────
check('the date comes from his own account\'s row',
  grouped.datesByAccount.get(GAS_ACCOUNT_ID).get('29505050505432') === '2026-11-30');
check('a Modern row carries no date into Gas',
  (grouped.datesByAccount.get(GAS_ACCOUNT_ID).get('29412031701771') ?? null) === null);

// ── which rows may reach the card ────────────────────────────────────────────
check('the Gas card keeps the Gas rows only',
  rowsForAccount(rows, GAS_ACCOUNT_ID, files).every((r) => r.import_id === 'imp-gas'));
check('the Modern card keeps the Modern row',
  rowsForAccount(rows, MODERN_ACCOUNT_ID, files).length === 1);
check('with no resolved account nothing reaches the card',
  rowsForAccount(rows, null, files).length === 0);

// ── the callers cannot use the account-blind set to decide a state ───────────
const activity = readFileSync('lib/activityStatus.ts', 'utf8');
const decision = activity.slice(
  activity.indexOf('export function computeActivity'),
  activity.indexOf('export function computeActivity') + 1200
);
check('the state is decided from the account-scoped set', decision.includes('resignedByAccount'));
check('the account-blind set never decides the state', !/ctx\.resignedNids\.has\(/.test(decision));
check('the resignation label is the word alone', (() => {
  const sheetDates = readFileSync('lib/sheetDates.ts', 'utf8');
  const fn = sheetDates.slice(sheetDates.indexOf('export function resignationChipLabel'));
  return fn.slice(0, 200).includes("return 'استقالة'") && !fn.slice(0, 200).includes('dmy');
})());

const card = readFileSync('lib/lookupService.ts', 'utf8');
check('the card filters the resignation rows by the resolved account',
  card.includes('scopeResignationRows(resignationRecords, resolvedAccountId)'));

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
