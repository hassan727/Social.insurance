import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

/**
 * Preview isolation is intentionally fail-closed.
 * Until the rebuild branch has its own verified staging credentials, preview
 * requests must not reach ANY API route or legacy page that could read/write
 * the production Supabase project.
 */
function isPreviewEnvironment(): boolean {
  return process.env.VERCEL_ENV === 'preview' || process.env.PREVIEW_READ_ONLY === '1';
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (isPreviewEnvironment()) {
    // The rebuild UI is the only page surface allowed in preview.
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

  if (pathname === '/' || pathname === '/login') {
    return NextResponse.redirect(new URL('/lookup', request.url));
  }
  return NextResponse.next();
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
