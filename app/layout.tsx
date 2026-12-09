import type { Metadata, Viewport } from 'next';
import './globals.css';
import { Toaster } from 'sonner';
import AppLayout from '@/components/AppLayout';

export const metadata: Metadata = {
  title: 'بحث وفحص بيانات الموظفين',
  description: 'منظومة متكاملة لبحث وتدقيق بيانات الموظفين والتأمينات والمرتبات وسجلات الاستقالات من ملفات Excel.',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 5,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ar" dir="rtl" className="h-full" suppressHydrationWarning>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Cairo:wght@400;500;600;700;800;900&family=IBM+Plex+Mono:ital,wght@0,400;0,500;0,600;0,700;1,400&family=JetBrains+Mono:wght@400;500;600;700&family=Inter:wght@400;500;600;700&display=swap"
          rel="stylesheet"
        />
      </head>
      <body
        suppressHydrationWarning
        className="min-h-full antialiased selection:bg-indigo-500 selection:text-white"
        style={{ fontFamily: "'Cairo', 'Inter', system-ui, sans-serif" }}
      >
        <Toaster
          position="bottom-left"
          offset={24}
          richColors
          dir="rtl"
          closeButton
          expand
          toastOptions={{
            style: {
              background: 'var(--ink-tone-3)',
              border: '1px solid var(--primary-soft-a25)',
              color: 'var(--text-on-dark)',
              fontFamily: "'Cairo', sans-serif",
              fontSize: '13px',
              fontWeight: '600',
            },
          }}
        />
        <AppLayout>
          {children}
        </AppLayout>
      </body>
    </html>
  );
}
