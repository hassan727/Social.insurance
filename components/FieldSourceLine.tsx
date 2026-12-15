'use client';

import { PencilLine } from 'lucide-react';

/**
 * The one line the employee card prints under a value (Hassan, 2026-12-15):
 * the sheet/tab the value came from — and nothing else — or «تعديل يدوي في التطبيق» when
 * the value was edited by hand in the app. No date, no status, no codes.
 *
 * Renders nothing when there is no evidence of a source: a missing line is
 * honest, a guessed one is not.
 */
export default function FieldSourceLine({
  source,
  align = 'start',
}: {
  source?: { source_sheet?: string | null; is_manual?: boolean } | null;
  align?: 'start' | 'center';
}) {
  if (!source) return null;
  const manual = source.is_manual === true;
  const sheet = String(source.source_sheet ?? '').trim();
  if (!manual && !sheet) return null;

  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 4,
        marginTop: 3,
        fontSize: 10,
        fontWeight: 700,
        lineHeight: 1.4,
        justifyContent: align === 'center' ? 'center' : 'flex-start',
        color: manual ? 'var(--warn)' : 'var(--ink-4)',
        wordBreak: 'break-word',
      }}
      title={manual ? 'التعديل محفوظ في التطبيق ولا يغيّر ورقة المصدر' : 'مصدر القيمة: اسم الورقة كما هو في الملف'}
    >
      {manual ? <PencilLine style={{ width: 10, height: 10, flexShrink: 0 }} /> : null}
      <span>{manual ? 'تعديل يدوي في التطبيق' : sheet}</span>
    </div>
  );
}
