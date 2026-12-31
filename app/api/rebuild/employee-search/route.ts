import { NextRequest, NextResponse } from 'next/server';
import { isReadOnlyRebuildEnvironment } from '@/lib/rebuild/runtimePolicy';
import {
  searchEmployeeByAccountCode,
  searchEmployeeByNationalId,
} from '@/lib/rebuild/employeeSearch';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  if (isReadOnlyRebuildEnvironment()) {
    return NextResponse.json({ ok: false, error: 'البحث ببيانات الموظفين متوقف في نسخة المعاينة.' }, { status: 403 });
  }

  const params = request.nextUrl.searchParams;
  const nationalId = params.get('nationalId');
  const account = params.get('account');
  const code = params.get('code');

  try {
    if (nationalId) {
      const data = await searchEmployeeByNationalId(nationalId);
      return NextResponse.json({ ok: true, data });
    }
    if (account && code) {
      const data = await searchEmployeeByAccountCode(account, code);
      return NextResponse.json({ ok: true, data });
    }
    return NextResponse.json(
      { ok: false, error: 'أدخل الرقم القومي أو الشركة والكود معًا.' },
      { status: 400 },
    );
  } catch (error) {
    const code = error instanceof Error ? error.message : '';
    if (code === 'INVALID_NATIONAL_ID') {
      return NextResponse.json({ ok: false, error: 'الرقم القومي غير صحيح.' }, { status: 400 });
    }
    if (code === 'ACCOUNT_AND_CODE_REQUIRED') {
      return NextResponse.json({ ok: false, error: 'اختر الشركة وأدخل كود الموظف.' }, { status: 400 });
    }
    console.error('[rebuild.employee-search]', error);
    return NextResponse.json({ ok: false, error: 'تعذر تنفيذ البحث حاليًا.' }, { status: 500 });
  }
}
