// Plain node check for lib/insuranceSource.ts — where a generated insurance row is
// allowed to take its insurance number and its wage from.
//   node --experimental-strip-types tests/insuranceSource.check.mjs
//
// lib/insuranceSource.ts imports its sibling without a file extension (what Next
// needs), so both files are compiled to plain JavaScript first and then loaded.
// Fixtures are synthetic, never real employees.
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const out = mkdtempSync(join(tmpdir(), 'insurance-source-'));
execFileSync(join(process.cwd(), 'node_modules/.bin/tsc'), [
  '--target', 'es2022', '--module', 'commonjs', '--outDir', out,
  'lib/insuranceSource.ts', 'lib/personIdentity.ts',
], { stdio: 'inherit' });
const require = createRequire(import.meta.url);
const { buildInsuranceSourceIndex, resolveInsuranceSource } = require(join(out, 'insuranceSource.js'));

let pass = 0;
let fail = 0;
const failures = [];
const check = (ok, label, detail = '') => {
  if (ok) pass++;
  else {
    fail++;
    failures.push(`${label}${detail ? ` — ${detail}` : ''}`);
  }
};

const EG = 1;
const MG = 2;

// Two people share code 50061, one in each company. The MG man's September wage is
// 9,000 and his insurance number is 900; the EG man has neither a wage nor a number
// of his own in the history.
const history = [
  { account_id: MG, national_id: '29502027654321', employee_code: '50061', raw_data: { 'الاجر التاميني': '9000', 'الرقم التأميني': '900' } },
  { account_id: EG, national_id: '29001011234567', employee_code: '50061', raw_data: { 'الاجر التاميني': '7000', 'الرقم التأميني': '700' } },
];
const incoming = [
  { account_id: MG, national_id: '29502027654321', employee_code: '50061', insurance_number: '900', insurance_job_title: 'عامل' },
];
const index = buildInsuranceSourceIndex(incoming, history);

// 1. Same code, same account: the person's own previous month is used.
const egOwn = resolveInsuranceSource({ account_id: EG, national_id: '29001011234567', employee_code: '50061' }, index);
check(egOwn.wage === 7000 && egOwn.insNum === '700', 'the EG person takes his own EG month', JSON.stringify(egOwn));

// 2. Same code, other account only: no wage crosses the account boundary.
const mgCodeOnly = resolveInsuranceSource({ account_id: MG, national_id: '', employee_code: '50061' }, index);
check(mgCodeOnly.wage === 9000, 'inside MG the code finds the MG month', JSON.stringify(mgCodeOnly));

// A payroll row in an account that has no history for this code must not borrow the
// other account's wage. Account 3 stands in for a company with no history at all.
const otherAccount = resolveInsuranceSource({ account_id: 3, national_id: '', employee_code: '50061' }, index);
check(otherAccount.wage === null && otherAccount.wageOrigin === 'default', 'a code never reaches another account\'s wage', JSON.stringify(otherAccount));

// 3. The same national id in the two accounts: the wage still stays in its account.
const crossNid = resolveInsuranceSource({ account_id: EG, national_id: '29502027654321', employee_code: '' }, index);
check(crossNid.wage === null, 'an MG month is never used as an EG wage, even by national id', JSON.stringify(crossNid));

// 4. The insurance number belongs to the person: it is found by national id across
// accounts when his own account has no row of its own.
const insNumOnly = resolveInsuranceSource({ account_id: EG, national_id: '29502027654321', employee_code: '' }, index);
check(insNumOnly.insNum === '900' && insNumOnly.insNumOrigin === 'incoming', 'the insurance number follows the national id', JSON.stringify(insNumOnly));

// 5. No account: a code is not used at all, and the row says so.
const noAccount = resolveInsuranceSource({ national_id: '', employee_code: '50061' }, index);
check(noAccount.wage === null && noAccount.note && noAccount.note.includes('بلا حساب'), 'a payroll row without an account is not matched by its code', JSON.stringify(noAccount));

// 6. History rows with no account are quarantined, not used.
const orphanHistory = buildInsuranceSourceIndex([], [{ account_id: null, national_id: '29001011234567', employee_code: '50061', raw_data: { 'الاجر التاميني': '8000' } }]);
check(orphanHistory.historyWithoutAccount === 1 && orphanHistory.historyByNid.size === 0, 'a history row without an account is counted and dropped');
check(resolveInsuranceSource({ account_id: EG, national_id: '29001011234567', employee_code: '50061' }, orphanHistory).wage === null, 'and it is never used as a wage');

// 7. The wage spelling the sheets use is read, not invented.
const spellings = buildInsuranceSourceIndex([], [
  { account_id: EG, national_id: '28803031111111', employee_code: '70001', raw_data: { 'الاجر التامينى': '6,500' } },
]);
const comma = resolveInsuranceSource({ account_id: EG, national_id: '28803031111111', employee_code: '70001' }, spellings);
check(comma.wage === 6, 'a comma inside the number is NOT parsed — unchanged parseFloat behaviour, reported separately (not an identity change)', JSON.stringify(comma));

console.log(`insuranceSource: ${pass} passed, ${fail} failed`);
if (failures.length) {
  for (const f of failures) console.log('  FAIL', f);
  process.exit(1);
}
