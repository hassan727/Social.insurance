'use client';

import type { ReactNode } from 'react';
import CopyValue from '@/components/CopyValue';
import type { DetailRow } from '@/components/ImportRowsPanel';
import { EMPTY_VALUE, emptyOr } from '@/lib/uiText';

const cell: React.CSSProperties = { padding: '6px 8px', textAlign: 'start', verticalAlign: 'top', borderTop: '1px solid var(--border-2)', whiteSpace: 'normal' };
const head: React.CSSProperties = { padding: '6px 8px', textAlign: 'start', fontSize: 12, color: 'var(--ink-3)', fontWeight: 700 };

/** One person under review: identity on top, verdict, the decision buttons, a short evidence table, long text behind "التفاصيل". Facts only. */
export default function ReviewCard({ r, statusWord, action }: { r: DetailRow; statusWord: string; action: ReactNode }) {
  const res = r.resolution;
  const name = r.name || 'بدون اسم';
  const suggestion = res && res.suggested_account_id && res.suggested_account_text ? res.suggested_account_text : 'لا يوجد اقتراح';
  const sources = res?.sources || [];
  return (
    <article aria-labelledby={`rc-${r.sheet}-${r.row_number}`} style={{ border: '1px solid var(--border-2)', borderRadius: 14, padding: 14, background: 'var(--surface)' }}>
      <h4 id={`rc-${r.sheet}-${r.row_number}`} style={{ margin: '0 0 6px', fontSize: 16 }}>{name}</h4>
      <dl style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '2px 12px', margin: '0 0 10px', fontSize: 13 }}>
        <dt style={{ fontWeight: 700 }}>الرقم القومي</dt><dd style={{ margin: 0 }}>{r.nid_raw ? <CopyValue value={r.nid_raw} label={`الرقم القومي لـ ${name}`} /> : EMPTY_VALUE}</dd>
        <dt style={{ fontWeight: 700 }}>الكود</dt><dd style={{ margin: 0 }}>{r.code ? <CopyValue value={r.code} label={`كود ${name}`} /> : '-'}</dd>
        <dt style={{ fontWeight: 700 }}>في الملف المرفوع</dt><dd style={{ margin: 0 }}>الورقة {r.sheet}، الصف {r.row_number}</dd>
      </dl>
      <p style={{ margin: '0 0 10px', fontSize: 14 }}><strong>حالة العمل: {statusWord}.</strong> الشركة المقترحة: {suggestion}.</p>
      {res?.flags && res.flags.length > 0 && (
        <ul aria-label={`تنبيهات ${name}`} style={{ listStyle: 'none', padding: 0, margin: '0 0 10px', display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
          {res.flags.map((f, i) => (
            <li key={i} style={f.kind === 'not_insured'
              ? { flexBasis: '100%', background: 'var(--surface)', color: 'var(--ink-1)', border: '1px solid var(--border-2)', borderRadius: 10, padding: '6px 12px', fontSize: 13, lineHeight: 1.6 }
              : { background: 'var(--danger)', color: 'var(--white)', border: '2px solid var(--danger-tone-2)', borderRadius: 999, padding: '3px 12px', fontWeight: 800, fontSize: 13, lineHeight: 1.5 }}>
              {f.kind !== 'not_insured' && <span aria-hidden="true"></span>}{f.text}
            </li>
          ))}
        </ul>
      )}
      <div role="group" aria-label={`قرار ${name}`} style={{ margin: '0 0 12px' }}>{action}</div>
      {sources.length > 0 && (
        <div style={{ overflowX: 'auto', margin: '0 0 8px' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, minWidth: 420 }}>
            <caption style={{ textAlign: 'start', fontWeight: 700, padding: '0 0 6px' }}>الأدلة ({sources.length})</caption>
            <thead><tr>{['النوع', 'الشركة', 'حالة العمل', 'التاريخ', 'الورقة', 'الصف'].map((h) => <th key={h} scope="col" style={head}>{h}</th>)}</tr></thead>
            <tbody>
              {sources.map((x, i) => (
                <tr key={i}>
                  <th scope="row" style={{ ...cell, fontWeight: 700 }}>{x.source.replace(' (للعرض فقط)', '')}</th>
                  <td style={cell}>{x.account_text && x.account_text !== '-' ? x.account_text : '-'}</td>
                  <td style={cell}>{x.detail || (x.months ? `الأشهر ${x.months}` : '-')}</td>
                  <td style={cell}>{x.imported_at || '-'}</td>
                  <td style={cell}>{x.sheet_name || '-'}</td>
                  <td style={cell}>{x.row_text || '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <details>
        <summary style={{ cursor: 'pointer', fontWeight: 700, fontSize: 13, padding: '6px 0' }}>التفاصيل</summary>
        {res && res.evidence.length > 0 && (
          <>
            <h5 style={{ margin: '8px 0 4px', fontSize: 13 }}>سبب حالة العمل</h5>
            <ul style={{ margin: 0, paddingInlineStart: 18, lineHeight: 1.7, fontSize: 13 }}>{res.evidence.map((e, i) => <li key={i}>{e}</li>)}</ul>
          </>
        )}
        {sources.length > 0 && (
          <>
            <h5 style={{ margin: '8px 0 4px', fontSize: 13 }}>الملفات</h5>
            <ul style={{ margin: 0, paddingInlineStart: 18, lineHeight: 1.7, fontSize: 13 }}>
              {sources.filter((x) => x.file_name || x.sheet_name).map((x, i) => <li key={i}>{x.source.replace(' (للعرض فقط)', '')}، {x.account_text || '-'}: {x.file_name || 'بدون ملف'}{x.sheet_name ? `، الورقة ${x.sheet_name}` : ''}{x.months ? `، الأشهر ${x.months}` : ''}</li>)}
            </ul>
          </>
        )}
      </details>
    </article>
  );
}
