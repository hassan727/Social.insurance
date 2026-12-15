// Two axes, never one field (Hassan, 2026-12-15; memory: employee-activity-status).
// The activity rule itself lives in lib/activityStatus.ts, so these checks drive the
// real rule through a hand-built context instead of a copy of it.
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const out = mkdtempSync(join(tmpdir(), 'status-axes-'));
execFileSync(join(process.cwd(), 'node_modules/.bin/tsc'), [
  '--target', 'es2022', '--module', 'commonjs', '--outDir', out,
  'lib/statusAxes.ts',
], { stdio: 'inherit' });
const require = createRequire(import.meta.url);
const { activityAxis, insuranceAxis, employeeStatus } = require(join(out, 'statusAxes.js'));

let failures = 0;
const check = (name, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  (' + extra + ')' : ''}`);
  if (!cond) failures++;
};

// The activity rule lives in lib/activityStatus.ts (computeActivity) and is tested
// there through the real database path; here we drive its four outcomes through the
// axis, to prove the labelling and the separation from the insurance axis.
const active = { state: 'active', reason: 'ظاهر في ورقة المرتبات في شهر 10/2026', months: ['10/2026'] };
const notActive = { state: 'not_active', reason: 'لا يوجد مرتب في شهر 11/2026 ولا 10/2026، وغير مسجل في ورقة الرزاين', months: ['11/2026', '10/2026'] };
const resigned = { state: 'resigned', reason: 'مسجل باستقالة في ورقة الاستقالات (RES)', months: [] };
const noData = { state: 'no_data', reason: 'لا توجد بيانات مرتبات لهذا الـ Account في البرنامج', months: [] };

check('Active is labelled in English', activityAxis(active).label === 'Active');
check('Not active is labelled in English', activityAxis(notActive).label === 'Not active');
check('resignation has its own label', activityAxis(resigned).label === 'Resigned');
check('an account with no payroll is not judged', activityAxis(noData).label === 'No data');
check('the rule\'s own sentence is carried through', activityAxis(notActive).reason === notActive.reason);
check('the months the rule looked at are carried through', JSON.stringify(activityAxis(notActive).months) === JSON.stringify(['11/2026','10/2026']));

// Insurance: as written, no synonym map, S1/S6 only as a fallback.
const i1 = insuranceAxis({ officialStatus: 'مؤمن عليه' });
check('the official value is copied as written', i1.status === 'مؤمن عليه' && i1.basis === 'official');
check('no unification: ACTIVE stays ACTIVE', insuranceAxis({ officialStatus: 'ACTIVE' }).status === 'ACTIVE');
check('تم التامين stays تم التامين', insuranceAxis({ officialStatus: 'تم التامين' }).status === 'تم التامين');
check('S1 means registered when nothing is written', insuranceAxis({ officialStatus: '', s1Date: '2026-03-01' }).basis === 's1');
check('S6 wins over S1 as an exit', insuranceAxis({ officialStatus: '', s1Date: '2026-03-01', s6Date: '2026-07-01' }).basis === 's6');
const i5 = insuranceAxis({ officialStatus: null });
check('nothing official is said plainly', i5.status === null && i5.basis === 'none', i5.reason);
check('whitespace is not a value', insuranceAxis({ officialStatus: '   ' }).basis === 'none');

// The axes never mix: Not active and insured in the same person.
const both = employeeStatus(notActive, { officialStatus: 'مؤمن عليه' });
check('Not active + insured at the same time', both.activity.label === 'Not active' && both.insurance.status === 'مؤمن عليه', `${both.activity.label} / ${both.insurance.status}`);

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
