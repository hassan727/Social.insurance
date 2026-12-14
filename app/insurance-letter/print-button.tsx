'use client';

export function PrintButton() {
  return (
    <button
      onClick={() => window.print()}
      style={{
        padding: '8px 16px', borderRadius: 10, border: '1px solid var(--primary-soft-a25-2)',
        background: 'var(--primary)', color: 'var(--white)', fontWeight: 700, fontSize: 13,
        cursor: 'pointer', fontFamily: 'inherit',
      }}
    >
      طباعة الكل
    </button>
  );
}
