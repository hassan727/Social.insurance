import assert from 'node:assert/strict';
import { deriveAccountWorkActivity } from '../lib/rebuild/workActivity.ts';

const activity = deriveAccountWorkActivity(
  ['EG', 'MG', 'DMC'],
  [
    { accountCode: 'EG', payrollMonth: '2026-10-01' },
    { accountCode: 'MG', payrollMonth: '2026-09-01' },
    { accountCode: 'DMC', payrollMonth: '2026-08-01' },
  ],
  { EG: '2026-10-01', MG: '2026-10-01', DMC: '2026-10-01' },
);

assert.equal(activity[0].status, 'active');
assert.equal(activity[0].reason, 'payroll_in_latest_month');
assert.equal(activity[1].status, 'active');
assert.equal(activity[1].reason, 'payroll_in_previous_month');
assert.equal(activity[2].status, 'inactive');
assert.equal(activity[2].reason, 'no_recent_payroll');

const unknown = deriveAccountWorkActivity(['EG'], [], { EG: null });
assert.equal(unknown[0].status, 'unknown');

const noPayroll = deriveAccountWorkActivity(['EG'], [], { EG: '2026-10-01' });
assert.equal(noPayroll[0].status, 'inactive');
assert.equal(noPayroll[0].reason, 'no_recent_payroll');

console.log('PASS rebuild payroll-based work activity');
