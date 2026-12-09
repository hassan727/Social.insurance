// Plain node check for the س1 / س6 rules in lib/subscriptionDates.ts.
//   node --experimental-strip-types tests/subscriptionDates.check.mjs
//
// The module under test imports its sibling without a file extension (that is
// what Next needs), so it is compiled to plain JavaScript first and then loaded.
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const out = mkdtempSync(join(tmpdir(), 's1-build-'));
execFileSync(join(process.cwd(), 'node_modules/.bin/tsc'), [
  '--target', 'es2022', '--module', 'commonjs', '--outDir', out,
  'lib/subscriptionDates.ts',
], { stdio: 'inherit' });
const require = createRequire(import.meta.url);
const { computeS1Date, computeS6Date, resolveS1 } = require(join(out, 'subscriptionDates.js'));

let pass = 0;
let fail = 0;
const failures = [];
const check = (ok, label, detail) => {
  if (ok) pass++;
  else {
    fail++;
    failures.push(`${label}: ${detail}`);
  }
};

// ---- the supplied date wins, and says it is supplied ----
const supplied = computeS1Date(2026, 5, 20, '12/05/2026');
check(supplied.basis === 'supplied', 'supplied basis', supplied.basis);
check(supplied.calculatedDate === '2026-05-12', 'supplied date', String(supplied.calculatedDate));
check(supplied.status === 'recorded', 'supplied status', supplied.status);
check(supplied.recordedDate === '2026-05-12', 'supplied recordedDate', String(supplied.recordedDate));

// ---- no س1 row: days − attendance + 1, with the real month length ----
const computedMay = computeS1Date(2026, 5, 20, null);
check(computedMay.basis === 'computed', 'computed basis', computedMay.basis);
check(computedMay.calculatedDate === '2026-05-12', 'May 31-20+1 = 12', String(computedMay.calculatedDate));
check(computedMay.formula === '31 − 20 + 1 = 12', 'formula text', computedMay.formula);
check(computedMay.status === 'calculated', 'computed status', computedMay.status);
check(computedMay.recordedDate === null, 'computed has no recordedDate', String(computedMay.recordedDate));
check(/محسوب/.test(computedMay.message) && !/متورد في أرقام/.test(computedMay.message), 'computed message says computed', computedMay.message);

// February is 28 days in 2026, 29 in 2028: the month length is read, never assumed.
check(computeS1Date(2026, 2, 20, null).calculatedDate === '2026-02-09', 'Feb 2026 = 28-20+1 = 9', String(computeS1Date(2026, 2, 20, null).calculatedDate));
check(computeS1Date(2028, 2, 20, null).calculatedDate === '2028-02-10', 'Feb 2028 = 29-20+1 = 10', String(computeS1Date(2028, 2, 20, null).calculatedDate));
check(computeS1Date(2026, 4, 20, null).calculatedDate === '2026-04-11', 'April 30-20+1 = 11', String(computeS1Date(2026, 4, 20, null).calculatedDate));

// ---- no attendance: no date, and never day 1 ----
for (const [label, att] of [['null', null], ['zero', 0], ['empty', ''], ['dash', '—']]) {
  const r = computeS1Date(2026, 5, att, null);
  check(r.calculatedDate === null, `no attendance (${label}) gives no date`, String(r.calculatedDate));
  check(r.basis === 'none', `no attendance (${label}) basis none`, r.basis);
  check(r.blocked === 'no_attendance', `no attendance (${label}) blocked`, String(r.blocked));
  check(r.status === 'insufficient_data', `no attendance (${label}) status`, r.status);
  check(/حضور/.test(r.message), `no attendance (${label}) message names attendance`, r.message);
}

// ---- attendance larger than the month is a data error, not a date ----
const over = computeS1Date(2026, 4, 31, null);
check(over.calculatedDate === null, 'attendance over month length gives no date', String(over.calculatedDate));
check(over.blocked === 'attendance_out_of_range', 'over-range blocked', String(over.blocked));

