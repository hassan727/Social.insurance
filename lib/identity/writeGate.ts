/**
 * The one gate every write of a person's identity passes through.
 *
 * Hassan's rule (2026-12-21): «أي مسار جديد للكتابة يبقى مستحيل يتجاوز البوابة».
 * So the gate is two things, and both are needed:
 *
 *   1. `approveIdentityWrite` — the value check. A national id is written only
 *      when it is complete (fourteen digits, no invented ones) and holds
 *      together; a name is written only when it is not empty. Everything else is
 *      refused with a reason and goes to review, never to the database.
 *
 *   2. `IDENTITY_WRITE_ROUTES` — the register of the files allowed to write an
 *      identity, each with what it writes. `checkIdentityWriteSource` fails a
 *      file that writes `national_id`/`employee_name` without going through the
 *      gate, and tests/identity-write-paths.check.mjs runs it over app/api and
 *      lib on every test run, so a new path cannot slip in.
 */
import { checkNationalId } from '../nationalId';
import { readNationalId, type NidFormatRead } from './nidFormat';

/**
 * Every file that writes a national id or an employee name into a person's
 * record, and what it writes. A file that writes one and is not here fails the
 * check; a file that is here but does not call the gate fails it too.
 */
export const IDENTITY_WRITE_ROUTES: Record<string, string> = {
  'app/api/import/execute': 'رفع الشيتات (المسار الوحيد المشترك مع smart-import)',
  'app/api/smart-import/execute': 'رفع الشيتات من شاشة الاستيراد الذكي',
  'app/api/employee/[id]/master': 'تعديل بطاقة الموظف — national_id والاسم',
  'app/api/employee/[id]/national-id': 'تغيير الرقم القومي وتراجعه',
  'app/api/conflicts': 'اعتماد قيمة تعارض وحفظها في السجل الأساسي',
  'app/api/checklist': 'تسجيل حالة في صفوف المصادر (بدون كتابة السجل الأساسي)',
  'app/api/lookup/search-history': 'مزامنة السجل الأساسي من البحث',
  'app/api/database-control': 'إجراءات المزامنة',
  'app/api/smart-import/decisions': 'قرارات المراجعة (جدول قرارات فقط)',
  'app/api/official-print-audit/print': 'رفع بيان التأمينات (صفوف مصدر فقط)',
  'lib/smartImportService': 'محرك الرفع: كتابة السجل الأساسي والمصادر',
  'lib/effectiveFields': 'تغيير الرقم القومي داخل قاعدة البيانات',
  'lib/printStore': 'تخزين صفوف بيان التأمينات',
  'lib/exactSheetStore': 'النسخة الحرفية للشيتات',
  'lib/employeeUpdateBatch': 'دفعة تحديثات السجل الأساسي',
};

export type IdentityWriteRefusal =
  | 'ROUTE_NOT_REGISTERED'
  | 'NATIONAL_ID_UNSOUND'
  | 'NATIONAL_ID_FAILS_CHECK'
  | 'NAME_EMPTY';

export interface IdentityWriteRequest {
  /** the file that is writing, as it appears in IDENTITY_WRITE_ROUTES */
  route: string;
  nationalId?: unknown;
  name?: unknown;
  /** true when this write must carry a national id (a master row's identity) */
  requireNationalId?: boolean;
}

export interface IdentityWriteApproval {
  ok: true;
  route: string;
  /** the 14 digits to write, or null when the write carries no national id */
  nationalId: string | null;
  /** the name as written (whitespace tidied), or null when the write carries none */
  name: string | null;
  read: NidFormatRead;
}

export interface IdentityWriteDenial {
  ok: false;
  code: IdentityWriteRefusal;
  reason: string;
  read: NidFormatRead;
}

/**
 * Approve or refuse the identity values of one write. Refusal is a plain
 * sentence a screen can show and a review list can carry.
 */
export function approveIdentityWrite(request: IdentityWriteRequest): IdentityWriteApproval | IdentityWriteDenial {
  const read = readNationalId(request.nationalId);
  if (!(request.route in IDENTITY_WRITE_ROUTES)) {
    return {
      ok: false,
      code: 'ROUTE_NOT_REGISTERED',
      reason: `مسار الكتابة ${request.route} غير مسجل في بوابة الهوية — ماينفعش يكتب رقم قومي أو اسم`,
      read,
    };
  }
  if (read.issue === 'empty') {
    if (request.requireNationalId) {
      return { ok: false, code: 'NATIONAL_ID_UNSOUND', reason: 'الرقم القومي مطلوب ومش موجود في الصف', read };
    }
    return { ok: true, route: request.route, nationalId: null, name: tidyName(request.name), read };
  }
  if (read.issue || !read.digits) {
    return { ok: false, code: 'NATIONAL_ID_UNSOUND', reason: read.reason ?? 'الرقم القومي غير صالح', read };
  }
  const check = checkNationalId(read.digits);
  if (!check.ok) {
    return { ok: false, code: 'NATIONAL_ID_FAILS_CHECK', reason: check.reason ?? 'الرقم القومي لا يجتاز الفحص', read };
  }
  if (request.name !== undefined && tidyName(request.name) === null) {
    return { ok: false, code: 'NAME_EMPTY', reason: 'الاسم لا يمكن أن يكون فارغًا', read };
  }
  return { ok: true, route: request.route, nationalId: read.digits, name: tidyName(request.name), read };
}

function tidyName(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  const text = String(value).replace(/\s+/g, ' ').trim();
  return text === '' ? null : text;
}

// ── The source check the CI test runs ────────────────────────────────────────

/** A write call: a Supabase write, or one of the two database identity functions. */
const WRITE_CALL = /\.(?:update|insert|upsert)\s*\(|rpc\s*\(\s*['"](?:edit_employee_profile|change_employee_national_id)['"]/;

/** A field that is part of a person's identity being written. */
const IDENTITY_FIELD = /\bnational_id\s*:|\.national_id\s*=|["']national_id["']\s*:|employee_name\s*:|\.employee_name\s*=/;

export interface SourceCheck {
  ok: boolean;
  reason?: string;
}

/**
 * Does this file write an identity, and does it go through the gate?
 * Pure, so the rule itself is testable (see tests/identity-write-paths.check.mjs).
 */
export function checkIdentityWriteSource(path: string, source: string): SourceCheck {
  if (!IDENTITY_FIELD.test(source) || !WRITE_CALL.test(source)) return { ok: true };
  const key = path.replace(/^\.?\//, '').replace(/\/route\.ts$/, '');
  const registered = key in IDENTITY_WRITE_ROUTES;
  const usesGate = /identity\/writeGate/.test(source) && /approveIdentityWrite\s*\(/.test(source);
  if (registered && usesGate) return { ok: true };
  if (!registered) return { ok: false, reason: `بيكتب رقم قومي/اسم ومش مسجل في بوابة الهوية: ${key}` };
  return { ok: false, reason: `مسجل في بوابة الهوية لكنه مش بيمر عليها: ${key}` };
}
