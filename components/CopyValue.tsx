'use client';

import { useRef, useState } from 'react';

/** A value (national ID, code) with a clear "نسخ" button. The button name says what it copies; the result is announced. */
export default function CopyValue({ value, label, mono = true, stack = false }: { value: string | null | undefined; label: string; mono?: boolean; stack?: boolean }) {
  const [msg, setMsg] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const v = (value ?? '').toString().trim();
  if (!v || /^[-—–]+$/.test(v)) return <span>{v || '-'}</span>;
  const copy = async () => {
    let ok = true;
    try { await navigator.clipboard.writeText(v); } catch {
      ok = false;
      try { const t = document.createElement('textarea'); t.value = v; document.body.appendChild(t); t.select(); ok = document.execCommand('copy'); document.body.removeChild(t); } catch { ok = false; }
    }
    setMsg(ok ? `تم نسخ ${label}` : `تعذر نسخ ${label}`);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setMsg(''), 2500);
  };
  return (
    <span style={{ display: 'inline-flex', flexDirection: stack ? 'column' : 'row', alignItems: stack ? 'flex-start' : 'center', gap: stack ? 4 : 8, flexWrap: 'wrap', position: 'relative' }}>
      <span dir="ltr" style={{ fontFamily: mono ? 'monospace' : 'inherit', userSelect: 'all' }}>{v}</span>
      <button type="button" onClick={(e) => { e.stopPropagation(); e.preventDefault(); void copy(); }} aria-label={`نسخ ${label} ${v}`}
        style={{ padding: '3px 10px', borderRadius: 8, border: '1px solid var(--border-2)', background: msg.startsWith('تم') ? 'var(--white-tone-1)' : 'var(--surface)', color: 'var(--ink-1)', fontSize: 12, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>
        {msg.startsWith('تم') ? 'تم النسخ' : 'نسخ'}
      </button>
      <span role="status" aria-live="polite" style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap' }}>{msg}</span>
    </span>
  );
}
