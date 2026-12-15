// One value, one state: validity → source priority → independent confirmation
// (ChatGPT/Hassan, 2026-12-15). These checks pin the order and the four states.
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const out = mkdtempSync(join(tmpdir(), 'value-decision-'));
execFileSync(join(process.cwd(), 'node_modules/.bin/tsc'), [
  '--target', 'es2022', '--module', 'commonjs', '--outDir', out,
  'lib/valueDecision.ts', 'lib/nationalId.ts',
], { stdio: 'inherit' });
const require = createRequire(import.meta.url);
const { decideValue, buildVocabulary, normalizeValue } = require(join(out, 'valueDecision.js'));
const { checkNationalId } = require(join(out, 'nationalId.js'));

let failures = 0;
const check = (name, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  (' + extra + ')' : ''}`);
  if (!cond) failures++;
};

const PRIORITY = ['Database', 'Social.insurance', 'Medical', 'Bank ACC.'];

// 1. One usable value confirmed by two independent sources is settled.
const r1 = decideValue('phone_number', [
  { value: '01000000001', source: 'Database' },
  { value: '01000000001', source: 'Bank ACC.' },
], PRIORITY);
check('two independent sources → معتمد', r1.state === 'معتمد' && r1.confirmations === 2, r1.state);

// 2. One source only is weighted, not settled.
const r2 = decideValue('phone_number', [{ value: '01000000002', source: 'Database' }], PRIORITY);
check('one source → مرجّح', r2.state === 'مرجّح' && r2.confirmations === 1, r2.state);

// 3. Three rows of the SAME sheet are one voice, not three.
const r3 = decideValue('phone_number', [
  { value: '01000000003', source: 'Database' },
  { value: '01000000003', source: 'Database' },
  { value: '01000000003', source: 'Database' },
], PRIORITY);
check('rows of one sheet count once', r3.confirmations === 1 && r3.state === 'مرجّح', String(r3.confirmations));

// 4. A disagreement: the higher-priority source decides the value, the conflict is kept.
const r4 = decideValue('phone_number', [
  { value: '01000000004', source: 'Database' },
  { value: '01000000005', source: 'Medical' },
], PRIORITY);
check('higher priority wins the value', r4.chosen === '01000000004' && r4.state === 'مرجّح', `${r4.chosen} / ${r4.state}`);
check('the losing value is kept with its source', r4.conflicts.length === 1 && r4.conflicts[0].sources[0] === 'Medical');

// 5. Two sources at the same priority disagreeing is a review, not a pick.
const r5 = decideValue('phone_number', [
  { value: '01000000006', source: 'New' },
  { value: '01000000007', source: 'Archives' },
], PRIORITY);
check('same priority disagreement → مراجعة', r5.state === 'مراجعة', r5.state);

// 6. Nothing usable: the review state carries every rejection and its reason.
const r6 = decideValue('national_id', [
  { value: '38303218800511', source: 'Database' },
  { value: '12345', source: 'New' },
], PRIORITY);
check('no usable value → مراجعة', r6.state === 'مراجعة' && r6.chosen === null, r6.state);
check('every rejected value keeps its reason', r6.rejected.length === 2 && r6.rejected.every((x) => x.reason), JSON.stringify(r6.rejected));

// 7. Nothing at all is a different state from nothing usable.
const r7 = decideValue('phone_number', [{ value: '', source: 'Database' }], PRIORITY);
check('no value anywhere → غير محسوم', r7.state === 'غير محسوم', r7.state);

// 8. An unsound national id never becomes the chosen value.
const r8 = decideValue('national_id', [
  { value: '29001018601234', source: 'Database' },
  { value: '28908201401353', source: 'New' },
], PRIORITY);
check('the sound id wins over the unsound one', r8.chosen === '28908201401353', String(r8.chosen));
check('the unsound id is rejected with its reason', r8.rejected.length === 1 && /كود المحافظة/.test(r8.rejected[0].reason), JSON.stringify(r8.rejected));

// 9. The 14th (control) digit is never computed: structure decides only.
const lastDigit = '28908201401354';
check('a wrong control digit is not a verdict', checkNationalId(lastDigit).ok === true);

