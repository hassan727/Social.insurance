'use client';

import type { ReactNode } from 'react';

/**
 * Shared report blocks for the import pages: summary cards, a per-sheet table
 * (cards on narrow screens) and a titled note list. Real table semantics
 * (caption, column headers, row headers) so a screen reader announces each
 * number with its sheet and category. Every state is written in words, never
 * by color alone.
 */

export type Tone = 'success' | 'primary' | 'warn' | 'danger' | 'muted';
const TONE_COLOR: Record<Tone, string> = {
  success: 'var(--success)', primary: 'var(--primary)', warn: 'var(--warn)', danger: 'var(--danger)', muted: 'var(--ink-2)',
};

export const IMPORT_REPORT_CSS = `
.ir-cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:14px;list-style:none;margin:0 0 28px;padding:0}
.ir-card{background:var(--surface);border:1px solid var(--border);border-radius:14px;padding:16px 18px;border-inline-start-width:5px}
.ir-card-value{display:block;font-size:30px;font-weight:900;line-height:1.1;margin-bottom:6px;letter-spacing:-.02em}
.ir-card-label{display:block;font-size:14px;font-weight:700;color:var(--ink-1)}
.ir-card-hint{display:block;font-size:12px;color:var(--ink-3);margin-top:4px;line-height:1.5}
.ir-card-li{padding:0}
.ir-card-btn{all:unset;box-sizing:border-box;display:block;width:100%;padding:16px 18px;cursor:pointer;border-radius:12px}
.ir-card-btn:hover{background:var(--surface-2)}
.ir-card-btn:focus-visible{outline:3px solid var(--primary);outline-offset:2px}
.ir-card-btn[aria-pressed=true]{background:var(--bg)}
.ir-card-cta{display:block;margin-top:8px;font-size:12px;font-weight:800;color:var(--primary)}
.ir-h{font-size:17px;font-weight:800;color:var(--ink-0);margin:0 0 12px}
.ir-table-wrap{overflow-x:auto;border:1px solid var(--border);border-radius:14px;background:var(--surface)}
.ir-table{width:100%;border-collapse:collapse;font-size:14px;min-width:760px}
.ir-table caption{text-align:start;font-size:13px;color:var(--ink-3);padding:10px 14px}
.ir-table th,.ir-table td{padding:12px 14px;text-align:center;border-bottom:1px solid var(--border);white-space:nowrap;color:var(--ink-1)}
.ir-table thead th{background:var(--text-on-dark);font-weight:800;color:var(--ink-0);font-size:13px;white-space:normal;vertical-align:bottom}
.ir-table tbody th{text-align:start;font-weight:800;color:var(--ink-0);white-space:normal}
.ir-table tbody tr:nth-child(even){background:var(--surface-2)}
.ir-table tfoot th,.ir-table tfoot td{background:var(--bg);font-weight:900;border-bottom:none;color:var(--ink-0)}
.ir-table tfoot th{text-align:start}
.ir-num-zero{color:var(--ink-4)!important;font-weight:500}
.ir-sheet-cards{display:none;list-style:none;margin:0;padding:0;gap:12px}
.ir-sheet-card{background:var(--surface);border:1px solid var(--border);border-radius:14px;padding:14px 16px}
.ir-sheet-card h4{margin:0 0 10px;font-size:15px;font-weight:800;color:var(--ink-0)}
.ir-sheet-card dl{margin:0;display:grid;grid-template-columns:1fr auto;gap:8px 14px}
.ir-sheet-card dt{font-size:13px;color:var(--ink-2)}
.ir-sheet-card dd{margin:0;font-weight:800;font-size:14px;color:var(--ink-0);text-align:end}
.ir-notes{margin-top:24px;border-radius:14px;padding:14px 18px;background:var(--surface);border:1px solid var(--border);border-inline-start-width:5px}
.ir-notes ul{margin:8px 0 0;padding:0 18px;line-height:1.9;font-size:13px;color:var(--ink-1)}
.ir-issue-list{list-style:none;margin:8px 0 0;padding:0;display:flex;flex-direction:column;gap:8px}
.ir-issue{border:1px solid var(--border);border-radius:12px;background:var(--surface);padding:0}
.ir-issue>summary{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 14px;cursor:pointer;list-style:none;font-size:14px;font-weight:800;color:var(--ink-0)}
.ir-issue>summary::-webkit-details-marker{display:none}
.ir-issue>summary:focus-visible{outline:3px solid var(--primary);outline-offset:2px;border-radius:12px}
.ir-issue-count{font-size:13px;font-weight:900;color:var(--ink-2);white-space:nowrap;background:var(--bg);border-radius:999px;padding:3px 12px}
.ir-issue-samples{margin:0;padding:0 34px 12px 18px;font-size:12px;color:var(--ink-2);line-height:1.9}
.ir-issue-more{margin:0;padding:0 18px 12px;font-size:12px;color:var(--ink-3)}
@media (max-width:760px){
  .ir-table-wrap{display:none}
  .ir-sheet-cards{display:grid}
  .ir-cards{grid-template-columns:repeat(2,1fr);gap:10px}
  .ir-card-value{font-size:26px}
}
`;

export interface CardItem { label: string; value: number | string; tone: Tone; hint?: string; key?: string }

export interface IssueGroupView {
  kind: string; label: string; severity: 'blocking' | 'review' | 'cosmetic';
  count: number; firstRow: number | null; lastRow: number | null; samples: string[];
}

/** One line per kind of problem, with how many rows and which rows; the detail
 *  opens on demand. The same fact repeated is noise (Hassan, 2026-12-19). */