// ---- no shared month at all ----
const none = computeS1Date(null, null, null, null);
check(none.calculatedDate === null && none.blocked === 'no_shared_month', 'no month blocked', `${none.calculatedDate}/${none.blocked}`);

// ---- resolveS1: one answer, and the ✓/✗ side reads the same fact ----
const withSupplied = resolveS1(computedMay, '12/05/2026');
check(withSupplied.basis === 'supplied' && withSupplied.date === '2026-05-12', 'resolve: supplied wins', `${withSupplied.basis}/${withSupplied.date}`);
check(withSupplied.source.includes('وارد التأمين'), 'resolve: supplied source', withSupplied.source);

const withComputed = resolveS1(computedMay, null);
check(withComputed.basis === 'computed' && withComputed.date === '2026-05-12', 'resolve: computed stands', `${withComputed.basis}/${withComputed.date}`);
check(withComputed.source.includes('محسوب'), 'resolve: computed source says computed', withComputed.source);

const withNothing = resolveS1(computeS1Date(2026, 5, null, null), null);
check(withNothing.date === null, 'resolve: no attendance means no date', String(withNothing.date));
check(withNothing.basis === 'none', 'resolve: no attendance basis none', withNothing.basis);

// A resolver that never ran is not a date either.
const noInfo = resolveS1(null, null);
check(noInfo.date === null && noInfo.basis === 'none', 'resolve: no computed input gives no date', `${noInfo.date}/${noInfo.basis}`);

// ---- س6: only with a resignation, and the day after the last attended day ----
const s6NoResignation = computeS6Date({ year: 2026, month: 6, attendance_days: 20 }, false, false);
check(s6NoResignation.calculatedDate === null, 'س6 without resignation: no date', String(s6NoResignation.calculatedDate));
check(s6NoResignation.status === 'no_resignation', 'س6 without resignation: status', s6NoResignation.status);

const s6Active = computeS6Date({ year: 2026, month: 6, attendance_days: 20 }, true, false);
check(s6Active.calculatedDate === null && s6Active.status === 'active', 'س6 active: no date', `${s6Active.calculatedDate}/${s6Active.status}`);

const s6Resigned = computeS6Date({ year: 2026, month: 6, attendance_days: 20 }, false, true);
check(s6Resigned.calculatedDate === '2026-06-21', 'س6 resigned June 20 attended = 21', String(s6Resigned.calculatedDate));

const s6FullMonth = computeS6Date({ year: 2026, month: 6, attendance_days: 30 }, false, true);
check(s6FullMonth.calculatedDate === '2026-06-30', 'س6 full month never rolls past it', String(s6FullMonth.calculatedDate));

const s6NoAttendance = computeS6Date({ year: 2026, month: 6, attendance_days: 0 }, false, true);
check(s6NoAttendance.calculatedDate === null && s6NoAttendance.status === 'insufficient_data', 'س6 with no attendance: no date', `${s6NoAttendance.calculatedDate}/${s6NoAttendance.status}`);

// ---- the case that exposed this: خليفة رجب خليفة حسن (51556) ----
// His أول ظهور مشترك is 5/2026 with 20 attendance days, and his row in أرقام
// وارد التأمين carries no س1 form and no date. Old behaviour: 01/05/2026 with
// «س1 ✗ مش متورد» beside it. The rule: 31 − 20 + 1 = 12, labelled computed.
const khalifa = resolveS1(computeS1Date(2026, 5, 20, null), null);
check(khalifa.date === '2026-05-12', 'خليفة: computed start is 12/05/2026', String(khalifa.date));
check(khalifa.date !== '2026-05-01', 'خليفة: never the first of the month', String(khalifa.date));
check(khalifa.basis === 'computed', 'خليفة: labelled computed', khalifa.basis);

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) {
  for (const f of failures) console.log(`  FAIL ${f}`);
  process.exit(1);
}