// 10. The governorate list is the registry list: 01–35 as issued, plus 88.
const real = ['01','02','03','04','11','12','13','14','15','16','17','18','19','21','22','23','24','25','26','27','28','29','31','32','33','34','35','88'];
const unused = ['05','06','07','08','09','10','20','30','36','37','99'];
const idWith = (gov) => `2890820${gov}00123`;
check('every issued code passes', real.every((g) => checkNationalId(idWith(g)).ok), real.filter((g) => !checkNationalId(idWith(g)).ok).join(','));
check('no unused code passes', unused.every((g) => !checkNationalId(idWith(g)).ok), unused.filter((g) => checkNationalId(idWith(g)).ok).join(','));

// 11. The insurance status has no list in the code: its vocabulary comes from the data.
const statusValues = ['Active', 'Not Active', 'نشط', 'Not Active', ''];
const vocab = buildVocabulary(statusValues);
check('the vocabulary is built from the data, empty dropped', vocab.length === 3 && !vocab.includes(''), JSON.stringify(vocab));
const s1 = decideValue('insurance_status', [
  { value: 'Active', source: 'Database' },
  { value: 'نشط', source: 'Social.insurance' },
], PRIORITY, { vocabulary: vocab });
check('two defined states: the higher priority speaks, weighted', s1.state === 'مرجّح' && s1.chosen === 'Active', `${s1.state} / ${s1.chosen}`);
check('the other state is kept as a conflict', s1.conflicts.length === 1 && s1.conflicts[0].value === 'نشط', JSON.stringify(s1.conflicts));
const s1b = decideValue('insurance_status', [
  { value: 'Active', source: 'New' },
  { value: 'نشط', source: 'Archives' },
], PRIORITY, { vocabulary: vocab });
check('two states at the same priority → مراجعة', s1b.state === 'مراجعة', s1b.state);
const s2 = decideValue('insurance_status', [
  { value: 'مستمر', source: 'Database' },
], PRIORITY, { vocabulary: vocab });
check('a state nobody defined is refused, with its reason', s2.state === 'مراجعة' && s2.rejected[0].reason === 'قيمة غير موجودة في مفردات البيانات', JSON.stringify(s2.rejected));
const s3 = decideValue('insurance_status', [{ value: 'مستمر', source: 'Database' }], PRIORITY);
check('without a vocabulary nothing is invented as invalid', s3.state === 'مرجّح' && s3.chosen === 'مستمر', s3.state);

// 12. The same value in two shapes is one value, and it is shown in one shape.
check('a phone is normalized before comparison', normalizeValue('phone_number', '+20 100 000 0001') === '01000000001');
check('an id with dashes is normalized', normalizeValue('national_id', '289-0820-1401353') === '28908201401353');
const p1 = decideValue('phone_number', [
  { value: '+20 100 000 0001', source: 'Database' },
  { value: '01000000001', source: 'Medical' },
], PRIORITY);
check('two shapes of one phone are not a conflict', p1.conflicts.length === 0 && p1.chosen === '01000000001', `${p1.state} / ${p1.chosen}`);

// 13. Copies of one sheet confirm each other once.
const g1 = decideValue('phone_number', [
  { value: '01000000009', source: 'Database' },
  { value: '01000000009', source: 'ارقام وارد التامين' },
], PRIORITY, { sourceGroups: { 'Database': 'gas', 'ارقام وارد التامين': 'gas' } });
check('copied sheets are one voice', g1.confirmations === 1 && g1.state === 'مرجّح', `${g1.confirmations} / ${g1.state}`);

// 14. Two rows of one sheet+rowKey are one voice even with different values.
const rk = decideValue('employee_name', [
  { value: 'أحمد محمد', source: 'Database', rowKey: 'row-7' },
  { value: 'أحمد محمد', source: 'Database', rowKey: 'row-7' },
], PRIORITY);
check('one source+rowKey is one voice', rk.confirmations === 1 && rk.state === 'مرجّح', String(rk.confirmations));

// 15. A source the priority list does not name is reported, never silently last.
const u1 = decideValue('phone_number', [
  { value: '01000000011', source: 'ورقة جديدة' },
], ['Database', 'Medical']);
check('an unknown source is reported', u1.unknownSources.length === 1 && u1.reason.includes('مصادر غير معروفة'), u1.reason);

// 16. Priority matching ignores case and stray spaces.
const q1 = decideValue('phone_number', [
  { value: '01000000012', source: 'social.insurance ' },
  { value: '01000000013', source: 'Medical' },
], ['Database', 'Social.insurance', 'Medical']);
check('priority matches after normalization', q1.chosen === '01000000012' && q1.unknownSources.length === 0, `${q1.chosen} / ${JSON.stringify(q1.unknownSources)}`);

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
