'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import CopyValue from '@/components/CopyValue';
import { IMPORT_REPORT_CSS } from '@/components/ImportReport';

export interface DetailRow {
  category: string; sheet: string; row_number: number; code: string; name: string; nid_raw: string; reason: string;
  nid?: string; employee_id: string | null; existing_account: string | null; import_account: string | null;
  resolution?: { status: string; suggested_account_id: number | null; suggested_account_text: string | null; evidence: string[]; approvable: boolean; candidate_accounts: number[]; candidate_texts: Record<string, string>; master_employee_id: string | null; master_account_id: number | null; master_company_text: string | null; flags?: { kind: string; text: string }[]; sources: { source: string; account_id: number | null; account_text?: string; file_name: string | null; sheet_name: string | null; months: string | null; imported_at: string | null; detail: string | null; row_text?: string | null }[] } | null;
}

/**
 * The rows behind one preview card. Read-only list: nothing here writes.
 * Row actions are supplied by the page (links and the existing confirm flows).
 */
export default function ImportRowsPanel({ title, categoryKey, fetchRows, renderAction, emptyActionText, extraColumns, toolbar, statusOptions, renderCard }: {
  title: string;
  categoryKey: string;
  fetchRows: (sheet: string | null, offset: number, status: string | null) => Promise<{ rows: DetailRow[]; total: number; sheets: Record<string, number> }>;
  renderAction: (row: DetailRow) => ReactNode;
  emptyActionText: string;
  extraColumns?: { header: string; render: (r: DetailRow) => ReactNode }[];
  toolbar?: ReactNode;
  statusOptions?: { value: string; label: string }[];
  /** When given, rows are shown as cards (one per person) instead of the table. */
  renderCard?: (row: DetailRow, action: ReactNode) => ReactNode;
}) {
  const [sheet, setSheet] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [rows, setRows] = useState<DetailRow[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [sheets, setSheets] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const headRef = useRef<HTMLHeadingElement>(null);

  const load = async (sh: string | null, offset: number, st: string | null = status) => {
    setLoading(true); setErr(null);
    try {
      const r = await fetchRows(sh, offset, st);
      setRows((prev) => (offset === 0 ? r.rows : [...prev, ...r.rows]));
      setTotal(r.total);
      if (offset === 0) setSheets(r.sheets);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'تعذر تحميل الصفوف');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setSheet(null); setStatus(null); setRows([]); setTotal(null);
    load(null, 0, null);
    headRef.current?.focus();
    headRef.current?.scrollIntoView({ block: 'start' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [categoryKey]);

  const cols = ['الورقة', 'رقم الصف', 'الرقم الوظيفي', 'الاسم', 'الرقم القومي كما في الملف', 'السبب', ...(extraColumns || []).map((c) => c.header), 'إجراء'];
  const action = (r: DetailRow) => renderAction(r) ?? <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>{emptyActionText}</span>;
  const nidCell = (v: string, who = '') => v ? <CopyValue value={v} label={`الرقم القومي${who ? ' لـ ' + who : ''}`} /> : <span>لا توجد قيمة مسجلة</span>;
  const codeCell = (v: string, who = '') => v ? <CopyValue value={v} label={`الرقم الوظيفي${who ? ' لـ ' + who : ''}`} /> : <span>-</span>;

  return (
    <section aria-label={`الصفوف: ${title}`} style={{ margin: '8px 0 28px' }}>
      <style>{IMPORT_REPORT_CSS}</style>
      <h3 ref={headRef} tabIndex={-1} className="ir-h" style={{ outline: 'none' }}>
        الصفوف: {title}{total !== null ? ` (${total.toLocaleString('en-US')})` : ''}
      </h3>
      <p style={{ fontSize: 13, color: 'var(--ink-3)', margin: '0 0 12px', lineHeight: 1.7 }}>
        للعرض فقط. لا يتم تغيير أي بيانات من هذه القائمة. أي تعديل يتم من صفحة الموظف أو من نافذة التأكيد، ويطلب اسم المُراجع والسبب.
      </p>
      {toolbar}
      {statusOptions && (
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 14, fontWeight: 700, color: 'var(--ink-1)', marginBottom: 14, marginInlineEnd: 18 }}>
          تصفية حسب حالة الدليل
          <select value={status ?? ''} onChange={(e) => { const v = e.target.value || null; setStatus(v); load(sheet, 0, v); }} style={{ padding: '8px 10px', borderRadius: 10, border: '1px solid var(--border-2)', background: 'var(--surface)', color: 'var(--ink-1)', fontSize: 14 }}>
            <option value="">كل الحالات</option>
            {statusOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </label>
      )}
      <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 14, fontWeight: 700, color: 'var(--ink-1)', marginBottom: 14 }}>
        تصفية حسب الورقة
        <select
          value={sheet ?? ''}
          onChange={(e) => { const v = e.target.value || null; setSheet(v); load(v, 0, status); }}
          style={{ padding: '8px 10px', borderRadius: 10, border: '1px solid var(--border-2)', background: 'var(--surface)', color: 'var(--ink-1)', fontSize: 14 }}
        >
          <option value="">كل الأوراق</option>
          {Object.entries(sheets).map(([n, c]) => <option key={n} value={n}>{n} ({c.toLocaleString('en-US')})</option>)}
        </select>
      </label>

      <div role="status" aria-live="polite" style={{ fontSize: 14, color: 'var(--ink-2)', margin: '0 0 10px' }}>
        {loading ? 'جارٍ تحميل الصفوف...' : total !== null ? `معروض ${rows.length.toLocaleString('en-US')} من ${total.toLocaleString('en-US')}` : ''}
      </div>
      {err && <p role="alert" style={{ color: 'var(--danger)', fontWeight: 700 }}>{err}</p>}

      {rows.length > 0 && renderCard && (
        <ul aria-label={`بطاقات ${title}`} style={{ listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: 12 }}>
          {rows.map((r) => <li key={`${r.sheet}-${r.row_number}`}>{renderCard(r, action(r))}</li>)}
        </ul>
      )}
      {rows.length > 0 && !renderCard && (
        <>
          <div className="ir-table-wrap">
            <table className="ir-table" style={{ minWidth: 1100 }}>
              <caption>صفوف التصنيف {title}. كل صف فيه الورقة ورقم الصف والرقم الوظيفي والاسم والرقم القومي والسبب.</caption>
              <thead><tr>{cols.map((c) => <th key={c} scope="col">{c}</th>)}</tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={`${r.sheet}-${r.row_number}`}>
                    <th scope="row">{r.sheet}</th>
                    <td>{r.row_number}</td>
                    <td>{codeCell(r.code, r.name)}</td>
                    <td style={{ whiteSpace: 'normal', textAlign: 'start' }}>{r.name || '-'}</td>
                    <td>{nidCell(r.nid_raw, r.name)}</td>
                    <td style={{ whiteSpace: 'normal', textAlign: 'start' }}>{r.reason}</td>
                    {(extraColumns || []).map((c) => <td key={c.header} style={{ whiteSpace: 'normal', textAlign: 'start' }}>{c.render(r)}</td>)}
                    <td style={{ whiteSpace: 'normal', textAlign: 'start' }}>{action(r)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="ir-sheet-cards" aria-label={`صفوف ${title}`}>
            {rows.map((r) => (
              <li key={`${r.sheet}-${r.row_number}`} className="ir-sheet-card">
                <h4>{r.name || 'بدون اسم'}</h4>
                <dl>
                  <dt>الورقة</dt><dd>{r.sheet}</dd>
                  <dt>رقم الصف</dt><dd>{r.row_number}</dd>
                  <dt>الرقم الوظيفي</dt><dd>{codeCell(r.code, r.name)}</dd>
                  <dt>الرقم القومي</dt><dd>{nidCell(r.nid_raw, r.name)}</dd>
                </dl>
                <p style={{ fontSize: 13, color: 'var(--ink-1)', margin: '10px 0 8px', lineHeight: 1.6 }}><strong>السبب:</strong> {r.reason}</p>
                {(extraColumns || []).map((c) => <div key={c.header} style={{ fontSize: 13, margin: '0 0 8px' }}><strong>{c.header}:</strong> {c.render(r)}</div>)}
                <div>{action(r)}</div>
              </li>
            ))}
          </ul>
        </>
      )}
      {!loading && total === 0 && <p style={{ color: 'var(--ink-2)' }}>لا توجد صفوف في هذا التصنيف.</p>}
      {total !== null && rows.length < total && (
        <button type="button" disabled={loading} onClick={() => load(sheet, rows.length)} className="btn-primary" style={{ marginTop: 14, padding: '10px 20px', borderRadius: 10, fontWeight: 700 }}>
          عرض المزيد ({(total - rows.length).toLocaleString('en-US')} متبقي)
        </button>
      )}
    </section>
  );
}
