import { chipColors, type EmployeeChips } from '@/lib/employeeState';

export default function StatusChips({ chips, size = 12 }: { chips: EmployeeChips; size?: number }) {
  // A resignation is the primary mark (ChatGPT/Hassan, 2026-12-26): it is shown
  // alone, so a «غير مؤمن» chip never competes with it on the same card. The
  // insurance value itself is still stored and still printed under its own field.
  const resigned = chips.resigned === true || (chips.activity?.label ?? '').startsWith('استقالة');
  const list = (resigned ? [chips.activity] : [chips.insurance, chips.activity]).filter(Boolean) as { label: string; tone: 'danger' | 'success' | 'neutral' }[];
  if (list.length === 0) return <span style={{ fontSize: size, color: 'var(--ink-3)' }}>--</span>;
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
