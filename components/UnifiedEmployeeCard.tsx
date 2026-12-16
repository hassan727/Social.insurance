'use client';

import React, { useState } from 'react';
import {
  Briefcase, FolderCheck, HeartPulse, Landmark, CreditCard,
  ShieldAlert, ShieldCheck, FileText, CheckCircle2, Copy, AlertTriangle,
  User, Clock, Phone, MapPin, FileCheck, Calendar, Sparkles, Building2, HelpCircle
} from 'lucide-react';
import { resignationChipLabel, resignationDateOf } from '@/lib/sheetDates';
import { EMPTY_VALUE, emptyOr } from '@/lib/uiText';
import { statusWordOf } from '@/lib/employeeState';
import { sheetDateTextOf } from '@/lib/sheetCellText';
import { WARAD_COLUMNS, waradDisplayValue, recordedS1Value } from '@/lib/waradColumns';
import { formatEgp } from '@/lib/money';
import { dmy, dmyOrEmpty } from '@/lib/dates';
import PhoneLines from '@/components/PhoneLines';
import FieldSourceLine from '@/components/FieldSourceLine';
import FieldEditorPanel from '@/components/FieldEditorPanel';
import type { EmployeeDetailsResult } from '@/lib/lookupService';

interface Props {
  details: EmployeeDetailsResult;
  onSwitchToTimeline?: () => void;
}

function CopyableBadge({ label, value, mono = false, accent, source, hint }: { label: string; value?: unknown; mono?: boolean; accent?: string; source?: { source_sheet?: string | null; is_manual?: boolean; has_disagreement?: boolean } | null; hint?: string | null }) {
  const text = value != null ? String(value).trim() : '';
  const str = text === '—' ? '' : text;
  // One placeholder for a field the sheets record nothing for (Hassan, 2026-12-16).
  const empty = EMPTY_VALUE;
  const [copied, setCopied] = useState(false);

  return (
    <div
      style={{
        padding: '12px 14px',
        borderRadius: 14,
        background: 'var(--ink-wash-2)',
        border: '1px solid var(--ink-wash-5)',
        position: 'relative',
        transition: 'all 0.2s ease',
      }}
      className="glass-card-hover"
    >
      <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--ink-4)', marginBottom: 4 }}>{label}</div>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
        <span
          className={mono ? 'font-mono-pro' : ''}
          style={{ fontSize: 13, fontWeight: 800, color: str ? (accent || 'var(--ink-0)') : 'var(--ink-3)', wordBreak: 'break-all' }}
        >
          {str || empty}
        </span>
        {str && (
          <button
            type="button"
            onClick={() => {
              navigator.clipboard.writeText(str);
              setCopied(true);
              setTimeout(() => setCopied(false), 1800);
            }}
            style={{
              background: copied ? 'var(--success-wash-2)' : 'var(--ink-wash-4)',
              border: 'none',
              borderRadius: 6,
              padding: 4,
              cursor: 'pointer',
              color: copied ? 'var(--success)' : 'var(--ink-4)',
              display: 'flex',
            }}
            title="نسخ"
            aria-label={`نسخ ${label} ${str}`}
          >
            {copied ? <CheckCircle2 style={{ width: 13, height: 13 }} /> : <Copy style={{ width: 13, height: 13 }} />}
          </button>
        )}
      </div>
      {/* An empty value has no source to name: the empty state is the message. */}
      <FieldSourceLine source={str ? source : null} />
      {/* Which number comes first in a date cell, in the sheet's own format. Only
          when the sheet says; a cell whose format is unknown prints nothing. */}
      {str && hint ? <div style={{ fontSize: 9.5, color: 'var(--ink-4)', marginTop: 2, letterSpacing: 0.2 }}>{hint}</div> : null}
      {source?.has_disagreement && label === 'رقم الهاتف' && (
        <div style={{ color: 'var(--warn)', marginTop: 3, fontSize: 11 }}>أرقام الهاتف مختلفة بين Database وNew</div>
      )}
    </div>
  );
}

/**
 * A stored calendar day, said in words: «٣ ديسمبر ٢٠٢٦».
 *
 * Hassan, 2026-12-16: under a real date cell the card prints a small line with the
 * day written out, so a reader who cannot tell «12/3/2026» from the third of
 * December does not have to guess. The value above it is never changed — the line
 * restates the day the database holds, it does not reformat the sheet's text.
 *
 * It is printed only when the sheet's own text and the stored day are the same day
 * under one of the two orders the sheets use. When they disagree (a cell carrying a
 * time of day can land on a different day), nothing is printed: a line that
 * contradicts the value above it would be worse than no line.
 */
const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const AR_MONTHS = [
  'يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو',
  'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر',
] as const;
const ISO_DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

const toArabicDigits = (s: string): string => s.replace(/[0-9]/g, (d) => AR_DIGITS[Number(d)]);

/** A strict calendar day (yyyy-mm-dd), or null. Nothing else counts as a stored date. */
function isoDayOf(value: unknown): string | null {
  const m = ISO_DAY_RE.exec(String(value ?? '').trim());
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const probe = new Date(Date.UTC(y, mo - 1, d));
  if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== mo - 1 || probe.getUTCDate() !== d) return null;
  return `${m[1]}-${m[2]}-${m[3]}`;
}

/** «٣ ديسمبر ٢٠٢٦» from a stored day. Empty when the value is not a day. */
function dateInWords(value: unknown): string {
  const iso = isoDayOf(value);
  if (!iso) return '';
  const [y, m, d] = iso.split('-');
  return `${toArabicDigits(String(Number(d)))} ${AR_MONTHS[Number(m) - 1]} ${toArabicDigits(y)}`;
}

const TIMESTAMP_RE = /^(\d{4})-(\d{2})-(\d{2})[T ]\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?(Z|[+-]\d{2}:?\d{2})?$/;

/**
 * The day a stored value holds, whether the import wrote a plain day (2026-12-03)
 * or a timestamp. A timestamp with a zone is read as the day it falls on in Cairo,
 * the sheets' own timezone — the same day the import itself wrote. A timestamp
 * without a zone keeps the day it spells. Anything else has no day.
 *
 * A timestamp's day can be the wrong side of midnight, so a day read this way still
 * has to be spelled by the sheet's own text before any line is printed (Hassan,
 * 2026-12-16): a missing line, never a wrong one.
 */
function dayOfStoredValue(value: unknown): string | null {
  const plain = isoDayOf(value);
  if (plain) return plain;
  const text = String(value ?? '').trim();
  const m = TIMESTAMP_RE.exec(text);
  if (!m) return null;
  if (!m[4]) return isoDayOf(text.slice(0, 10));
  const at = new Date(text);
  if (Number.isNaN(at.getTime())) return null;
  const cairo = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Cairo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(at);
  return isoDayOf(cairo);
}

/**
 * Whether the sheet's own text spells this stored day, under either order the
 * sheets use. True only when the text and the day are the same day, so the words
 * line can never contradict the value printed above it.
 */
