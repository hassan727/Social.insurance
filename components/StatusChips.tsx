import { chipColors, type EmployeeChips } from '@/lib/employeeState';
import { EMPTY_VALUE } from '@/lib/uiText';

export default function StatusChips({ chips, size = 12 }: { chips: EmployeeChips; size?: number }) {
  const list = [chips.insurance, chips.activity].filter(Boolean) as { label: string; tone: 'danger' | 'success' | 'neutral' }[];
  if (list.length === 0) return <span style={{ fontSize: size, color: 'var(--ink-3)' }}>{EMPTY_VALUE}</span>;
  return (
    <span style={{ display: 'inline-flex', flexWrap: 'wrap', gap: 6 }}>
      {list.map((c) => {
        const col = chipColors[c.tone];
        return (
          <span key={c.label} style={{ fontSize: size, padding: '3px 10px', borderRadius: 8, fontWeight: 800, color: col.fg, background: col.bg, border: `1px solid ${col.border}` }}>{c.label}</span>
        );
      })}
    </span>
  );
}
