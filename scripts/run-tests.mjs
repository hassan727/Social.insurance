// Every check that runs without a deployed stack, in one command:
//   npm test
//
// What is NOT here: test/e2e-*.mjs, test/ui-*.mjs, test/sim-stack.mjs and
// test/e2e-stack.mjs need a running Next server, PostgREST and a browser. They are listed at
// the end so nobody thinks the suite covers them.
//
// The suites in KNOWN_FAILING were already failing on master (1a00c96) before any of the
// 2026-12-15 work, with the same numbers. They are run and reported, but they do not decide
// this script's exit code — otherwise a pre-existing failure would hide a new one.
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';

// Failures that already existed on master (1a00c96), with the number of failing assertions
// each one has there. The runner compares the live number to it:
//   more failures than recorded -> FAIL (something got worse)
//   fewer                        -> BETTER (reported, not a failure)
// This is a budget, not an exemption: an extra failing assertion turns the run red.
const KNOWN_FAILING = new Map([
  ['test/account-isolation.test.mjs', 9],
  ['tests/exportStatement.check.mjs', 1],
  ['tests/importMapping.check.mjs', 1],
  ['tests/monthlyStatement.check.mjs', 2],
  ['tests/subscriptionDates.check.mjs', 2],
]);

// Reads "RESULT pass=17 fail=1", "50 passed, 2 failed", "9 ASSERTION(S) FAILED", or counts
// PASS/FAIL lines. Returns the number of failures, or null when the output says nothing.
const failingCount = (out) => {
  const patterns = [
    /fail=(\d+)/,
    /(\d+)\s+failed/i,
    /(\d+)\s+ASSERTION\(S\) FAILED/i,
  ];
  for (const re of patterns) {
    const m = out.match(re);
    if (m) return Number(m[1]);
  }
  const fails = (out.match(/^FAIL\b/gm) || []).length;
  const passes = (out.match(/^PASS\b/gm) || []).length;
  return fails + passes > 0 ? fails : null;
};

const checks = readdirSync('tests').filter((f) => f.endsWith('.check.mjs')).sort().map((f) => `tests/${f}`);
const pgTests = [
  'test/account-isolation.test.mjs',
  // The conflict queue's closed type list against the types the import engine
  // actually writes (a static check, no database), and the generalized manual
  // override layer on real PostgreSQL.
  'test/conflict-types-declared.test.mjs',
  'test/field-sources-override.test.mjs',
  'test/generalized-overrides.test.mjs',
  'test/identity-code-not-identifier.test.mjs',
  'test/identity-matching.test.mjs',
  'test/identity-trigger-code-fallback.test.mjs',
  'test/identity-trigger-protocol.test.mjs',
  'test/incoming-row-key-rollback.test.mjs',
  'test/migration-rollback.test.mjs',
  'test/real-pg-isolation.test.mjs',
  'test/transfer-effective-date.test.mjs',
  'test/upgrade-path.test.mjs',
];
const scripts = ['scripts/verify-migrations.mjs', 'scripts/verify-rollback.mjs'];

const run = (file) => {
  const args = ['--experimental-strip-types'];
  if (file.startsWith('tests/route-behavior')) args.push('--import', './tests/_route-register.mjs');
  args.push(file);
  const r = spawnSync(process.execPath, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const out = (r.stdout || '') + (r.stderr || '');
  const summary = out.split('\n').reverse().find((l) => /passed|PASSED|failed|FAILURE|applied|ROUND TRIP/i.test(l)) || '';
  return { ok: r.status === 0, out, summary: summary.trim() };
};

let failed = 0;
let known = 0;
for (const file of [...checks, ...pgTests, ...scripts]) {
  const { ok, out, summary } = run(file);
  const budget = KNOWN_FAILING.get(file);
  if (ok) {
    if (budget !== undefined) console.log(`BETTER ${file}  (was ${budget} failing on master, now 0)`);
    else console.log(`PASS  ${file}`);
    continue;
  }
  const actual = failingCount(out);
  if (budget !== undefined && actual !== null && actual <= budget) {
    known++;
    if (actual < budget) console.log(`BETTER ${file}  (was ${budget} failing on master, now ${actual})`);
    else console.log(`KNOWN ${file}  (${actual} failing, same as master)  ${summary}`);
    continue;
  }
  failed++;
  const detail = budget !== undefined ? `expected at most ${budget} failing, got ${actual ?? 'unknown'}` : summary;
  console.log(`FAIL  ${file}  ${detail}`);
}

console.log(`\n${failed} failing, ${known} known-failing (pre-existing), ${checks.length + pgTests.length + scripts.length} suites run`);
console.log('not run here (need a stack/browser): test/e2e-*.mjs, test/ui-*.mjs, test/sim-stack.mjs, test/e2e-stack.mjs');
process.exit(failed === 0 ? 0 : 1);
