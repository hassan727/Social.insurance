'use client';

import React from 'react';
import type { PhoneValue } from '@/lib/employeeContacts';
import { displayPhone } from '@/lib/sheetFields';
import { EMPTY_VALUE } from '@/lib/uiText';

/**
 * Every phone a person has, one per line, each with the sheet that carried it
 * (Hassan, 2026-12-16). Numbers that are the same after normalisation appear once;
 * different numbers all appear; nothing is dropped and nothing is picked.
 */
export default function PhoneLines({
  phones,
  fallback,
  emptyText = EMPTY_VALUE,
  fontSize = 13,
}: {
  phones?: PhoneValue[] | null;
  fallback?: string | null;
  emptyText?: string;
  fontSize?: number;
}) {
  const listed = (phones ?? []).filter((p) => !!p?.value);
  const shown: PhoneValue[] = listed.length
    ? listed
    : (() => {
        const one = displayPhone(fallback);
        return one ? [{ value: one, sources: [] }] : [];
      })();

  if (!shown.length) {
    return <span style={{ fontSize, color: 'var(--ink-3)' }}>{emptyText}</span>;
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      {shown.map((p, i) => (
        <div key={`${p.value}-${i}`} style={{ display: 'flex', alignItems: 'baseline', gap: 6, flexWrap: 'wrap' }}>
          <span dir="ltr" style={{ fontFamily: 'IBM Plex Mono, monospace', fontSize, fontWeight: 700, color: 'var(--ink-0)' }}>
            {p.value}
          </span>
          {p.sources.length > 0 && (
            <span style={{ fontSize: Math.max(10, fontSize - 3), color: 'var(--ink-3)' }}>
              — {p.sources.join(' · ')}
            </span>
          )}
        </div>
      ))}
    </div>
  );
}