function textSpellsDay(isoDay: unknown, sheetText: unknown): boolean {
  const iso = isoDayOf(isoDay);
  if (!iso) return false;
  const [, m, d] = iso.split('-').map(Number);
  const year = Number(iso.slice(0, 4));
  // the day part only: a text that carries a time still spells its day
  const dayPart = String(sheetText ?? '').trim().split(/[\sT]/)[0] ?? '';
  const parts = dayPart.split(/[/.-]/).map((p) => Number(p));
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return false;
  const [a, b, c] = parts;
  const yearSaid = c === year || (c < 100 && c === year % 100);
  // yyyy-mm-dd written as text: the year is first, so the order is already settled
  if (a === year && parts[1] === m && parts[2] === d) return true;
  if (!yearSaid) return false;
  return (a === m && b === d) || (a === d && b === m);
}

export default function UnifiedEmployeeCard({ details, onSwitchToTimeline }: Props) {
  const u = details.unifiedProfile;
  const arch = u?.archives;
  const med = u?.medical;
  const bank = u?.bank;
  const deds = u?.deductions || [];
  const discs = u?.discrepancies || [];
  const reqs = u?.requests || [];
  const workIns = u?.workInsurance;
  /** his own row in أرقام وارد التأمين, from his account only */
  const waradRow = details.warad_row || null;
  /** the same row as the exact copy of the tab spells it (the sheet's own text) */
  const waradCells = details.warad_cells || {};
  /**
   * One cell of his warad row, as the sheet writes it (Hassan, 2026-12-16):
   * the exact copy of the tab first — the importer stores a date as a calendar
   * day, so «12/3/2026» only survives there — then the row's own raw_data, then
   * the stored column. Nothing is converted on the way out.
   */
  const waradCell = (col: (typeof WARAD_COLUMNS)[number]) => waradDisplayValue(waradRow, waradCells, col);
  /**
   * The line under a date cell: the stored day in words, and only when the sheet's
   * own text spells that same day. A text cell, or a cell whose text and stored day
   * disagree, prints nothing (Hassan, 2026-12-16).
   */
  /**
   * The stored day for a cell: the column first, then the same header inside the
   * row the import kept. Both are values the import wrote; neither is a guess.
   */
  const storedDayOf = (key: string, headers: readonly string[]): unknown => {
    const row = (waradRow ?? null) as Record<string, unknown> | null;
    const direct = row?.[key];
    if (dayOfStoredValue(direct)) return direct;
    const raw = (row?.raw_data ?? null) as Record<string, unknown> | null;
    for (const h of headers) {
      const v = raw?.[h];
      if (dayOfStoredValue(v)) return v;
    }
    return direct;
  };
  const dayWords = (col: (typeof WARAD_COLUMNS)[number]): string | null => {
    const day = dayOfStoredValue(storedDayOf(col.key, col.headers ?? [col.label]));
    return day && textSpellsDay(day, waradCell(col)) ? dateInWords(day) : null;
  };
  const soc = u?.socialInsuranceSheet;

  // The source line under a value: the sheet/tab it came from, or «تعديل يدوي».
  // Only what the database recorded is printed; nothing is inferred here
  // (Hassan, 2026-12-15).
  const src = (field: string) => details.field_sources?.[field];
  // Sections whose values come straight from one tab that the field-source layer
  // does not cover yet: Medical, Bank ACC., Deductions and the notes column of
  // Database. The tab IS the source of every value in that section, so the card
  // prints it under the value — a real tab name, never an invented one, and never
  // the word «الماستر».
  const TAB_SOURCE = {
    medical: { source_sheet: 'Medical' },
    bank: { source_sheet: 'Bank ACC.' },
    deductions: { source_sheet: 'Deductions' },
    database: { source_sheet: 'Database' },
    workInsurance: { source_sheet: 'شغل تامينات' },
    warad: { source_sheet: 'ارقام وارد التامين' },
  } as const;
  /**
   * The value a badge must print for a field the source layer knows: the EFFECTIVE
   * value (manual edit > master > sheet), never the imported one. A manual edit used
   * to show the imported value under a «تعديل يدوي» line because the badge read the
   * unified profile instead (2026-12-15). Falls back only when the layer has no value.
   */
  const eff = (field: string, fallback?: unknown) => {
    const evidence = src(field);
    return evidence ? evidence.effective_value : fallback;
  };
  /** A money value, or null when there is no number — the badge then prints «--». */
  const money = (v: unknown) => {
    const out = formatEgp(v);
    return out === '—' ? null : out;
  };
  /**
   * س١ as recorded: the value-source layer when it has one, otherwise his own row
   * in أرقام وارد التأمين — the sheet's text exactly. It printed «--» while the
   * warad row carried the date (Hassan, 2026-12-16).
   */
  const waradS1Text = (() => {
    for (const h of ['تاريخ بدايه الاشتراك', 'تاريخ بداية الاشتراك']) {
      const v = waradCells[h];
      if (v !== undefined && String(v).trim() !== '') return String(v).trim();
    }
    const raw = (details.warad_row as Record<string, unknown> | null | undefined)?.subscription_start_date;
    return raw === null || raw === undefined ? '' : String(raw).trim();
  })();
  // A hand edit is the user's own correction and wins. After it, the sheet's text
  // comes BEFORE the value-source layer: that layer can carry the same date as a
  // stored calendar day (2026-12-03) while his row in the tab writes 12/3/2026, and
  // Hassan wants the sheet's spelling on screen (2026-12-16).
  const s1Manual = src('insurance_start_date')?.is_manual ? src('insurance_start_date') : null;
  const s1Shown = recordedS1Value({
    manual: s1Manual?.effective_value,
    waradText: waradS1Text,
    stored: dmyOrEmpty(eff('insurance_start_date')),
  });
  const recordedS1 = s1Shown.value;
  /**
   * س١ in words, on the same rule as the nineteen columns: only when a stored day
   * exists and the sheet's own text spells that same day (Hassan, 2026-12-16).
   */
  const s1Words = (() => {
    const stored = storedDayOf('subscription_start_date', ['تاريخ بدايه الاشتراك', 'تاريخ بداية الاشتراك']);
    const day = dayOfStoredValue(stored);
    return textSpellsDay(day, recordedS1) ? dateInWords(day) : null;
  })();

  const s1Source = s1Shown.source === 'manual'
    ? s1Manual
    : s1Shown.source === 'warad'
      ? { source_sheet: 'ارقام وارد التامين' }
      : src('insurance_start_date');
  /**
   * The insurance movement (Hassan, 2026-12-15): which form was actually supplied —
   * س١ (registration) or س٦ (exit) — and when. The decision is employeeReconciliation's;
   * the card only states which form was supplied, or that none was.
   */
  const insRec = (details.resolved as {
    insurance?: { movement?: string | null; sourceLabel?: string | null; sheetStatus?: string | null; source?: string | null };
  } | undefined)?.insurance;
  const insAction = insRec?.movement ? `تم توريد ${insRec.movement}` : EMPTY_VALUE;
  const insSource = insRec?.sourceLabel ? { source_sheet: insRec.sourceLabel } : null;
  const companySource = u?.companySource ? { source_sheet: u.companySource } : null;
  /**
   * «الحالة التأمينية»: the words his own row in أرقام وارد التأمين holds, or the
   * print's, and nothing else (Hassan, 2026-12-16: «وارد التأمينات وبرنت العمالة
   * … هما دول اللي ترجعلهم في مسألة الحالة التأمينية فقط»). A hand edit in the app
   * still wins, because it is the user's own correction. With neither, «--».
   */
  const insStatusManual = src('insurance_status')?.is_manual ? src('insurance_status') : null;
  const insuranceStatusValue = insStatusManual?.effective_value ?? insRec?.sheetStatus ?? eff('insurance_status');
  const insuranceStatusSource = insStatusManual
    ? insStatusManual
    : insRec?.sheetStatus
      ? { source_sheet: insRec.source === 'print' ? 'بيان التأمينات الاجتماعية' : 'ارقام وارد التامين' }
      : src('insurance_status');
  // The computed state, not a field-source value: this badge was reading a registry
  // field that does not exist and printed «--» while the card itself listed his last
  // two payroll months (Hassan, 2026-12-16).
  const payrollActivity = statusWordOf(details.activity?.state);
  const completeness = arch?.completenessScore ?? 0;
  const scoreColor = completeness >= 80 ? 'var(--success)' : completeness >= 50 ? 'var(--warn)' : 'var(--danger)';

  // ── National id: value, state and source in one place ──
  // «صالح» = the digits hold together, not that the id belongs to this employee.
  const nidRes = details.national_id_resolution;
  const nidSource = src('national_id');
  const nidCheck = details.national_id_check;
  const nidAdopted = nidRes && nidRes.basis === 'majority' && nidRes.chosen ? nidRes.chosen : null;
  const nidValue = nidAdopted || eff('national_id', details.identifiers.national_id);
  const nidSheet = nidSource?.source_sheet || 'Database';
  const nidState = (() => {
    if (nidSource?.is_manual) return { text: 'تعديل يدوي', color: 'var(--ink-3)' };
    if (nidAdopted) return { text: 'صالح · تم اعتماد قيمة صالحة من مصدر آخر', color: 'var(--success)' };
    if (nidCheck?.ok) return { text: `صالح · معتمد من ${nidSheet}`, color: 'var(--success)' };
    const stored = String(nidValue || '').trim();
    // A value we can read but that does not hold together: say where it came from.
    if (stored) return { text: `غير صالح · المصدر: ${nidSheet}`, color: 'var(--warn)' };
    // Nothing to show. Two different situations, never mixed: some source holds a
    // failing id (needs review), or every source is empty (nothing recorded).
    if (nidRes && nidRes.failing.length > 0) {
      return { text: 'غير متوفر · لم يتم العثور على رقم قومي صالح في المصادر المتاحة · يتطلب مراجعة البيانات', color: 'var(--warn)' };
    }
    return { text: EMPTY_VALUE, color: 'var(--ink-3)' };
  })();

  const s1 = details.s1_calculation;
  const s6 = details.s6_calculation;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>

      {/* ── 0. Insurance Forms Reference Card (استمارات التأمينات الاجتماعية س1 و س6) ── */}
      <div 
        className="glass-card" 
        style={{ 
          borderRadius: 22, 
          padding: '1.75rem', 
          border: '1.5px solid var(--sky-a35)',
          background: 'var(--surface)',
          boxShadow: '0 12px 40px var(--black-a5)',
          position: 'relative',
          overflow: 'hidden'
        }}
      >
        {/* Top corner glow */}
        <div style={{ position: 'absolute', top: -30, right: -30, width: 140, height: 140, borderRadius: '50%', background: 'transparent', pointerEvents: 'none' }} />

        {/* Header */}
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 18, borderBottom: '1px solid var(--ink-wash-5)', paddingBottom: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <div style={{ width: 44, height: 44, borderRadius: 12, background: 'var(--sky-a18)', border: '1px solid var(--sky-a35)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
              <FileCheck style={{ width: 24, height: 24, color: 'var(--info)' }} />
            </div>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <h3 style={{ fontSize: 18, fontWeight: 900, color: 'var(--ink-0)', margin: 0 }}>
                  بيانات استمارات التأمينات الاجتماعية (س١ وس٦)
                </h3>
              </div>
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <span style={{ fontSize: 11, fontWeight: 800, padding: '4px 10px', borderRadius: 8, background: 'var(--sky-a15)', color: 'var(--info)', border: '1px solid var(--info-a22)' }}>
              س١ (التحاق)
            </span>
            <span style={{ fontSize: 11, fontWeight: 800, padding: '4px 10px', borderRadius: 8, background: 'var(--pink-a15)', color: 'var(--danger)', border: '1px solid var(--pink-a3)' }}>
              س٦ (نهاية خدمة)
            </span>
          </div>
        </div>

        {/* ── Two Hero Calculation Boxes: S1 and S6 ── */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 16, marginBottom: 20 }}>
          
          {/* S1: تاريخ بداية الاشتراك */}
          <div style={{
            borderRadius: 16,
            padding: '16px 18px',
            background: 'var(--sky-a08)',
            border: '1.5px solid var(--sky-a35)',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            gap: 12
          }}>
            <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 }}>
              <div>
                <span style={{ fontSize: 11, fontWeight: 800, color: 'var(--info)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                  س١ · تاريخ بداية الاشتراك
                </span>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, marginTop: 4 }}>
                  <span className="font-mono-pro" style={{ fontSize: 24, fontWeight: 900, color: recordedS1 ? 'var(--info)' : 'var(--warn)' }}>
                    {recordedS1 || EMPTY_VALUE}
                  </span>
                </div>
                <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--ink-3)', marginTop: 2 }}>
                  <FieldSourceLine source={s1Source} />
                  {s1?.calculatedDate ? `تاريخ بداية الاشتراك المحسوب للمراجعة: ${dmy(s1.calculatedDate)}` : null}
                </div>
                {s1Words ? (
                  <div style={{ fontSize: 12, fontWeight: 800, color: 'var(--info)', marginTop: 4 }}>
                    {s1Words}
                  </div>
                ) : null}
                {(details.attendance_overages || []).map((o) => (
                  <div key={`${o.year}-${o.month}`} style={{
                    display: 'inline-block', marginTop: 6, marginInlineEnd: 6, fontSize: 11, fontWeight: 900,
                    padding: '3px 8px', borderRadius: 8, background: 'var(--pink-a15)',
                    color: 'var(--danger)', border: '1px solid var(--pink-a3)'
                  }}>
                    {o.month}/{o.year}: {o.text} — اتحسب شهر كامل
                  </div>
                ))}
              </div>
              {recordedS1 && (
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(recordedS1);
                  }}
                  style={{
                    background: 'var(--sky-a15)',
                    border: '1px solid var(--info-a22)',
                    borderRadius: 8,
                    padding: '6px 10px',
                    cursor: 'pointer',
                    color: 'var(--info)',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 4,
                    fontSize: 11,
                    fontWeight: 700
                  }}
                  title="نسخ تاريخ بداية الاشتراك"
                >
                  <Copy style={{ width: 13, height: 13 }} />
                  <span>نسخ س١</span>
                </button>
              )}
            </div>
          </div>

          {/* S6: تاريخ نهاية الاشتراك */}
          <div style={{
            borderRadius: 16,
            padding: '16px 18px',
            background: 'var(--pink-a08)',
            border: '1.5px solid var(--pink-a35)',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            gap: 12
          }}>
            <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 }}>
              <div>
                <span style={{ fontSize: 11, fontWeight: 800, color: 'var(--danger)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                  س٦ · تاريخ نهاية الاشتراك
                </span>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, marginTop: 4 }}>
                  <span className="font-mono-pro" style={{ fontSize: 24, fontWeight: 900, color: s6?.calculatedDate || details.resignation?.found ? 'var(--danger)' : 'var(--ink-3)' }}>
                    {details.resolved?.s6?.date
                      ? dmy(details.resolved.s6.date)
                      : s6?.calculatedDate
                        ? dmy(s6.calculatedDate)
                        : (details.resignation?.found ? 'استقالة' : EMPTY_VALUE)}
                  </span>
                </div>
              </div>
              {s6?.calculatedDate && (
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(s6.calculatedDate || '');
                  }}
                  style={{
                    background: 'var(--pink-a15)',
                    border: '1px solid var(--pink-a3)',
                    borderRadius: 8,
                    padding: '6px 10px',
                    cursor: 'pointer',
                    color: 'var(--danger)',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 4,
                    fontSize: 11,
                    fontWeight: 700
                  }}
                  title="نسخ تاريخ نهاية الاشتراك"
                >
                  <Copy style={{ width: 13, height: 13 }} />
                  <span>نسخ س٦</span>
                </button>
              )}
            </div>
          </div>

        </div>

        {/* ── Manual editing of every card field, with its source line ── */}
        {details.master_id ? <FieldEditorPanel employeeId={details.master_id} displayedNationalId={nidValue == null ? null : String(nidValue)} /> : null}

        {/* ── All Form 1 & Form 6 Required Fields Grid ── */}
        <div style={{ marginBottom: 12 }}>
          <h4 style={{ fontSize: 13, fontWeight: 800, color: 'var(--ink-1)', margin: '0 0 10px', display: 'flex', alignItems: 'center', gap: 6 }}>
            <Sparkles style={{ width: 14, height: 14, color: 'var(--info)' }} />
            بيانات الموظف للاستمارات
          </h4>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 10 }}>
            <CopyableBadge label="الاسم" value={eff('employee_name', details.identifiers.employee_name)} accent="var(--ink-0)" source={src('employee_name')} />
            <CopyableBadge label="الرقم القومي" value={nidValue} mono accent="var(--info)" source={src('national_id')} />
            {/* One line under the field: the state and where the value came from
                (ChatGPT/Hassan, 2026-12-15). Not a red bar — red is for errors that
                block an action, and this one never blocks anything. */}
            <div style={{ gridColumn: '1 / -1', fontSize: 11, color: nidState.color, display: 'flex', gap: 6, flexWrap: 'wrap' }}
              title="صالح تعني أن شكل الرقم سليم فقط، وليست تأكيدًا أن الرقم يخص هذا الموظف">
              <span>{nidState.text}</span>
            </div>
            <CopyableBadge label="الكود" value={eff('employee_code', details.identifiers.employee_code)} mono accent="var(--primary)" source={src('employee_code')} />
            <CopyableBadge label="الرقم التأميني" value={eff('insurance_number', soc?.insuranceNumber || (details.incomingInsurance.record?.insurance_number as string))} mono accent="var(--success)" source={src('insurance_number')} />
            <CopyableBadge label="الوظيفة الفعلية (بالشركة)" value={eff('current_job_title', u?.jobTitle || (details.incomingInsurance.record?.job_title as string))} source={src('current_job_title')} />
            <CopyableBadge label="الوظيفة في التأمينات" value={eff('insurance_job_title', soc?.insuranceJobTitle || (details.incomingInsurance.record?.insurance_job_title as string))} accent="var(--violet)" source={src('insurance_job_title')} />
            <CopyableBadge label="الأجر التأميني" value={money(eff('insurance_salary', soc?.insuranceSalary))} mono accent="var(--warn)" source={src('insurance_salary')} />
            <CopyableBadge label="الشركة" value={u?.companyAccount || details.incomingInsurance.company_account} mono accent="var(--success)" source={companySource} />
            <CopyableBadge label="تاريخ استلام العمل" value={dmy(String(eff('hire_date', u?.hireDate || (details.incomingInsurance.record?.hire_date as string) || '')))} mono source={src('hire_date')} />
            <CopyableBadge label="المنطقة / الفرع" value={eff('current_region', u?.region || (details.incomingInsurance.record?.region as string))} source={src('current_region')} />
            <CopyableBadge label="الإدارة التابع لها" value={eff('current_department', u?.department || (details.incomingInsurance.record?.department as string))} source={src('current_department')} />
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                          <span style={{ fontSize: 10, color: 'var(--ink-3)' }}>رقم الهاتف</span>
                          <PhoneLines phones={details.phones} fallback={eff('phone_number', u?.phoneNumber) as string} />
                        </div>
            <CopyableBadge label="العنوان" value={eff('address', u?.address)} source={src('address')} />
            <CopyableBadge label="الحالة التأمينية" value={insuranceStatusValue} source={insuranceStatusSource} />
            <CopyableBadge label="حركة الاستمارة (س١/س٦)" value={insAction} accent={insRec?.movement ? 'var(--success)' : 'var(--warn)'} source={insSource} />
            <CopyableBadge label="حالة التوريد" value={eff('supply_status')} source={src('supply_status')} />
            <CopyableBadge label="طريقة التوريد ومكتب التأمينات" value={eff('supply_method', soc?.supplyMethod || (details.incomingInsurance.record?.supply_method as string))} source={src('supply_method')} />
            {(() => {
              // A resignation is printed only when the resignation sheet records
              // one — a date, a last working day or a type — inside his own
              // account. An empty row used to print «استقالة» on a Gas employee
              // because a Modern row carried the same national id (Hassan,
              // 2026-12-16). With nothing recorded the field prints «--».
              const resDate = resignationDateOf(details.resignation?.records);
              const resSheetText = sheetDateTextOf(
                (details.resignation?.records?.[0] ?? null) as { raw_data?: unknown } | null,
                ['تاريخ الاستقاله', 'تاريخ الاستقالة']
              );
              const resRecorded = Boolean(details.resignation?.found);
              const term = (details.incomingInsurance.record?.termination_reason as string) || '';
              const value = resRecorded ? resignationChipLabel(resDate, resSheetText) : term;
              return <CopyableBadge label="سبب انتهاء الخدمة (س٦)" value={value} accent={resRecorded || term ? 'var(--danger)' : undefined} source={resRecorded ? null : src('termination_reason')} />;
            })()}
          </div>
        </div>

        {/* ── تفاصيل المراجعة: the value that was rejected, and why ──
            Kept out of the field itself and out of a permanent bar, never deleted
            from the record (ChatGPT/Hassan, 2026-12-15). */}
        {details.national_id_resolution && (details.national_id_resolution.failing.length > 0 || details.national_id_resolution.conflicts.length > 0) ? (
          <details style={{ marginBottom: 12 }}>
            <summary style={{ cursor: 'pointer', fontSize: 12, fontWeight: 700, color: 'var(--ink-2)' }}>
              تفاصيل المراجعة (الرقم القومي)
            </summary>
            <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11, color: 'var(--ink-2)' }}>
              {details.national_id_resolution.failing.map((f, i) => (
                <div key={'nf' + i}>
                  قيمة مستبعدة: <span className="font-mono-pro">{f.nationalId || '—'}</span> · المصدر: {f.source} · السبب: {f.reason}
                </div>
              ))}
              {details.national_id_resolution.conflicts.map((cf, i) => (
                <div key={'nc' + i}>
                  رقم صالح آخر لنفس الكود: <span className="font-mono-pro">{cf.nationalId}</span> · المصدر: {cf.source}
                </div>
              ))}
            </div>
          </details>
        ) : null}

      </div>

      {/* ── 1. Core Employment Card (Database & New) ── */}
      <div className="glass-card" style={{ borderRadius: 20, padding: '1.5rem', border: '1px solid var(--brand-wash-3)' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16, borderBottom: '1px solid var(--ink-wash-5)', paddingBottom: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div style={{ width: 38, height: 38, borderRadius: 10, background: 'var(--brand-wash-2)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <Briefcase style={{ width: 20, height: 20, color: 'var(--primary)' }} />
            </div>
            <div>
              <h3 style={{ fontSize: 16, fontWeight: 800, color: 'var(--ink-0)', margin: 0 }}>
                البيانات الوظيفية والأساسية
              </h3>
            </div>
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))', gap: 12 }}>
          <CopyableBadge label="الاسم" value={eff('employee_name', u?.employeeName)} source={src('employee_name')} />
          <CopyableBadge label="الكود" value={eff('employee_code', details.identifiers.employee_code)} mono accent="var(--primary)" source={src('employee_code')} />
          <CopyableBadge label="الرقم القومي" value={nidValue} mono accent="var(--info)" source={src('national_id')} />
          <CopyableBadge label="الوظيفة الفعلية" value={eff('current_job_title', u?.jobTitle)} accent="var(--ink-0)" source={src('current_job_title')} />
          <CopyableBadge label="الشركة" value={u?.companyAccount || details.incomingInsurance.company_account} mono accent="var(--success)" source={companySource} />
          <CopyableBadge label="المنطقة / الفرع" value={eff('current_region', u?.region)} source={src('current_region')} />
          <CopyableBadge label="الإدارة" value={eff('current_department', u?.department)} source={src('current_department')} />
          <CopyableBadge label="تاريخ استلام العمل" value={dmyOrEmpty(eff('hire_date', u?.hireDate))} mono source={src('hire_date')} />
          <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
            <span style={{ fontSize: 10, color: 'var(--ink-3)' }}>رقم الهاتف</span>
            <PhoneLines phones={details.phones} fallback={eff('phone_number', u?.phoneNumber) as string} />
          </div>
          <CopyableBadge label="العنوان" value={eff('address', u?.address)} source={src('address')} />
          <CopyableBadge label="الحالة الوظيفية (حسب المرتبات)" value={payrollActivity} source={payrollActivity ? { source_sheet: 'شهور المرتبات' } : undefined} />
          <CopyableBadge label="الملاحظات الإدارية" value={u?.notes} source={TAB_SOURCE.database} />
        </div>
      </div>

      {/* ── 2. Archives & Documents Completeness (Archives) ── */}
      <div className="glass-card" style={{ borderRadius: 20, padding: '1.5rem', border: '1px solid var(--success-a25)' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 16, borderBottom: '1px solid var(--ink-wash-5)', paddingBottom: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div style={{ width: 38, height: 38, borderRadius: 10, background: 'var(--success-wash-2)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <FolderCheck style={{ width: 20, height: 20, color: 'var(--success)' }} />
            </div>
            <div>
              <h3 style={{ fontSize: 16, fontWeight: 800, color: 'var(--ink-0)', margin: 0 }}>
                أرشيف المستندات واكتمال مسوغات التعيين (ورقة الأرشيف)
              </h3>
              <p style={{ fontSize: 11, color: 'var(--ink-4)', margin: '2px 0 0' }}>
                تدقيق العقد، الفيش، الجيش، المؤهل، ونواقص ملف الموظف
              </p>
            </div>
          </div>

          {arch ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <div style={{ textAlign: 'left' }}>
                <div style={{ fontSize: 10, color: 'var(--ink-4)', fontWeight: 700 }}>نسبة اكتمال الملف</div>
                <div className="font-mono-pro" style={{ fontSize: 18, fontWeight: 900, color: scoreColor }}>
                  {completeness}%
                </div>
              </div>
              <span style={{ fontSize: 12, padding: '4px 10px', borderRadius: 8, fontWeight: 800, background: 'var(--ink-wash-4)', color: 'var(--ink-1)' }}>
                {arch.availableCount} موجود · {arch.missingCount} ناقص
              </span>
            </div>
          ) : (
            <span className="badge-slate" style={{ fontSize: 12, padding: '4px 10px', borderRadius: 8 }}>
              بانتظار استيراد ورقة الأرشيف
            </span>
          )}
        </div>

        {/* Progress Bar */}
        {arch && (
          <div style={{ width: '100%', height: 8, background: 'var(--ink-wash-4)', borderRadius: 9999, overflow: 'hidden', marginBottom: 16 }}>
            <div style={{ width: `${completeness}%`, height: '100%', background: scoreColor, borderRadius: 9999, transition: 'width 0.5s ease' }} />
          </div>
        )}

        {/* Grid of 10 Required Documents */}
        {arch ? (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: 10 }}>
            {[
              { label: 'العقد المبرم', val: arch.contract },
              { label: 'صورة البطاقة', val: arch.idCard },
              { label: 'المؤهل الدراسي', val: arch.qualification },
              { label: 'الموقف من التجنيد', val: arch.military },
              { label: 'شهادة الميلاد', val: arch.birthCertificate },
              { label: 'كعب العمل', val: arch.workPermit },
              { label: 'الفيش الجنائي', val: arch.criminalRecord },
              { label: 'الصور الشخصية', val: arch.photos },
              { label: 'شهادة قياس المهارة', val: arch.skillTest },
              { label: 'المسح الضوئي (Scan)', val: arch.scan },
            ].map((doc, idx) => {
              const s = String(doc.val || '').trim().toLowerCase();
              const isPositive = s.includes('يوجد') || s.includes('اصل') || s.includes('أصل') || s.includes('صوره') || s.includes('صورة') || s === 'scan';
              return (
                <div
                  key={idx}
                  style={{
                    padding: '10px 12px',
                    borderRadius: 12,
                    background: isPositive ? 'var(--success-a06)' : 'var(--pink-a06)',
                    border: `1px solid ${isPositive ? 'var(--success-a25)' : 'var(--pink-a3)'}`,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                  }}
                >
                  <div>
                    <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--ink-2)' }}>{doc.label}</div>
                    <div style={{ fontSize: 12, fontWeight: 800, color: isPositive ? 'var(--success)' : 'var(--danger)', marginTop: 2 }}>
                      {emptyOr(doc.val)}
                    </div>
                  </div>
                  <span style={{ fontSize: 16 }}>{isPositive ? '' : ''}</span>
                </div>
              );
            })}
          </div>
        ) : (
          <div style={{ padding: '20px', textAlign: 'center', color: 'var(--ink-4)', fontSize: 13, background: 'var(--ink-wash-1)', borderRadius: 12 }}>
            لم يتم رفع ورقة Archives لهذا الموظف بعد. عند رفع الورقة عبر شاشة «الاستيراد الذكي» ستظهر مسوغات تعيين الموظف هنا تلقائياً.
          </div>
        )}
      </div>

      {/* ── 3. Medical & 111 (Medical) ── */}
      <div className="glass-card" style={{ borderRadius: 20, padding: '1.5rem', border: '1px solid var(--pink-a25)' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16, borderBottom: '1px solid var(--ink-wash-5)', paddingBottom: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div style={{ width: 38, height: 38, borderRadius: 10, background: 'var(--pink-a2)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <HeartPulse style={{ width: 20, height: 20, color: 'var(--pink)' }} />
            </div>
            <div>
              <h3 style={{ fontSize: 16, fontWeight: 800, color: 'var(--ink-0)', margin: 0 }}>
                الكشف الطبي ونماذج 111 والبطاقات العلاجية (ورقة الكشف الطبي)
              </h3>
              <p style={{ fontSize: 11, color: 'var(--ink-4)', margin: '2px 0 0' }}>
                حالة نموذج 111 والتأمين الطبي وإصدار وتجديد البطاقات العلاجية
              </p>
            </div>
          </div>
          {med?.exam111Status && (
            <span style={{
              fontSize: 12, padding: '4px 12px', borderRadius: 8, fontWeight: 800,
              background: med.exam111Status.includes('تم') ? 'var(--success-a18)' : 'var(--pink-a18)',
              color: med.exam111Status.includes('تم') ? 'var(--success)' : 'var(--danger)',
            }}>
              نموذج 111: {med.exam111Status}
            </span>
          )}
        </div>

        {med ? (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 12 }}>
            <CopyableBadge label="نموذج 111" value={med.exam111Status} accent={med.exam111Status?.includes('تم') ? 'var(--success)' : 'var(--danger)'} source={TAB_SOURCE.medical} />
            <CopyableBadge label="البطاقة العلاجية" value={med.medicalCardStatus} accent="var(--info)" source={TAB_SOURCE.medical} />
            <CopyableBadge label="تاريخ الإصدار" value={med.issueDate} mono source={TAB_SOURCE.medical} />
            <CopyableBadge label="تاريخ الاستلام" value={med.receiveDate} mono source={TAB_SOURCE.medical} />
            <CopyableBadge label="التجديد الأول" value={med.renewal1} source={TAB_SOURCE.medical} />
            <CopyableBadge label="التجديد الثاني" value={med.renewal2} source={TAB_SOURCE.medical} />
            <CopyableBadge label="برايفت ميديكال" value={med.privateMedical} source={TAB_SOURCE.medical} />
            <CopyableBadge label="الدفعة" value={med.batch} source={TAB_SOURCE.medical} />
            <CopyableBadge label="تاريخ الإرسال" value={med.sendDate} mono source={TAB_SOURCE.medical} />
          </div>
        ) : (
          <div style={{ padding: '20px', textAlign: 'center', color: 'var(--ink-4)', fontSize: 13, background: 'var(--ink-wash-1)', borderRadius: 12 }}>
            لا توجد بيانات كشف طبي مسجلة في ورقة الكشف الطبي لهذا الموظف بعد.
          </div>
        )}
      </div>

      {/* ── 4. Bank Account & Legal Deductions ── */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: 20 }}>
        {/* Bank Account */}
        <div className="glass-card" style={{ borderRadius: 20, padding: '1.5rem', border: '1px solid var(--info-a08)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 16, borderBottom: '1px solid var(--ink-wash-5)', paddingBottom: 12 }}>
            <div style={{ width: 38, height: 38, borderRadius: 10, background: 'var(--sky-a2)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <Landmark style={{ width: 20, height: 20, color: 'var(--info)' }} />
            </div>
            <div>
              <h3 style={{ fontSize: 15, fontWeight: 800, color: 'var(--ink-0)', margin: 0 }}>
                الحساب البنكي وتحويل الرواتب (ورقة الحساب البنكي)
              </h3>
              <p style={{ fontSize: 11, color: 'var(--ink-4)', margin: '2px 0 0' }}>
                مصرف تحويل الراتب المعتمد
              </p>
            </div>
          </div>

          {bank ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ padding: '12px 14px', borderRadius: 12, background: 'var(--info-a06)', border: '1px solid var(--info-a22)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <div style={{ fontSize: 10, color: 'var(--ink-4)', fontWeight: 700 }}>البنك المعتمد للتحويل</div>
                  <div style={{ fontSize: 16, fontWeight: 900, color: 'var(--info)' }}>{emptyOr(bank.primaryBank)}</div>
                </div>
                <div style={{ textAlign: 'left' }}>
                  <div style={{ fontSize: 10, color: 'var(--ink-4)', fontWeight: 700, marginBottom: 4 }}>رقم الحساب البنكي / الكود</div>
                  <CopyableBadge label="" value={bank.accountNumber} mono accent="var(--ink-0)" source={TAB_SOURCE.bank} />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 8 }}>
                <div style={{ padding: '8px 10px', borderRadius: 10, background: 'var(--ink-wash-2)', border: '1px solid var(--ink-wash-4)' }}>
                  <span style={{ fontSize: 10, color: 'var(--ink-4)' }}>SAIB: </span>
                  <strong className="font-mono-pro" style={{ fontSize: 12, color: bank.saib && bank.saib !== '0' ? 'var(--ink-0)' : 'var(--ink-3)' }}>{emptyOr(bank.saib === '0' ? null : bank.saib)}</strong>
                </div>
                <div style={{ padding: '8px 10px', borderRadius: 10, background: 'var(--ink-wash-2)', border: '1px solid var(--ink-wash-4)' }}>
                  <span style={{ fontSize: 10, color: 'var(--ink-4)' }}>CIB: </span>
                  <strong className="font-mono-pro" style={{ fontSize: 12, color: bank.cib && bank.cib !== '0' ? 'var(--ink-0)' : 'var(--ink-3)' }}>{emptyOr(bank.cib === '0' ? null : bank.cib)}</strong>
                </div>
                <div style={{ padding: '8px 10px', borderRadius: 10, background: 'var(--ink-wash-2)', border: '1px solid var(--ink-wash-4)' }}>
                  <span style={{ fontSize: 10, color: 'var(--ink-4)' }}>ADIB: </span>
                  <strong className="font-mono-pro" style={{ fontSize: 12, color: bank.adib && bank.adib !== '0' ? 'var(--ink-0)' : 'var(--ink-3)' }}>{emptyOr(bank.adib === '0' ? null : bank.adib)}</strong>
                </div>
                <div style={{ padding: '8px 10px', borderRadius: 10, background: 'var(--ink-wash-2)', border: '1px solid var(--ink-wash-4)' }}>
                  <span style={{ fontSize: 10, color: 'var(--ink-4)' }}>DOPAY: </span>
                  <strong className="font-mono-pro" style={{ fontSize: 12, color: bank.dopay && bank.dopay !== '0' ? 'var(--ink-0)' : 'var(--ink-3)' }}>{emptyOr(bank.dopay === '0' ? null : bank.dopay)}</strong>
                </div>
              </div>
              <FieldSourceLine source={TAB_SOURCE.bank} />
            </div>
          ) : (
            <div style={{ padding: '20px', textAlign: 'center', color: 'var(--ink-4)', fontSize: 12, background: 'var(--ink-wash-1)', borderRadius: 12 }}>
              لم يتم تسجيل بيانات حساب بنكي للموظف في ورقة الحساب البنكي
            </div>
          )}
        </div>

        {/* Deductions Card */}
        <div className="glass-card" style={{ borderRadius: 20, padding: '1.5rem', border: '1px solid var(--pink-a25-2)' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16, borderBottom: '1px solid var(--ink-wash-5)', paddingBottom: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <div style={{ width: 38, height: 38, borderRadius: 10, background: 'var(--pink-a2-2)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <CreditCard style={{ width: 20, height: 20, color: 'var(--danger)' }} />
              </div>
              <div>
                <h3 style={{ fontSize: 15, fontWeight: 800, color: 'var(--ink-0)', margin: 0 }}>
                  استقطاعات النفقات والأحكام (ورقة الاستقطاعات)
                </h3>
                <p style={{ fontSize: 11, color: 'var(--ink-4)', margin: '2px 0 0' }}>
                  الاستقطاعات القضائية وأسماء المستفيدين
                </p>
              </div>
            </div>
            <span style={{
              fontSize: 11, padding: '3px 8px', borderRadius: 6, fontWeight: 800,
              background: deds.length > 0 ? 'var(--pink-a2-2)' : 'var(--success-wash)',
              color: deds.length > 0 ? 'var(--danger)' : 'var(--success)',
            }}>
              {deds.length > 0 ? `${deds.length} استقطاع مسجل` : 'لا توجد نفقات'}
            </span>
          </div>

          {deds.length > 0 ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {deds.map((d, i) => (
                <div key={i} style={{ padding: '10px 14px', borderRadius: 12, background: 'var(--pink-a08)', border: '1px solid var(--pink-a3)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 800, color: 'var(--danger)' }}>{emptyOr(d.type)}</div>
                    <div style={{ fontSize: 11, color: 'var(--ink-1)', marginTop: 2 }}>
                      المستفيد: <strong style={{ color: 'var(--ink-0)' }}>{emptyOr(d.beneficiary)}</strong>
                    </div>
                    {d.department && <div style={{ fontSize: 10, color: 'var(--ink-4)' }}>الإدارة: {d.department}</div>}
                  </div>
                  <div className="font-mono-pro" style={{ fontSize: 16, fontWeight: 900, color: 'var(--danger)' }}>
                    {emptyOr(money(d.amount))}
                  </div>
                </div>
              ))}
              <FieldSourceLine source={TAB_SOURCE.deductions} />
            </div>
          ) : (
            <div style={{ padding: '24px 16px', textAlign: 'center', background: 'var(--success-a05)', borderRadius: 12, border: '1px solid var(--success-wash)' }}>
              <CheckCircle2 style={{ width: 28, height: 28, color: 'var(--success)', margin: '0 auto 8px' }} />
              <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--success)' }}>لا توجد استقطاعات أو أحكام مسجلة للموظف</div>
              <div style={{ fontSize: 11, color: 'var(--ink-4)', marginTop: 2 }}>لم يرد اسم الموظف في ورقة الاستقطاعات والنفقات.</div>
            </div>
          )}
        </div>
      </div>

      {/* ── 5. Discrepancies & Compliance Alerts (شيت المنقاضات) ── */}
      <div className="glass-card" style={{ borderRadius: 20, padding: '1.5rem', border: `1px solid ${discs.length > 0 ? 'var(--warn-a35)' : 'var(--success-a25)'}` }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16, borderBottom: '1px solid var(--ink-wash-5)', paddingBottom: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div style={{ width: 38, height: 38, borderRadius: 10, background: discs.length > 0 ? 'var(--warn-a2)' : 'var(--success-wash-2)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <ShieldAlert style={{ width: 20, height: 20, color: discs.length > 0 ? 'var(--warn)' : 'var(--success)' }} />
            </div>
            <div>
              <h3 style={{ fontSize: 16, fontWeight: 800, color: 'var(--ink-0)', margin: 0 }}>
                تدقيق المناقضات والتنبيهات الرقابية (ورقة ورقة المنقاضات)
              </h3>
              <p style={{ fontSize: 11, color: 'var(--ink-4)', margin: '2px 0 0' }}>
                بطاقة النقابة، مؤمن خارج المؤسسة، رخص القيادة والملاحظات
              </p>
            </div>
          </div>
          <span style={{
            fontSize: 12, padding: '4px 12px', borderRadius: 8, fontWeight: 800,
            background: discs.length > 0 ? 'var(--warn-a2)' : 'var(--success-wash)',
            color: discs.length > 0 ? 'var(--warn)' : 'var(--success)',
          }}>
            {discs.length > 0 ? `${discs.length} تنبيه مسجل` : 'لا توجد تنبيهات'}
          </span>
        </div>

        {discs.length > 0 ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {discs.map((dc, i) => (
              <div key={i} style={{ padding: '12px 16px', borderRadius: 12, background: 'var(--warn-a08)', border: '1px solid var(--warn-a3-3)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                <div>
                  <div style={{ fontSize: 13, fontWeight: 800, color: 'var(--warn)' }}>{emptyOr(dc.note)}</div>
                  <div style={{ display: 'flex', gap: 12, fontSize: 11, color: 'var(--ink-2)', marginTop: 4 }}>
                    {dc.actualSite && <span>الموقع: <strong>{dc.actualSite}</strong></span>}
                    {dc.region && <span>المنطقة: <strong>{dc.region}</strong></span>}
                    {dc.hireDate && <span>تاريخ العمل: <strong className="font-mono-pro">{dc.hireDate}</strong></span>}
                  </div>
                </div>
                <span className="badge-amber" style={{ fontSize: 11, padding: '3px 8px', borderRadius: 6, fontWeight: 800 }}>
                  يحتاج تسوية
                </span>
              </div>
            ))}
          </div>
        ) : (
          <div style={{ padding: '20px 16px', textAlign: 'center', background: 'var(--success-a05)', borderRadius: 12, border: '1px solid var(--success-wash)' }}>
            <CheckCircle2 style={{ width: 28, height: 28, color: 'var(--success)', margin: '0 auto 8px' }} />
            <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--success)' }}>تم فحص ورقة المناقضات — سليم</div>
            <div style={{ fontSize: 11, color: 'var(--ink-4)', marginTop: 2 }}>بطاقة النقابة والرخص والتأمين سليمة ولا تحتاج تسويات.</div>
          </div>
        )}
      </div>

      {/* ── 6. Social Insurance & Work Attendance ── */}
      <div className="glass-card" style={{ borderRadius: 20, padding: '1.5rem', border: '1px solid var(--primary-a08)' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16, borderBottom: '1px solid var(--ink-wash-5)', paddingBottom: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div style={{ width: 38, height: 38, borderRadius: 10, background: 'var(--primary-a07)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <ShieldCheck style={{ width: 20, height: 20, color: 'var(--violet)' }} />
            </div>
            <div>
              <h3 style={{ fontSize: 16, fontWeight: 800, color: 'var(--ink-0)', margin: 0 }}>
                بيانات التأمينات وتوريد الاستمارات
              </h3>
              <p style={{ fontSize: 11, color: 'var(--ink-4)', margin: '2px 0 0' }}>
                الأجر التأميني والشامل وحركة الاشتراك وساعات العمل للشهور الأخيرة
              </p>
            </div>
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))', gap: 12 }}>
          <CopyableBadge label="الرقم التأميني" value={eff('insurance_number', soc?.insuranceNumber || details.incomingInsurance.record?.insurance_number)} mono accent="var(--violet)" source={src('insurance_number')} />
          <CopyableBadge label="الحالة التأمينية" value={insuranceStatusValue} accent="var(--success)" source={insuranceStatusSource} />
          <CopyableBadge label="حركة الاستمارة (س١/س٦)" value={insAction} accent={insRec?.movement ? 'var(--success)' : 'var(--warn)'} source={insSource} />
          <CopyableBadge label="الأجر التأميني" value={money(eff('insurance_salary', soc?.insuranceSalary))} mono accent="var(--info)" source={src('insurance_salary')} />
          <CopyableBadge label="الوظيفة في التأمينات" value={eff('insurance_job_title', soc?.insuranceJobTitle || details.incomingInsurance.record?.insurance_job_title)} source={src('insurance_job_title')} />
          <CopyableBadge
            label="تاريخ بداية الاشتراك"
            value={recordedS1}
            mono
            source={s1Source}
            hint={
              textSpellsDay((waradRow as Record<string, unknown> | null)?.subscription_start_date, recordedS1)
                ? dateInWords((waradRow as Record<string, unknown> | null)?.subscription_start_date)
                : null
            }
          />
          <CopyableBadge label="حالة التوريد" value={eff('supply_status')} source={src('supply_status')} />
          <CopyableBadge label="طريقة التوريد ومكتب التأمين" value={eff('supply_method', soc?.supplyMethod || details.incomingInsurance.record?.supply_method)} source={src('supply_method')} />
          {/* The three columns of his row in شغل تامينات, each one named for the
              column it comes from and each one carrying that tab as its source
              (Hassan, 2026-12-16). «الأجر الشامل» is one column of that row, not
              the salary, and the insurance wage beside it is a different number. */}
          {workIns && (
            <>
              <CopyableBadge
                label="الأجر الشامل (عمود الاجر الشامل)"
                value={emptyOr(workIns.totalSalary) === EMPTY_VALUE ? null : formatEgp(workIns.totalSalary)}
                mono
                accent="var(--warn)"
                source={TAB_SOURCE.workInsurance}
              />
              <CopyableBadge
                label="الأجر التأميني (عمود الاجر التامينى)"
                value={emptyOr(workIns.insuranceSalary) === EMPTY_VALUE ? null : formatEgp(workIns.insuranceSalary)}
                mono
                accent="var(--info)"
                source={TAB_SOURCE.workInsurance}
              />
              <CopyableBadge
                label="الحالة التأمينية (عمود الحاله التامينيه)"
                value={workIns.insuranceStatus}
                source={TAB_SOURCE.workInsurance}
              />
            </>
          )}
        </div>
      </div>

      {/* ── 6b. أرقام وارد التأمين: his row, all nineteen columns as the sheet has them ── */}
      {waradRow && (
        <div className="glass-card" style={{ borderRadius: 20, padding: '1.5rem', border: '1px solid var(--primary-a08)' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16, borderBottom: '1px solid var(--ink-wash-5)', paddingBottom: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <div style={{ width: 38, height: 38, borderRadius: 10, background: 'var(--primary-a07)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <ShieldCheck style={{ width: 20, height: 20, color: 'var(--violet)' }} />
              </div>
              <div>
                <h3 style={{ fontSize: 16, fontWeight: 800, color: 'var(--ink-0)', margin: 0 }}>
                  أرقام وارد التأمين — صف الموظف كما هو
                </h3>
                <p style={{ fontSize: 11, color: 'var(--ink-4)', margin: '2px 0 0' }}>
                  {WARAD_COLUMNS.length} عموداً بأسماء الورقة، والقيمة الفارغة «{EMPTY_VALUE}»
                </p>
              </div>
            </div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))', gap: 10 }}>
            {WARAD_COLUMNS.map((col) => (
              <CopyableBadge
                key={col.key}
                label={col.label}
                value={waradCell(col)}
                hint={dayWords(col)}
                mono={col.key !== 'employee_name' && !col.key.startsWith('raw:') && !['job_title', 'status', 'insurance_status', 'termination_reason', 'form_type', 'insurance_job_title', 'supply_method', 'note'].includes(col.key)}
                source={TAB_SOURCE.warad}
              />
            ))}
          </div>
        </div>
      )}

      {/* ── 7. Employee Requests Log (Requests) ── */}
      {reqs.length > 0 && (
        <div className="glass-card" style={{ borderRadius: 20, padding: '1.5rem', border: '1px solid var(--ink-wash-6)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
            <FileText style={{ width: 18, height: 18, color: 'var(--primary)' }} />
            <h3 style={{ fontSize: 15, fontWeight: 800, color: 'var(--ink-0)', margin: 0 }}>
              سجل طلبات الموظف (ورقة الطلبات)
            </h3>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {reqs.map((rq, idx) => (
              <div key={idx} style={{ padding: '10px 14px', borderRadius: 10, background: 'var(--ink-wash-2)', border: '1px solid var(--ink-wash-4)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--ink-0)' }}>{emptyOr(rq.requestType)}</div>
                  <div style={{ fontSize: 11, color: 'var(--ink-4)', marginTop: 2 }}>
                    المستلم: {emptyOr(rq.recipient)}
                    {rq.notes ? <span> · ملاحظات الطلب: {rq.notes}</span> : null}
                  </div>
                </div>
                <div style={{ textAlign: 'left' }}>
                  <span className="badge-emerald" style={{ fontSize: 11, padding: '3px 8px', borderRadius: 6 }}>{emptyOr(rq.status)}</span>
                  {rq.date && <div className="font-mono-pro" style={{ fontSize: 10, color: 'var(--ink-3)', marginTop: 3 }}>{rq.date}</div>}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}


      {/* ── 8. Every sheet this employee appears in (live from sheet_data by national ID + code in his own account) ── */}
      {(u?.allSheets || []).length > 0 && (
        <div className="glass-card" style={{ borderRadius: 20, padding: '1.5rem', border: '1px solid var(--ink-wash-6)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
            <FileText style={{ width: 18, height: 18, color: 'var(--info)' }} />
            <h3 style={{ fontSize: 15, fontWeight: 800, color: 'var(--ink-0)', margin: 0 }}>
              كل الورقةات التي يظهر فيها الموظف ({(u?.allSheets || []).length})
            </h3>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {(u?.allSheets || []).map((sh, i) => (
              <details key={i} style={{ borderRadius: 12, background: 'var(--ink-wash-2)', border: '1px solid var(--ink-wash-4)', padding: '8px 12px' }}>
                <summary style={{ cursor: 'pointer', fontSize: 13, fontWeight: 800, color: 'var(--ink-1)' }}>
                  {sh.display_name || sh.sheet_name} <span style={{ color: 'var(--ink-3)', fontWeight: 600, fontSize: 11 }}>· {sh.rows.length} صف · {sh.headers.length} عمود</span>
                </summary>
                <div style={{ overflowX: 'auto', marginTop: 8 }}>
                  <table style={{ borderCollapse: 'collapse', fontSize: 11, color: 'var(--ink-1)', minWidth: '100%' }}>
                    <thead>
                      <tr>{sh.headers.map((h) => (<th key={h} style={{ textAlign: 'right', padding: '4px 8px', color: 'var(--ink-4)', borderBottom: '1px solid var(--ink-wash-6)', whiteSpace: 'nowrap' }}>{h}</th>))}</tr>
                    </thead>
                    <tbody>
                      {sh.rows.map((r, ri) => (
                        <tr key={ri}>{sh.headers.map((h) => (<td key={h} style={{ padding: '4px 8px', borderBottom: '1px solid var(--ink-wash-4)', whiteSpace: 'nowrap' }}>{emptyOr(r[h])}</td>))}</tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>
            ))}
          </div>
        </div>
      )}

    </div>
  );
}
