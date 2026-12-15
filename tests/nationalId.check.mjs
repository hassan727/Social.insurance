// The national id check must reject an id that cannot belong to a working
// person, and say why in Arabic. Hassan, 2026-12-15: «فحص الرقم القومي بيرجّع
// ok=true للرقم 38303218800511، وده سنة ميلاد 2083 — مستحيل».
//
//   node --experimental-strip-types tests/nationalId.check.mjs
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const out = mkdtempSync(join(tmpdir(), 'national-id-'));
execFileSync(join(process.cwd(), 'node_modules/.bin/tsc'), [
  '--target', 'es2022', '--module', 'commonjs', '--outDir', out, 'lib/nationalId.ts',
], { stdio: 'inherit' });
const require = createRequire(import.meta.url);
const { checkNationalId } = require(join(out, 'nationalId.js'));

let failures = 0;
const check = (name, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  (' + extra + ')' : ''}`);
  if (!cond) failures++;
};

// 1. A birth year in the future is refused, with the year named.
const future = checkNationalId('38303218800511');
check('2083 birth year is refused', future.ok === false && future.issue === 'birth_year', `${future.issue} / ${future.reason}`);
check('the reason names the year in Arabic', /2083/.test(String(future.reason)) && /سنة الميلاد/.test(String(future.reason)), String(future.reason));
check('the digits are reported unchanged', future.digits === '38303218800511');

// 2. A date that is not on the calendar is refused (31 April).
const badDate = checkNationalId('29004310112345');
check('31/4 is refused as a calendar date', badDate.ok === false && badDate.issue === 'birth_date', `${badDate.issue} / ${badDate.reason}`);

// 3. A governorate code outside the registry list is refused (86).
const badGov = checkNationalId('29001018601234');
check('governorate code 86 is refused', badGov.ok === false && badGov.issue === 'governorate_code', `${badGov.issue} / ${badGov.reason}`);
check('the reason names the code', /86/.test(String(badGov.reason)), String(badGov.reason));

// 4. Real ids still pass, unchanged.
for (const nid of ['28908201401353', '29003012701835']) {
  const r = checkNationalId(nid);
  check(`a sound id passes: ${nid}`, r.ok === true && r.issue === null && r.digits === nid, `${r.issue ?? ''} ${r.reason ?? ''}`);
}

// 5. The older rules still hold: length and century digit.
check('13 digits is refused', checkNationalId('2900101120123').issue === 'not_14_digits');
check('century digit 4 is refused', checkNationalId('49001011201234').issue === 'century_digit');

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
