// The approved dictionary must hold everywhere (Hassan, 2026-12-15):
//   «الكود» stays, and these words must not come back into a user-facing string:
//   الماستر · كود الأداء · كود الموظف · الرقم الوظيفي · برنت · مهنة التأمينات · شيت
//
// It reads every .ts/.tsx in app/, components/ and lib/, and looks only inside
// string literals and JSX text — a code comment or a data regex is not UI copy.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const ROOT = process.cwd();
const BANNED = ['الماستر', 'كود الأداء', 'كود الموظف', 'الرقم الوظيفي', 'برنت', 'مهنة التأمينات', 'شيت'];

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
    const src = readFileSync(file, 'utf8');
    const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const visit = (node) => {
      const isText = ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isJsxText(node);
      if (isText) {
        const text = node.getText(sf);
        for (const term of BANNED) {
          if (text.includes(term)) {
            const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
            hits.push(`${relative(ROOT, file)}:${line}  ${term}`);
          }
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

check('«الكود» is the only name for the code', dict.TERMS.code === 'الكود', dict.TERMS.code);
check('the master is «السجل الأساسي للموظف»', dict.TERMS.master === 'السجل الأساسي للموظف');
check('the print is «بيان التأمينات الاجتماعية»', dict.TERMS.print === 'بيان التأمينات الاجتماعية');
check('the insurance job is «الوظيفة في التأمينات»', dict.TERMS.insuranceJob === 'الوظيفة في التأمينات');
check('a sheet is «ورقة»', dict.TERMS.sheet === 'ورقة');
check('Active stays English', dict.TERMS.active === 'Active' && dict.TERMS.notActive === 'Not Active');
check('the source line is the sheet name verbatim', dict.sourceLine('Social.insurance') === 'Social.insurance');
check('no banned word in any user-facing string', hits.length === 0, hits.slice(0, 8).join(' | '));

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
