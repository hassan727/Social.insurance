// The failing-id-is-a-search-signal rule (Hassan, 2026-12-15).
// Reference case: code 52118 — one row carries 38303218800511 (reads as 2083),
// other rows of the same employee carry 28303218800511 (his correction, 28 Nov).
//   node --experimental-strip-types tests/nationalIdResolution.check.mjs
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const out = mkdtempSync(join(tmpdir(), 'nid-resolution-'));
execFileSync(join(process.cwd(), 'node_modules/.bin/tsc'), [
  '--target', 'es2022', '--module', 'commonjs', '--outDir', out,
  'lib/nationalId.ts', 'lib/nationalIdResolution.ts',
], { stdio: 'inherit' });
const require = createRequire(import.meta.url);
const { resolveNationalIdForRow, tallyPassingNationalIds } = require(join(out, 'nationalIdResolution.js'));

let failures = 0;
const check = (name, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  (' + extra + ')' : ''}`);
  if (!cond) failures++;
};

// 1. The reference case: one bad row, three good rows for the same code.
const reference = [
  { nationalId: '38303218800511', source: 'Database' },
  { nationalId: '28303218800511', source: 'بيان المرتبات' },
  { nationalId: '28303218800511', source: 'تحويل المرتب' },
  { nationalId: '28303218800511', source: 'Social.insurance' },
];
const r1 = resolveNationalIdForRow('38303218800511', reference);
check('a failing id resolves to the code’s repeating good id', r1.chosen === '28303218800511' && r1.basis === 'majority', `${r1.chosen} / ${r1.basis}`);
check('the failing value is recorded with its administrative reason', r1.failing.length === 1 && r1.failing[0].reason === 'تاريخ الميلاد المسجل داخل الرقم غير صحيح', JSON.stringify(r1.failing));
check('the good id is counted three times with its sources', r1.passing[0]?.count === 3 && r1.passing[0].sources.length === 3);

// 2. Two different passing ids: the more frequent wins, the other is a conflict.
const twoIds = [
  { nationalId: '38303218800511', source: 'Database' },
  { nationalId: '28303218800511', source: 'بيان المرتبات' },
  { nationalId: '28303218800511', source: 'تحويل المرتب' },
  { nationalId: '29003012701835', source: 'New' },
];
const r2 = resolveNationalIdForRow('38303218800511', twoIds);
check('the most repeated passing id wins', r2.chosen === '28303218800511');
check('the other passing id is kept as a conflict with its source',
  r2.conflicts.length === 1 && r2.conflicts[0].nationalId === '29003012701835' && r2.conflicts[0].source === 'New');

// 3. Nothing passes anywhere: keep the value as read, mark it, never blank it.
const r3 = resolveNationalIdForRow('38303218800511', [{ nationalId: '38303218800511', source: 'Database' }]);
check('with no passing id the value is kept as read', r3.chosen === '38303218800511' && r3.basis === 'none');

// 4. A row whose own id is sound keeps it, whatever the code carries elsewhere.
const r4 = resolveNationalIdForRow('28908201401353', reference);
check('a sound row id is never replaced', r4.chosen === '28908201401353' && r4.basis === 'row');

// 5. Tally ignores failing ids and empty cells.
const tally = tallyPassingNationalIds([...reference, { nationalId: '', source: 'x' }]);
check('the tally counts only ids that pass', tally.length === 1 && tally[0].nationalId === '28303218800511');

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
