import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

// Public access — the owner approved opening the app with no login page
// (2026-11-25, explicit WhatsApp confirmation after disclosure that anyone
// with the URL can read/write employee data). Direct database access stays
// closed at the database (migration 20261125000007); every read/write still
// flows through the server-only service credential.

// Preview safety: preview builds share the live database, so every request
// that is not a plain read is refused server-side. Only a short list of
// read-only POST endpoints (report queries) is let through.
const PREVIEW_READ_ONLY_POSTS = [
  '/api/reports/query',
  // One employee's job title, set from the audit screen. It writes a single
  // field to employees_master and keeps the old value in job_title_changes,
  // so a preview edit is logged and reversible. Bulk imports stay blocked.
  '/api/official-print-audit/job-title',
  '/api/dynamic-reports/query',
  // Arabic assistant: reads through a SELECT-only database function and only
  // writes its own question log, never employee data.
  '/api/assistant',
];

function isPreviewEnvironment() {
  return (
    process.env.VERCEL_ENV === 'preview' ||
    process.env.PREVIEW_READ_ONLY === '1'
  );
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (isPreviewEnvironment()) {
    const method = request.method.toUpperCase();
    const isRead = method === 'GET' || method === 'HEAD' || method === 'OPTIONS';
    if (!isRead && !PREVIEW_READ_ONLY_POSTS.includes(pathname)) {
      return NextResponse.json(
        {
          success: false,
          error:
            'نسخة التجربة للقراءة فقط. الرفع والتعديل والحذف ممنوع هنا.',
          code: 'PREVIEW_READ_ONLY',
        },
        { status: 403 }
      );
    }
  }
  if (pathname === '/' || pathname === '/login') {
    return NextResponse.redirect(new URL('/lookup', request.url));
  }
  return NextResponse.next();
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
