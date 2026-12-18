// The approved dictionary must hold everywhere (Hassan, 2026-12-18):
//   the employee's code is «كود الموظف», and these words must not come back into
//   a user-facing string: الماستر · كود الأداء · الرقم الوظيفي · برنت · مهنة
//   التأمينات · شيت · and the old long empty placeholder «لا توجد قيمة مسجلة»
//   (every empty value shows «--»; the insurance letter keeps its own wording).
// «الكود» alone is not banned: it is the tab's own column header in «ارقام وارد
// التأمين» and the card shows that tab's columns verbatim.
//
// It reads every .ts/.tsx in app/, components/ and lib/, and looks only inside
// string literals and JSX text — a code comment or a data regex is not UI copy.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const ROOT = process.cwd();
const BANNED = ['الماستر', 'كود الأداء', 'الرقم الوظيفي', 'برنت', 'مهنة التأمينات', 'شيت', 'لا توجد قيمة مسجلة'];
// Colloquial words the approved wording replaced (ChatGPT/Hassan, 2026-12-15).
// Word boundaries matter: «جدول» is not «دول», and «طيبة» is not «طيب».
// Every word is matched as a whole word: «الحاجة» and «التأمينات» are not
// «حاجة» and «مين».
const w = (x) => new RegExp('(^|[\\s«("\'\\u060C،])' + x + '(\\s|$)');
const COLLOQUIAL = [
  w('مش'), w('مفيش'), w('لسه'), w('برضه'), w('كده'), w('اللي'), w('ده'), w('دي'), w('دول'), w('خلاص'),
  w('حاجة'), w('شوية'), w('قوي'), w('دلوقتي'), w('عشان'), w('علشان'), w('ازاي'), w('ايه'), w('فين'),
  w('كمان'), w('بتاع'), w('بتاعة'), w('خلي'), w('هيتب'), w('عايز'), w('معلش'), w('طيب'), w('مهو'),
  w('ياريت'), w('محتاج'), w('النهارده'), w('بكرة'), w('خلصت'), w('ارجع'), w('عاوز'), w('مين'), w('كام'),
  w('جاية'),
  /زي ما/, /على طول/, /هو ده/, /مش عارف/, /لحد ما/,
];
// Arrows and check marks in a sentence: words instead.
const SYMBOLS = /[→←✓✔✗✘⚠⏎]/;

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === '.next') continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(name)) out.push(p);
  }
  return out;
}

let failures = 0;
const hits = [];
for (const dir of ['app', 'components', 'lib']) {
  for (const file of walk(join(ROOT, dir))) {
    if (file.endsWith('lib/uiText.ts')) continue; // the dictionary itself names them
    // The assistant's model prompt quotes the user's own colloquial questions on
    // purpose: it is not UI copy and no person reads it on a screen.
    if (file.endsWith('lib/assistant/prompt.ts')) continue;
    const src = readFileSync(file, 'utf8');
    // The insurance letter keeps its own wording (Hassan, 2026-12-18): a letter body
    // is a sentence, and a bare «--» inside it reads as a hole.
    const letterFile = file.endsWith('app/insurance-letter/page.tsx');
    const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const visit = (node) => {
      const isText = ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isJsxText(node);
      if (isText) {
        const text = node.getText(sf);
        if (!/[\u0600-\u06FF]/.test(text)) return; // UI copy is Arabic; icons and data are not
        for (const term of BANNED) {
          if (letterFile && term === 'لا توجد قيمة مسجلة') continue;
          if (text.includes(term)) {
            const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
            hits.push(`${relative(ROOT, file)}:${line}  ${term}`);
          }
        }
        for (const re of COLLOQUIAL) {
          if (re.test(text)) {
            const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
            hits.push(`${relative(ROOT, file)}:${line}  عامية`);
            break;
          }
        }
        if (SYMBOLS.test(text)) {
          const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
          hits.push(`${relative(ROOT, file)}:${line}  رمز`);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
}

const dict = await import('../lib/uiText.ts');
const check = (name, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  (' + extra + ')' : ''}`);
  if (!cond) failures++;
};

check('the employee code is «كود الموظف»', dict.TERMS.code === 'كود الموظف', dict.TERMS.code);
check('the banned list matches the dictionary', dict.BANNED_TERMS.join('|') === 'الماستر|كود الأداء|الرقم الوظيفي|برنت|مهنة التأمينات|شيت|لا توجد قيمة مسجلة', dict.BANNED_TERMS.join('|'));
check('the master is «السجل الأساسي للموظف»', dict.TERMS.master === 'السجل الأساسي للموظف');
check('the print is «بيان التأمينات الاجتماعية»', dict.TERMS.print === 'بيان التأمينات الاجتماعية');
check('the insurance job is «الوظيفة في التأمينات»', dict.TERMS.insuranceJob === 'الوظيفة في التأمينات');
check('a sheet is «ورقة»', dict.TERMS.sheet === 'ورقة');
check('Active stays English', dict.TERMS.active === 'Active' && dict.TERMS.notActive === 'Not Active');
check('the source line is the sheet name verbatim', dict.sourceLine('Social.insurance') === 'Social.insurance');
check('no banned word, colloquial word or arrow in any user-facing string', hits.length === 0, hits.slice(0, 10).join(' | '));
// English words inside an Arabic sentence are allowed by decision: the check above
// never looks at Latin letters, and this states it so nobody adds that rule later.
check('English words inside Arabic text are allowed', dict.LATIN_WORDS_ARE_FINE === true);

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