export function IssueGroups({ groups, title, tone = 'warn', hint }: { groups: IssueGroupView[]; title: string; tone?: Tone; hint?: string }) {
  if (!groups.length) return null;
  const span = (g: IssueGroupView) => {
    if (g.firstRow !== null && g.lastRow !== null && g.firstRow !== g.lastRow) return `${g.count} صف (${g.firstRow}–${g.lastRow})`;
    if (g.firstRow !== null) return `${g.count} صف (${g.firstRow})`;
    return `${g.count} ${g.count === 1 ? 'حالة' : 'حالة'}`;
  };
  return (
    <section className="ir-notes" style={{ borderInlineStartColor: TONE_COLOR[tone] }}>
      <h3 className="ir-h">{title}</h3>
      {hint && <p style={{ margin: '0 0 6px', fontSize: 12, color: 'var(--ink-3)' }}>{hint}</p>}
      <ul className="ir-issue-list">
        {groups.map((g) => (
          <li key={`${g.kind}_${g.label}`} className="ir-issue">
            <details>
              <summary>
                <span>{g.label}</span>
                <span className="ir-issue-count">{span(g)}</span>
              </summary>
              <ul className="ir-issue-samples">
                {g.samples.map((s, i) => <li key={i}>{s}</li>)}
              </ul>
              {g.count > g.samples.length && (
                <p className="ir-issue-more">… و{g.count - g.samples.length} حالة أخرى بنفس السبب — كلها في قائمة المراجعة</p>
              )}
            </details>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function StatCards({ label, items, onSelect, selectedKey }: { label: string; items: CardItem[]; onSelect?: (key: string) => void; selectedKey?: string | null }) {
  return (
    <>
      <style>{IMPORT_REPORT_CSS}</style>
      <ul className="ir-cards" aria-label={label}>
        {items.map((c) => {
          const valueText = typeof c.value === 'number' ? c.value.toLocaleString('en-US') : c.value;
          const body = (
            <>
              <span className="ir-card-value" style={{ color: TONE_COLOR[c.tone] }}>{valueText}</span>
              <span className="ir-card-label">{c.label}</span>
              {c.hint && <span className="ir-card-hint">{c.hint}</span>}
            </>
          );
          const style = { borderInlineStartColor: TONE_COLOR[c.tone] } as const;
          const clickable = !!onSelect && !!c.key && c.value !== 0;
          if (!clickable) return <li key={c.label} className="ir-card" style={style}>{body}</li>;
          const selected = selectedKey === c.key;
          return (
            <li key={c.label} className="ir-card ir-card-li" style={style}>
              <button
                type="button"
                className="ir-card-btn"
                aria-pressed={selected}
                aria-label={`${c.label}: ${valueText}. ${selected ? 'مفتوح، الصفوف معروضة بالأسفل' : 'اضغط لعرض الصفوف'}`}
                onClick={() => onSelect!(c.key!)}
              >
                {body}
                <span className="ir-card-cta">{selected ? 'الصفوف معروضة بالأسفل' : 'عرض الصفوف'}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}

export interface Column { key: string; label: string }
export interface SheetRow { name: string; values: Record<string, number | string>; note?: string }

const fmt = (v: number | string | undefined) => (typeof v === 'number' ? v.toLocaleString('en-US') : v ?? '');

export function SheetTable({ title, caption, nameHeader, columns, rows, totals }: {
  title: string; caption: string; nameHeader: string; columns: Column[]; rows: SheetRow[]; totals?: Record<string, number | string>;
}) {
  return (
    <section aria-label={title}>
      <style>{IMPORT_REPORT_CSS}</style>
      <h3 className="ir-h">{title}</h3>
      <div className="ir-table-wrap">
        <table className="ir-table">
          <caption>{caption}</caption>
          <thead>
            <tr>
              <th scope="col" style={{ textAlign: 'start' }}>{nameHeader}</th>
              {columns.map((c) => <th key={c.key} scope="col">{c.label}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.name}>
                <th scope="row">{r.name}{r.note ? <span style={{ display: 'block', fontSize: 12, fontWeight: 500, color: 'var(--ink-3)' }}>{r.note}</span> : null}</th>
                {columns.map((c) => {
                  const v = r.values[c.key];
                  return <td key={c.key} className={v === 0 ? 'ir-num-zero' : undefined}>{fmt(v)}</td>;
                })}
              </tr>
            ))}
          </tbody>
          {totals && (
            <tfoot>
              <tr>
                <th scope="row">الإجمالي</th>
                {columns.map((c) => <td key={c.key}>{fmt(totals[c.key])}</td>)}
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      <ul className="ir-sheet-cards" aria-label={title}>
        {rows.map((r) => (
          <li key={r.name} className="ir-sheet-card">
            <h4>{r.name}</h4>
            {r.note && <p style={{ fontSize: 12, color: 'var(--ink-3)', margin: '0 0 8px' }}>{r.note}</p>}
            <dl>
              {columns.map((c) => (
                <div key={c.key} style={{ display: 'contents' }}>
                  <dt>{c.label}</dt>
                  <dd>{fmt(r.values[c.key])}</dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function NoteList({ title, tone, items }: { title: string; tone: Tone; items: ReactNode[] }) {
  if (items.length === 0) return null;
  return (
    <section className="ir-notes" aria-label={title} style={{ borderInlineStartColor: TONE_COLOR[tone] }}>
      <style>{IMPORT_REPORT_CSS}</style>
      <h3 className="ir-h" style={{ color: TONE_COLOR[tone], margin: 0 }}>{title} ({items.length})</h3>
      <ul>
        {items.map((it, i) => <li key={i}>{it}</li>)}
      </ul>
    </section>
  );
}
