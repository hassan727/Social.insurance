// The delete guards, tested by CALLING the routes — not by reading their source.
//   node --experimental-strip-types tests/route-behavior.check.mjs
//
// These two checks used to be `source.includes('.delete()')` in
// tests/identity-keys.check.mjs and tests/writeGuard.check.mjs: a text match cannot tell a
// guard that works from a guard with dead delete code behind it (and there was exactly that
// dead code in app/api/database-control/route.ts). Here the handler runs against a recording
// stand-in for Supabase, so the assertion is about the calls it made.
import { register } from 'node:module';
// Registers the '@/' + 'next/server' resolver for the dynamic route imports below, so this
// file runs on its own (`node --experimental-strip-types tests/route-behavior.check.mjs`)
// with no external --import hook to remember.
register('./_route-loader.mjs', import.meta.url);

import { calls } from './_stub-supabase.mjs';

let pass = 0;
let fail = 0;
const failures = [];
const check = (ok, label, detail = '') => {
  if (ok) pass++;
  else {
    fail++;
    failures.push(`${label}${detail ? ` — ${detail}` : ''}`);
  }
};

const req = (body) => ({ json: async () => body });
const bodyOf = async (res) => { try { return await res.json(); } catch { return {}; } };
const deletes = () => calls.filter((c) => c.ops.some((o) => o[0] === 'delete'));

// ── emergency-fix: a preview, and a refusal to delete ──────────────────────
const fix = await import('../app/api/emergency-fix/route.ts');
calls.length = 0;
const fixPreview = await fix.POST(req({}));
check(fixPreview.status === 200, 'emergency-fix: a plain POST is a preview (200)', String(fixPreview.status));
check(deletes().length === 0, 'emergency-fix: a plain POST deletes nothing', JSON.stringify(deletes().map((d) => d.table)));

calls.length = 0;
const fixDelete = await fix.POST(req({ action: 'delete', confirm: 'DELETE-CORRUPTED', expected_count: 0 }));
const fixDeleteBody = await bodyOf(fixDelete);
check(fixDelete.status === 403 && fixDeleteBody.code === 'PREVIEW_ONLY', 'emergency-fix: asking to delete is refused with PREVIEW_ONLY',
  `${fixDelete.status} ${fixDeleteBody.code}`);
check(deletes().length === 0, 'emergency-fix: asking to delete still deletes nothing', JSON.stringify(deletes().map((d) => d.table)));

// ── database-control: clear_table is refused, in production and outside it ─
const dbc = await import('../app/api/database-control/route.ts');
for (const env of ['production', 'test']) {
  const before = process.env.NODE_ENV;
  process.env.NODE_ENV = env;
  calls.length = 0;
  const res = await dbc.POST(req({ action: 'clear_table', table: 'incoming_insurance' }));
  const body = await bodyOf(res);
  check(res.status === 403 && body.code === 'CLEAR_TABLE_DISABLED', `database-control: clear_table is refused with ${env}`,
    `${res.status} ${body.code}`);
  check(deletes().length === 0, `database-control: clear_table deletes nothing with ${env}`, JSON.stringify(deletes().map((d) => d.table)));
  process.env.NODE_ENV = before;
}

// ── database-control: a batch delete needs the exact phrase ────────────────
calls.length = 0;
const noConfirm = await dbc.POST(req({ action: 'delete_import', import_id: '00000000-0000-0000-0000-000000000001' }));
const noConfirmBody = await bodyOf(noConfirm);
check(noConfirm.status === 400 && noConfirmBody.code === 'CONFIRM_REQUIRED', 'database-control: delete_import without the phrase is refused',
  `${noConfirm.status} ${noConfirmBody.code}`);
check(deletes().length === 0, 'database-control: a refused delete_import deletes nothing', JSON.stringify(deletes().map((d) => d.table)));

calls.length = 0;
const withConfirm = await dbc.POST(req({ action: 'delete_import', import_id: '00000000-0000-0000-0000-000000000001', confirm: 'DELETE-IMPORT' }));
const withConfirmBody = await bodyOf(withConfirm);
check(withConfirm.status === 200 && withConfirmBody.success === true, 'database-control: delete_import with the phrase runs',
  `${withConfirm.status} ${JSON.stringify(withConfirmBody).slice(0, 80)}`);
check(deletes().length > 0, 'database-control: delete_import actually deletes once confirmed', String(deletes().length));


// ── the other delete paths: each needs its own exact phrase ────────────────
const hist = await import('../app/api/import/history/route.ts');
calls.length = 0;
const histNo = await hist.DELETE(new Request('http://x/api/import/history?id=1'));
const histNoBody = await bodyOf(histNo);
check(histNo.status === 400 && histNoBody.code === 'CONFIRM_REQUIRED', 'import/history: a delete without the phrase is refused',
  `${histNo.status} ${histNoBody.code}`);
check(deletes().length === 0, 'import/history: a refused delete deletes nothing', JSON.stringify(deletes().map((d) => d.table)));

// NOTE: app/api/import/delete/route.ts and app/api/lookup/search-history/route.ts resolve an
// account (a real Supabase read) BEFORE they look at the confirmation phrase, so calling them
// here would assert the failure of the account lookup instead of the guard. Their confirm-phrase
// checks therefore stay in tests/identity-keys.check.mjs as source checks until they are given
// the same order as the routes above (guard first, then data).

console.log(`route-behavior: ${pass} passed, ${fail} failed`);
if (failures.length) {
  for (const f of failures) console.log('  FAIL', f);
  process.exit(1);
}
