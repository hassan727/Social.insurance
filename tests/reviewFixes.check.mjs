// The five review findings (ChatGPT/Hassan, 2026-12-15), each with the check that
// proves it stays closed.
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const out = mkdtempSync(join(tmpdir(), 'review-fixes-'));
execFileSync(join(process.cwd(), 'node_modules/.bin/tsc'), [
  '--target', 'es2022', '--module', 'commonjs', '--esModuleInterop', '--outDir', out,
  'lib/nationalId.ts', 'lib/valueDecision.ts', 'lib/employeeState.ts',
], { stdio: 'inherit' });
const require = createRequire(import.meta.url);
const { checkNationalId } = require(join(out, 'nationalId.js'));
const { decideValue } = require(join(out, 'valueDecision.js'));
const { resolveChips } = require(join(out, 'employeeState.js'));

let failures = 0;
const check = (name, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  (' + extra + ')' : ''}`);
  if (!cond) failures++;
};

// ── 2. a letter or a symbol is refused, not stripped ──────────────────────────
const dashed = checkNationalId('2890820-1401353');
check('a dashed id is refused', !dashed.ok && dashed.issue === 'not_digits', dashed.issue);
const lettered = checkNationalId('2890820X1401353');
check('an id with a letter is refused', !lettered.ok && lettered.issue === 'not_digits', lettered.issue);
const spaced = checkNationalId('2900 1011 234567');
check('an id with spaces is refused', !spaced.ok && spaced.issue === 'not_digits', spaced.issue);
check('a clean id passes', checkNationalId('29001011234567').ok);
check('the stored digits of a clean id are digits only', /^[0-9]{14}$/.test(checkNationalId('29001011234567').digits));

// ── 3. Arabic-Indic digits are digits ─────────────────────────────────────────
const arabic = checkNationalId('٢٩٠٠١٠١١٢٣٤٥٦٧');
check('an id written in Arabic-Indic digits passes', arabic.ok, arabic.issue ?? '');
check('and is returned as Latin digits', arabic.digits === '29001011234567', arabic.digits);
const extended = checkNationalId('۲۹۰۰۱۰۱۱۲۳۴۵۶۷');
check('extended Arabic-Indic digits too', extended.ok && extended.digits === '29001011234567', extended.issue ?? '');
check('a short Arabic-Indic id is still counted correctly', checkNationalId('٢٩٠٠١٠١١٢٣٤٥٦').issue === 'not_14_digits');

// ── 5. the whole birth date is compared, not just the year ───────────────────
const now = new Date();
const future = `3${String(now.getFullYear() - 2000).padStart(2, '0')}1231` + '0101123456';
const futureCheck = checkNationalId(future.slice(0, 14));
check('31 December of this year is not a birth date yet', !futureCheck.ok && futureCheck.issue === 'birth_year', futureCheck.issue ?? 'ok');
const past = `3${String(now.getFullYear() - 2000 - 1).padStart(2, '0')}1231` + '0101123456';
check('31 December of last year is a real date', checkNationalId(past.slice(0, 14)).ok, checkNationalId(past.slice(0, 14)).issue ?? '');

// ── 4. a field the program does not know fails loudly ────────────────────────
let threw = false;
try { decideValue('insurace_status', [{ value: 'تم التامين', source: 'Social.insurance' }]); } catch { threw = true; }
check('a misspelt field name throws', threw);
threw = false;
try { decideValue('phone_number', [{ value: '01000000001', source: 'Database' }]); } catch { threw = true; }
check('and a known field does not', !threw);
// insurance_status is deliberately not a compared field any more: the status is two
// axes (lib/statusAxes.ts), so asking for it here must fail rather than silently pass.
threw = false;
try { decideValue('insurance_status', [{ value: 'تم التامين', source: 'Social.insurance' }]); } catch { threw = true; }
check('the insurance status is not a compared field', threw);

// ── 6. two sources at the same priority → review, never the alphabet ─────────
const tied = decideValue(
  'employee_name',
  [{ value: 'سعد محمد شحاتة محمد', source: 'Database' }, { value: 'سعد محمد شحاتة', source: 'Archives' }],
  [['Database', 'Archives']],
);
check('two equal-priority sources with different values go to review', tied.state === 'مراجعة', tied.state);
check('the reason names the tied sources', tied.reason.includes('Database') && tied.reason.includes('Archives'), tied.reason);
const ordered = decideValue(
  'employee_name',
  [{ value: 'سعد محمد شحاتة محمد', source: 'Database' }, { value: 'سعد محمد شحاتة', source: 'Archives' }],
  ['Database', 'Archives'],
);
check('with a real order the higher source wins', ordered.state !== 'مراجعة' && ordered.chosen === 'سعد محمد شحاتة محمد', ordered.state);
threw = false;
try { decideValue('employee_name', [{ value: 'x y z', source: 'Database' }], ['Database', 'Database']); } catch { threw = true; }
check('a source repeated in the priority list throws', threw);

// ── 1. the insurance chip shows the sheet's word, whatever it is ─────────────
for (const word of ['تم التامين', 'تم التوريد', 'غير مؤمن', 'مؤمن عليه']) {
  const chips = resolveChips({ insuranceStatus: word });
  check(`the chip shows «${word}» as written`, chips.insurance?.label === word, String(chips.insurance?.label));
}

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
