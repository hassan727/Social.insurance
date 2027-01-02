import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { isAdminSessionTokenValid } from '@/lib/rebuild/adminSession';

function isPreviewEnvironment(): boolean {
  return process.env.VERCEL_ENV === 'preview' || process.env.PREVIEW_READ_ONLY === '1';
}

function isRebuildApiPath(pathname: string): boolean {
  return pathname === '/api/rebuild' || pathname.startsWith('/api/rebuild/');
}

function isRebuildPagePath(pathname: string): boolean {
  return pathname === '/rebuild' || pathname.startsWith('/rebuild/');
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (isPreviewEnvironment()) {
    // Preview exposes only the rebuild UI. All APIs and non-read methods stay closed.
    if (pathname === '/' || pathname === '/login') {
      return NextResponse.redirect(new URL('/rebuild/search', request.url));
    }
    const method = request.method.toUpperCase();
    if (pathname.startsWith('/api/') || !['GET', 'HEAD', 'OPTIONS'].includes(method)) {
      return NextResponse.json(
        {
          ok: false,
          error: 'قاعدة التجربة لم تُربط بعد. تم إيقاف واجهات API والطلبات المعدّلة لمنع الوصول إلى قاعدة الإنتاج.',
          code: 'STAGING_DATABASE_NOT_CONFIGURED',
        },
        { status: 503 },
      );
    }
    if (!pathname.startsWith('/rebuild')) {
      return NextResponse.redirect(new URL('/rebuild/search', request.url));
    }
    return NextResponse.next();
  }

  // Rebuild pages and APIs use the server-only service-role client. Require the
  // signed admin session at the edge before any of those handlers can run.
  if (isRebuildApiPath(pathname) || isRebuildPagePath(pathname)) {
    const token = request.cookies.get('emp_auth_session')?.value;
    const authorized = await isAdminSessionTokenValid(token, process.env.APP_JWT_SECRET);
    if (!authorized) {
      if (isRebuildApiPath(pathname)) {
        return NextResponse.json(
          { ok: false, error: 'يلزم تسجيل دخول المدير للوصول إلى مساحة إعادة البناء.', code: 'ADMIN_AUTH_REQUIRED' },
          { status: 401, headers: { 'Cache-Control': 'no-store' } },
        );
      }
      return NextResponse.redirect(new URL('/login', request.url));
    }
  }

  // The login page must remain reachable so an administrator can obtain
  // the session required by the rebuild workspace.
  if (pathname === '/login') return NextResponse.next();

  if (pathname === '/') {
    return NextResponse.redirect(new URL('/login', request.url));
  }
  return NextResponse.next();
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
