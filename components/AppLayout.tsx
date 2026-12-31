'use client';

import { ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import Navbar from './Navbar';
import ResponsiveTables from './ResponsiveTables';

interface AppLayoutProps {
  children: ReactNode;
}

/**
 * AppLayout - مكون التخطيط الموحد للتطبيق
 * 
 * يوفر:
 * - Navbar ثابت في الأعلى (يختفي تلقائيًا في صفحة تسجيل الدخول)
 * - حاوية محتوى موحدة
 * - دعم كامل لـ RTL و Responsive
 */
export default function AppLayout({ children }: AppLayoutProps) {
  const pathname = usePathname();
  
  // إخفاء Navbar في صفحة تسجيل الدخول
  const hideNavbar = pathname === '/login';

  // صفحات الثيم الفاتح الاحترافي (كل الصفحات ما عدا تسجيل الدخول)
  const THEMED_ROUTES = [
    '/lookup', '/employee', '/employees', '/import', '/reports',
    '/report-builder', '/data-quality', '/conflict-review',
    '/matching-review', '/smart-import', '/hr-letter', '/history', '/rebuild',
  ];
  const isThemed = THEMED_ROUTES.some(
    (r) => pathname === r || (pathname?.startsWith(r + '/') ?? false)
  );

  return (
    <div 
      className={`app-layout${isThemed ? ' theme-pro' : ''}`}
      style={{
        minHeight: '100vh',
        background: 'var(--ink-tone-2)',
        color: 'var(--text-on-dark)'
      }}
    >
      {/* ── Header ── */}
      {!hideNavbar && (
        <header className="app-header">
          <Navbar />
        </header>
      )}

      {/* ── Main Content ── */}
      <main 
        className="app-main"
        style={{
          flex: 1,
          display: 'flex',
          flexDirection: 'column'
        }}
      >
        {children}
      </main>
      <ResponsiveTables />
    </div>
  );
}
