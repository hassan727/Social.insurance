import assert from 'node:assert/strict';
import { summarizeSourceBatchHistory } from '../lib/rebuild/sourceBatchHistory.ts';

const batch = (id, created_at, period_start, file_name = id) => ({
  id, source_definition_id: 'eg.monthly-payroll', file_name, file_sha256: null,
  period_start, status: 'preview', total_rows: 10, ready_rows: 9,
  review_rows: 1, rejected_rows: 0, created_at, completed_at: null,
});

const history = summarizeSourceBatchHistory([
  batch('older-other-month', '2026-08-01T10:00:00Z', '2026-07-01'),
  batch('newer-same-period', '2026-09-03T10:00:00Z', '2026-08-01', 'payroll-aug-revised.xlsx'),
  batch('latest-same-period', '2026-09-04T10:00:00Z', '2026-08-01', 'payroll-aug-final.xlsx'),
]);

assert.equal(history.importCount, 3);
assert.equal(history.latest?.id, 'latest-same-period');
assert.equal(history.samePeriodVersionCount, 2);
assert.equal(history.previousSamePeriod?.id, 'newer-same-period');
assert.equal(history.previousSamePeriod?.file_name, 'payroll-aug-revised.xlsx');

const withoutPeriod = summarizeSourceBatchHistory([
  batch('one', '2026-09-04T10:00:00Z', null),
  batch('two', '2026-09-03T10:00:00Z', null),
]);
assert.equal(withoutPeriod.samePeriodVersionCount, 0);
assert.equal(withoutPeriod.previousSamePeriod, null);

const empty = summarizeSourceBatchHistory([]);
assert.equal(empty.importCount, 0);
assert.equal(empty.latest, null);

console.log('Source batch history checks passed.');
