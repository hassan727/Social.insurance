'use client';
import React from 'react';
import { chipColors } from '@/lib/employeeState';
import { resignationChipLabel } from '@/lib/sheetDates';

export type ActivityInfo = {
  state: 'active' | 'not_active' | 'resigned' | 'no_data';
  reason?: string;
  matched_by?: string;
  months: string[];
  sources?: string[];
  resignation_date?: string | null;
};

// One chip, one colour. Wording (Hassan, 2026-12-07): Active (green), Not active (red), استقالة (red).
export default function ActivityBadge({ activity }: { activity?: ActivityInfo | null; stored?: string | null }) {
  if (!activity || activity.state === 'no_data') return null;
  const label = activity.state === 'active' ? 'Active' : activity.state === 'not_active' ? 'Not active' : resignationChipLabel(activity.resignation_date);
  const col = chipColors[activity.state === 'active' ? 'success' : 'danger'];
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', padding: '3px 10px', borderRadius: 8, fontSize: 11, fontWeight: 800, whiteSpace: 'nowrap', color: col.fg, background: col.bg, border: `1px solid ${col.border}` }}>
      {label}
    </span>
  );
}
