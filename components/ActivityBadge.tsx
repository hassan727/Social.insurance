'use client';
import React from 'react';

export type ActivityInfo = {
  state: 'active' | 'not_active' | 'resigned' | 'no_data';
  reason: string;
  matched_by?: string;
  months: string[];
  sources: string[];
};

const isNotActiveText = (s: string) => /not\s*active|غير\s*(نشط|مستمر|فعال)/i.test(s);

// Computed status is the basis. The stored status is shown next to it, clearly
// labelled, only when it differs. State is always in words, never by color alone.
export default function ActivityBadge({ activity, stored }: { activity?: ActivityInfo | null; stored?: string | null }) {
  if (!activity || activity.state === 'no_data') {
    return stored ? (
      <span>
        {isNotActiveText(stored) ? (
          <span style={{ display: 'inline-flex', alignItems: 'center', padding: '3px 8px', borderRadius: 9999, fontSize: 11, fontWeight: 800, whiteSpace: 'nowrap', background: '#fee2e2', color: '#991b1b', border: '2px solid #dc2626' }}>
            <span aria-hidden="true">⚠&nbsp;</span>{stored}
          </span>
        ) : (
          <span style={{ fontWeight: 800 }}>{stored}</span>
        )}
        {activity ? <span style={{ display: 'block', fontSize: 11, color: 'var(--ink-3)' }}>{activity.reason}</span> : null}
      </span>
    ) : null;
  }
  const label = activity.state === 'active' ? 'Active' : activity.state === 'not_active' ? 'Not active' : 'استقالة';
  const red = activity.state !== 'active';
  const st = (stored ?? '').trim();
  const storedSays = st ? (isNotActiveText(st) ? 'not_active' : /active/i.test(st) ? 'active' : 'other') : 'none';
  const differs = (activity.state === 'active' && storedSays !== 'active') || (activity.state === 'not_active' && storedSays !== 'not_active') || (activity.state === 'resigned' && st !== '');
  return (
    <span style={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'center', gap: 3, textAlign: 'center' }}>
      <span
        style={{
          display: 'inline-flex', alignItems: 'center', padding: '3px 8px', borderRadius: 9999, fontSize: 11, fontWeight: 800, whiteSpace: 'nowrap',
          background: red ? '#fee2e2' : 'rgba(52,211,153,0.12)', color: red ? '#991b1b' : 'var(--success)',
          border: red ? '2px solid #dc2626' : '1px solid rgba(52,211,153,0.3)',
        }}
      >
        {red ? <span aria-hidden="true">⚠&nbsp;</span> : null}{label}
      </span>
      <span style={{ fontSize: 10.5, color: 'var(--ink-2)', lineHeight: 1.5 }}>{activity.reason}</span>
      {differs ? (
        <span style={{ fontSize: 10.5, color: 'var(--ink-3)', lineHeight: 1.5 }}>المخزن في السجل: {st || 'فارغ'}</span>
      ) : null}
    </span>
  );
}
