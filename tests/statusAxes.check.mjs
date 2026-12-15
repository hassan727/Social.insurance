// Two axes, never one (Hassan, Dec 4–12; memory: employee-activity-status):
// activity from payroll, insurance from the official source, resignation over both.
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const out = mkdtempSync(join(tmpdir(), 'status-axes-'));
execFileSync(join(process.cwd(), 'node_modules/.bin/tsc'), [
  '--target', 'es2022', '--module', 'commonjs', '--outDir', out, 'lib/statusAxes.ts',
], { stdio: 'inherit' });
const require = createRequire(import.meta.url);
const { activityAxis, insuranceAxis, employeeStatus, lastAvailableMonths } = require(join(out, 'statusAxes.js'));

let failures = 0;
const check = (name, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  (' + extra + ')' : ''}`);
  if (!cond) failures++;
};

const months = [{ year: 2026, month: 9 }, { year: 2026, month: 10 }, { year: 2026, month: 8 }];
check('the last two available months are the newest', JSON.stringify(lastAvailableMonths(months)) === JSON.stringify([{ year: 2026, month: 10 }, { year: 2026, month: 9 }]));

// Activity: present in one of the last two is Active, even with a gap in the middle.
const a1 = activityAxis({ resigned: false, availableMonths: months, presentMonths: [{ year: 2026, month: 8 }, { year: 2026, month: 10 }] });
check('a gap in the middle does not matter', a1.status === 'Active', a1.reason);
check('the reason names the months', a1.reason.includes('10/2026'), a1.reason);

// Absent from both of the last two and not resigned is Not active.
const a2 = activityAxis({ resigned: false, availableMonths: months, presentMonths: [{ year: 2026, month: 8 }] });
check('absent from the last two → Not active', a2.status === 'Not active', a2.reason);

// Only one month available: that month decides, no invented second month.
const a3 = activityAxis({ resigned: false, availableMonths: [{ year: 2026, month: 10 }], presentMonths: [{ year: 2026, month: 10 }] });
check('one available month decides on its own', a3.status === 'Active' && a3.monthsChecked.length === 1, a3.reason);

// No payroll at all is said plainly.
const a4 = activityAxis({ resigned: false, availableMonths: [], presentMonths: [] });
check('no payroll says so', a4.status === 'Not active' && a4.reason === 'لا توجد بيانات مرتبات لهذا الحساب', a4.reason);

// Resignation wins over both axes.
const s1 = employeeStatus({ resigned: true, availableMonths: months, presentMonths: [{ year: 2026, month: 10 }] }, { officialStatus: 'مؤمن عليه' });
check('resignation wins', s1.activity.status === 'استقالة' && s1.resigned === true, s1.activity.status);
check('the insurance axis is untouched by resignation', s1.insurance.status === 'مؤمن عليه');

// Insurance: the written value is copied as it is, never unified with another sheet's word.
const i1 = insuranceAxis({ officialStatus: 'غير مؤمن' });
check('the official value is copied as written', i1.status === 'غير مؤمن' && i1.basis === 'official');
const i2 = insuranceAxis({ officialStatus: 'ACTIVE' });
check('no synonym unification: ACTIVE stays ACTIVE', i2.status === 'ACTIVE');
const i3 = insuranceAxis({ officialStatus: '', s1Date: '2026-03-01' });
check('S1 means insured when nothing is written', i3.status === 'س١' && i3.basis === 's1', i3.reason);
const i4 = insuranceAxis({ officialStatus: '', s6Date: '2026-07-01' });
check('S6 wins over S1 as an exit', i4.status === 'س٦' && i4.basis === 's6', i4.reason);
const i5 = insuranceAxis({ officialStatus: null });
check('nothing official is said plainly', i5.status === null && i5.basis === 'none', i5.reason);

// The axes are never mixed: Not active can still be insured.
const both = employeeStatus(
  { resigned: false, availableMonths: months, presentMonths: [{ year: 2026, month: 8 }] },
  { officialStatus: 'مؤمن عليه' },
);
check('Not active and insured at the same time', both.activity.status === 'Not active' && both.insurance.status === 'مؤمن عليه', `${both.activity.status} / ${both.insurance.status}`);
check('the labels stay English', ['Active', 'Not active'].includes(both.activity.status));

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
