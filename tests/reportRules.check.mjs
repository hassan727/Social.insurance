// Plain node check for lib/reportRules.ts and for the report engine's use of it.
//   node --experimental-strip-types tests/reportRules.check.mjs
import { readFileSync } from 'node:fs';
import {
  DEFAULT_RULES,
  RULE_KEYS,
  parseRules,
  describeRules,
  quarterOfMonth,
  monthsOfQuarter,
  resolvePeriod,
} from '../lib/reportRules.ts';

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

// ---- the starting values are the ones the reports used to hard-code ----
check(DEFAULT_RULES.minWage === 7000, 'default min wage', String(DEFAULT_RULES.minWage));
check(DEFAULT_RULES.insuranceWageMin === 2700 && DEFAULT_RULES.insuranceWageMax === 16700, 'default wage range', JSON.stringify(DEFAULT_RULES));
check(DEFAULT_RULES.employeeShare === 0.11 && DEFAULT_RULES.employerShare === 0.1875, 'default shares', JSON.stringify(DEFAULT_RULES));
check(DEFAULT_RULES.printReferenceDate === '2026-09-22', 'default print date', DEFAULT_RULES.printReferenceDate);
check(DEFAULT_RULES.defaultInsuranceWage === 5385, 'default fallback wage', String(DEFAULT_RULES.defaultInsuranceWage));
check(Object.keys(RULE_KEYS).length === Object.keys(DEFAULT_RULES).length, 'every rule has a settings key', `${Object.keys(RULE_KEYS).length} keys`);

// ---- stored settings win ----
const parsed = parseRules([
  { key: 'min_wage', value: 8500 },
  { key: 'employee_share', value: '0.12' },
  { key: 'print_reference_date', value: '2027-01-01' },
]);
check(parsed.rules.minWage === 8500, 'override min wage', String(parsed.rules.minWage));
check(parsed.rules.employeeShare === 0.12, 'override share from text', String(parsed.rules.employeeShare));
check(parsed.rules.printReferenceDate === '2027-01-01', 'override date', parsed.rules.printReferenceDate);
check(parsed.rules.employerShare === DEFAULT_RULES.employerShare, 'untouched rule keeps default', String(parsed.rules.employerShare));
check(parsed.ignored.length === 0, 'no ignored rows', JSON.stringify(parsed.ignored));

// ---- a bad value never replaces a good one ----
const bad = parseRules([
  { key: 'min_wage', value: 'abc' },
  { key: 'insurance_wage_min', value: -5 },
  { key: 'insurance_wage_max', value: 0 },
  { key: 'print_reference_date', value: '22/09/2026' },
  { key: 'unknown_key', value: 1 },
]);
check(bad.rules.minWage === DEFAULT_RULES.minWage, 'bad number ignored', String(bad.rules.minWage));
check(bad.rules.insuranceWageMin === DEFAULT_RULES.insuranceWageMin, 'negative ignored', String(bad.rules.insuranceWageMin));
check(bad.rules.printReferenceDate === DEFAULT_RULES.printReferenceDate, 'bad date ignored', bad.rules.printReferenceDate);
check(bad.ignored.length === 5, 'all five reported as ignored', String(bad.ignored.length));

// ---- an impossible range falls back, it is not silently used ----
const inverted = parseRules([
  { key: 'insurance_wage_min', value: 20000 },
  { key: 'insurance_wage_max', value: 1000 },
]);
check(inverted.rules.insuranceWageMin === 2700 && inverted.rules.insuranceWageMax === 16700, 'inverted range rejected', JSON.stringify(inverted.rules));
check(inverted.ignored.some((i) => i.why.includes('الأقصى')), 'inverted range reported', JSON.stringify(inverted.ignored));

// ---- the period comes from the pick or from today ----
const today = new Date('2026-12-05T10:00:00');
const fromToday = resolvePeriod({}, today);
check(fromToday.year === 2026 && fromToday.month === 12 && fromToday.quarter === 'Q4', 'today period', JSON.stringify(fromToday));
check(fromToday.source === 'today', 'today source', fromToday.source);

const monthGiven = resolvePeriod({ year: 2025, month: 3 }, today);
check(monthGiven.year === 2025 && monthGiven.month === 3 && monthGiven.quarter === 'Q1', 'given month', JSON.stringify(monthGiven));

const quarterOnly = resolvePeriod({ quarter: 'Q3' }, today);
check(quarterOnly.month === 9 && quarterOnly.year === 2026 && quarterOnly.source === 'quarter', 'quarter resolves to its last month', JSON.stringify(quarterOnly));

const annual = resolvePeriod({ quarter: 'ANNUAL', year: 2024 }, today);
check(annual.month === 12 && annual.year === 2024 && annual.quarter === 'ANNUAL', 'annual period', JSON.stringify(annual));

check(quarterOfMonth(1) === 'Q1' && quarterOfMonth(6) === 'Q2' && quarterOfMonth(9) === 'Q3' && quarterOfMonth(12) === 'Q4', 'quarter of month', 'boundary');
check(monthsOfQuarter('Q4').join(',') === '10,11,12', 'months of quarter', monthsOfQuarter('Q4').join(','));

// ---- the settings screen text carries the real numbers ----
const text = describeRules(DEFAULT_RULES).join(' | ');
check(text.includes('7000') && text.includes('2700') && text.includes('16700'), 'describe rules numbers', text);
check(text.includes('11%') && text.includes('18.75%'), 'describe rules shares', text);

// ---- no rule literal is left in the report engine ----
const engine = readFileSync(new URL('../lib/reportsEngine.ts', import.meta.url), 'utf8');
for (const literal of ['0.1875', '0.11 ', '* 0.11', '>= 7000', '2700', '16700', '5385']) {
  check(!engine.includes(literal), `engine free of ${literal}`, 'still present in lib/reportsEngine.ts');
}
check(!/quarter:\s*QuarterSelection\s*=\s*'Q3'/.test(engine), 'engine has no default quarter', "found quarter = 'Q3'");
check(!/targetMonth:\s*number\s*=\s*9/.test(engine), 'engine has no default month', 'found targetMonth = 9');

const insuranceRoute = readFileSync(new URL('../app/api/insurance/generate/route.ts', import.meta.url), 'utf8');
check(!insuranceRoute.includes('0.11') && !insuranceRoute.includes('0.1875'), 'insurance route uses the rules', 'literal rate left');
check(!insuranceRoute.includes('|| 5385'), 'insurance route fallback from settings', 'literal 5385 left');

// ---- the reports screen has no fixed period and no rule numbers in its text ----
const reportsPage = readFileSync(new URL('../app/reports/page.tsx', import.meta.url), 'utf8');
check(!reportsPage.includes('recommendedPeriod'), 'reports screen: no fixed recommended period', 'recommendedPeriod still there');
check(!/useState<string>\('Q3'\)/.test(reportsPage), 'reports screen: no fixed quarter state', "useState('Q3') still there");
check(!/useState<number>\(9\)/.test(reportsPage), 'reports screen: no fixed month state', 'useState(9) still there');
check(!reportsPage.includes('7,000') && !reportsPage.includes('18.75') && !reportsPage.includes('16,700'), 'reports screen: rule numbers gone from labels', 'a rule number is still printed in the screen text');

console.log(`RESULT pass=${pass} fail=${fail}`);
if (fail) {
  console.log('\nFAILURES:');
  failures.forEach((f) => console.log(' - ' + f));
  process.exitCode = 1;
}
