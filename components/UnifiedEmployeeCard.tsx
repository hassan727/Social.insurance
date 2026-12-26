'use client';

import React, { useState } from 'react';
import {
  Briefcase, FolderCheck, HeartPulse, Landmark, CreditCard,
  ShieldAlert, ShieldCheck, FileText, CheckCircle2, Copy, AlertTriangle,
  User, Clock, Phone, MapPin, FileCheck, Calendar, Sparkles, Building2, HelpCircle, LogOut
} from 'lucide-react';
import { resignationChipLabel, resignationDateOf } from '@/lib/sheetDates';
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

/**
 * A cell as the sheet wrote it. Empty (or a dash the sheet wrote) is '', and the
 * screen prints «--» — the only empty state on the card (Hassan, 2026-12-17).
 */
function cellText(v: unknown): string {
  const t = v == null ? '' : String(v).trim();
  return t === '—' || t === '-' || t === '--' ? '' : t;
}

/**
 * The nineteen columns of «ارقام وارد التأمين», in the tab's own words, in the
 * tab's own order. `field` is the stored column; `raw` is a sheet header the tab
 * carries only in the row's own raw data.
 */
const WARAD_COLUMNS: { label: string; field?: string; raw?: string }[] = [
  { label: 'كود الموظف', field: 'employee_code' },
  { label: 'الاسم', field: 'employee_name' },
  { label: 'الرقم القومى', field: 'national_id' },
  { label: 'الوظيفه', field: 'job_title' },
  { label: 'الحاله', field: 'status' },
  { label: 'الشركه', field: 'company_account' },
  { label: 'الرقم التاميني', field: 'insurance_number' },
  { label: 'الحاله التامينيه', field: 'insurance_status' },
  { label: 'سبب الانتهاء', field: 'termination_reason' },
  { label: 'نوع الاستماره', field: 'form_type' },
  { label: 'الوظيفه في التامينات', field: 'insurance_job_title' },
  { label: 'تاريخ بدايه الاشتراك', field: 'subscription_start_date' },
  { label: 'تاريخ نهاية الاشتراك', field: 'subscription_end_date' },
  { label: 'طريقه التوريد', field: 'supply_method' },
  { label: 'الرقم المرجعي', field: 'crm_number' },
  { label: 'التاريخ', field: 'record_date' },
  { label: 'note', field: 'note' },
  { label: 'المصدر', raw: 'المصدر' },
  { label: 'ملاحظة', raw: 'ملاحظة' },
];

/** The columns of «شغل تامينات» as that tab names them, verbatim. */
const WORK_INS_COLUMNS: { label: string; key: string }[] = [
  { label: 'الاجر الشامل', key: 'الاجر الشامل' },
  { label: 'الاجر التامينى', key: 'الاجر التامينى' },
  { label: 'الحاله التامينيه', key: 'الحاله التامينيه' },
  { label: 'عدد اشهر العمل', key: 'عدد اشهر العمل' },
  { label: 'شهر 5', key: 'شهر 5' },
  { label: 'شهر 6', key: 'شهر 6' },
  { label: 'شهر 7', key: 'شهر 7' },
];

/**
 * One cell of «شغل تامينات»: the tab's own text when the row carries it, else the
 * stored column. No formatting, no rounding, no date conversion.
 */
function workInsuranceCell(
  workIns: NonNullable<EmployeeDetailsResult['unifiedProfile']>['workInsurance'],
  key: string
): string {
  const raw = (workIns?.raw || {}) as Record<string, unknown>;
  const own = cellText(raw[key]);
  if (own) return own;
  if (!workIns) return '';
  const fallback: Record<string, unknown> = {
    'الاجر الشامل': workIns.totalSalary,
    'الاجر التامينى': workIns.insuranceSalary,
    'عدد اشهر العمل': workIns.totalMonths,
    'شهر 5': workIns.month5,
    'شهر 6': workIns.month6,
    'شهر 7': workIns.month7,
  };
  return cellText(fallback[key]);
}

function CopyableBadge({ label, value, mono = false, accent, source, icon }: { label: string; value?: unknown; mono?: boolean; accent?: string; icon?: React.ReactNode; source?: { source_sheet?: string | null; is_manual?: boolean; has_disagreement?: boolean } | null }) {
  const text = value != null ? String(value).trim() : '';
  // «--» is the only empty state on the card (Hassan, 2026-12-17): no sentence, no
  // «لا توجد…», no «مفيش…». A dash a sheet wrote in that cell counts as empty too.
  const str = text === '—' || text === '-' || text === '--' ? '' : text;
  const empty = '--';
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
      <div style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11, fontWeight: 700, color: 'var(--ink-4)', marginBottom: 4 }}>{icon}{label}</div>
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
      {/* The source is named even when the value is empty (Hassan, 2026-12-17):
          a «--» with the sheet under it says «this sheet has nothing», which is a
          fact about that sheet; a «--» alone says nothing at all. */}
      <FieldSourceLine source={source} />
      {source?.has_disagreement && label === 'رقم الهاتف' && (
        <div style={{ color: 'var(--warn)', marginTop: 3, fontSize: 11 }}>أرقام الهاتف مختلفة بين Database وNew</div>
      )}
    </div>
  );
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
  const soc = u?.socialInsuranceSheet;

  // The source line under a value: the sheet/tab it came from, or «تعديل يدوي».
  // Only what the database recorded is printed; nothing is inferred here
  // (Hassan, 2026-12-15).
  const src = (field: string) => details.field_sources?.[field];
// The resignation mark beside the name (ChatGPT/Hassan, 2026-12-26): one sign, no
// sentence, so a resigned employee is recognisable at a glance. The words stay
// «استقالة» wherever the card already says them.
const resignedMark = details.resignation?.found ? (
  <LogOut size={12} color="var(--danger)" aria-label="استقالة" />
) : null;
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
  const recordedS1 = dmyOrEmpty(eff('insurance_start_date'));
  /**
   * The insurance movement (Hassan, 2026-12-15): which form was actually supplied —
   * س١ (registration) or س٦ (exit) — and when. The decision is employeeReconciliation's;
   * the card only states which form was supplied, or that none was.
   */
  const insRec = (details.resolved as { insurance?: { movement?: string | null; sourceLabel?: string | null } } | undefined)?.insurance;
  const insAction = insRec?.movement ? `تم توريد ${insRec.movement}` : '--';
  const insSource = insRec?.sourceLabel ? { source_sheet: insRec.sourceLabel } : null;
  const companySource = u?.companySource ? { source_sheet: u.companySource } : null;
  // The activity word: the payroll sheet's own status cell when it has one, else
  // the state the rule computed from his own account's payroll months — a sheet
  // fact either way, never the stored master status (Hassan, 2026-12-17).
  const activityState = details.activity?.state;
  const activityWord = activityState === 'active' ? 'Active'
    : activityState === 'not_active' ? 'Not active'
    : activityState === 'resigned' ? 'استقالة' : '';
  const payrollActivity = eff('payroll_activity', activityWord);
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
    return { text: '--', color: 'var(--ink-3)' };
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
                    {recordedS1 || '--'}
                  </span>
                </div>
                <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--ink-3)', marginTop: 2 }}>
                  <FieldSourceLine source={src('insurance_start_date')} />
                  {/* Only a real disagreement is printed (2026-12-26): the computed
                      date beside an identical recorded date was noise. */}
                  {s1?.computedDate && s1.computedDate !== s1.date
                    ? `تاريخ بداية الاشتراك المحسوب: ${dmy(s1.computedDate)} — مختلف عن المسجل`
                    : null}
                </div>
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
                    {details.resolved?.s6?.date ? dmy(details.resolved.s6.date) : (s6?.calculatedDate ? dmy(s6.calculatedDate) : (details.resignation?.found ? 'استقالة' : (s6?.message || '--')))}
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
            <CopyableBadge label="الاسم" value={eff('employee_name', details.identifiers.employee_name)} accent="var(--ink-0)" source={src('employee_name')} icon={resignedMark} />
            <CopyableBadge label="الرقم القومي" value={nidValue} mono accent="var(--info)" source={src('national_id')} />            {/* One line under the field: the state and where the value came from
                (ChatGPT/Hassan, 2026-12-15). Not a red bar — red is for errors that
                block an action, and this one never blocks anything. */}
            <div style={{ gridColumn: '1 / -1', fontSize: 11, color: nidState.color, display: 'flex', gap: 6, flexWrap: 'wrap' }}
              title="صالح تعني أن شكل الرقم سليم فقط، وليست تأكيدًا أن الرقم يخص هذا الموظف">
              <span>{nidState.text}</span>
            </div>
            <CopyableBadge label="كود الموظف" value={eff('employee_code', details.identifiers.employee_code)} mono accent="var(--primary)" source={src('employee_code')} />
            <CopyableBadge label="الرقم التأميني" value={eff('insurance_number', soc?.insuranceNumber)} mono accent="var(--success)" source={src('insurance_number')} />
            <CopyableBadge label="الوظيفة" value={eff('current_job_title', u?.jobTitle)} source={src('current_job_title')} />
            <CopyableBadge label="الوظيفة في التأمينات" value={eff('insurance_job_title', soc?.insuranceJobTitle)} accent="var(--violet)" source={src('insurance_job_title')} />
            <CopyableBadge label="الأجر التأميني" value={eff('insurance_salary', soc?.insuranceSalary ?? workIns?.insuranceSalary) == null ? '' : formatEgp(eff('insurance_salary', soc?.insuranceSalary ?? workIns?.insuranceSalary))} mono accent="var(--warn)" source={src('insurance_salary')} />
            <CopyableBadge label="تاريخ بداية الاشتراك" value={dmyOrEmpty(eff('insurance_start_date'))} mono source={src('insurance_start_date')} />
            <CopyableBadge label="تاريخ نهاية الاشتراك" value={dmyOrEmpty(eff('subscription_end_date'))} mono source={src('subscription_end_date')} />
            <CopyableBadge label="نوع الاستمارة" value={eff('form_type')} accent="var(--violet)" source={src('form_type')} />
            <CopyableBadge label="تاريخ العملية" value={dmyOrEmpty(eff('record_date'))} mono source={src('record_date')} />
            <CopyableBadge label="الشركة" value={u?.companyAccount || details.incomingInsurance.company_account} mono accent="var(--success)" source={companySource} />
            <CopyableBadge label="تاريخ استلام العمل" value={dmy(eff('hire_date', u?.hireDate || ''))} mono source={src('hire_date')} />
            <CopyableBadge label="المنطقة / الفرع" value={eff('current_region', u?.region)} source={src('current_region')} />
            <CopyableBadge label="الإدارة التابع لها" value={eff('current_department', u?.department)} source={src('current_department')} />
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                          <span style={{ fontSize: 10, color: 'var(--ink-3)' }}>رقم الهاتف</span>
                          <PhoneLines phones={details.phones} fallback={eff('phone_number', u?.phoneNumber) as string} />
                        </div>
            <CopyableBadge label="العنوان" value={eff('address', u?.address)} source={src('address')} />
            <CopyableBadge label="الحالة التأمينية" value={eff('insurance_status', details.resolved?.insurance?.sheetStatus)} source={src('insurance_status')} />
            {/* The warad row stays the reference for the insurance state (ChatGPT's
                decision, relayed 2026-12-26): the card shows the Social.insurance
                value, and says what the warad row says when the two differ. */}
            {(() => {
              const shown = String(eff('insurance_status') ?? '').trim();
              const warad = String(details.incomingInsurance.record?.insurance_status ?? '').trim();
              if (!shown || !warad || shown === warad) return null;
              return (
                <div style={{ gridColumn: '1 / -1', fontSize: 11, color: 'var(--ink-3)' }}>
                  الوارد يقول: <span className="font-mono-pro">{warad}</span> — القيمة المعروضة من {src('insurance_status')?.source_sheet || 'المصدر'}
                </div>
              );
            })()}
            <CopyableBadge label="الحالة في الشركة" value={eff('company_status')} source={src('company_status')} />
            <CopyableBadge label="حركة الاستمارة (س١/س٦)" value={insAction} accent={insRec?.movement ? 'var(--success)' : 'var(--warn)'} source={insSource} />
            <CopyableBadge label="حالة التوريد" value={eff('supply_status')} source={src('supply_status')} />
            <CopyableBadge label="طريقه التوريد" value={eff('supply_method', soc?.supplyMethod)} source={src('supply_method')} />
            <CopyableBadge label="مكتب التوريد" value={eff('supply_office')} source={src('supply_office')} />
            {(() => {
              const res = details.resignation?.records?.[0];
              const term = (eff('termination_reason') as string) || '';
              // «استقالة» in one word, and only when his OWN account's RES. sheet has
              // a row for him (Hassan, 2026-12-17). No date, no type appended.
              const value = res ? resignationChipLabel(resignationDateOf(details.resignation?.records)) : (term || '--');
              return <CopyableBadge label="سبب انتهاء الخدمة (س٦)" value={value} accent={res || term ? 'var(--danger)' : 'var(--success)'} source={src('termination_reason')} />;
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
          <CopyableBadge label="الاسم" value={eff('employee_name', u?.employeeName)} source={src('employee_name')} icon={resignedMark} />
          <CopyableBadge label="كود الموظف" value={eff('employee_code', details.identifiers.employee_code)} mono accent="var(--primary)" source={src('employee_code')} />
          <CopyableBadge label="الرقم القومي" value={nidValue} mono accent="var(--info)" source={src('national_id')} />
          <CopyableBadge label="الوظيفة" value={eff('current_job_title', u?.jobTitle)} accent="var(--ink-0)" source={src('current_job_title')} />
          <CopyableBadge label="الشركة" value={u?.companyAccount || details.incomingInsurance.company_account} mono accent="var(--success)" source={companySource} />
          <CopyableBadge label="المنطقة / الفرع" value={eff('current_region', u?.region)} source={src('current_region')} />
          <CopyableBadge label="الإدارة" value={eff('current_department', u?.department)} source={src('current_department')} />
          <CopyableBadge label="تاريخ استلام العمل" value={dmyOrEmpty(eff('hire_date', u?.hireDate))} mono source={src('hire_date')} />
          <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
            <span style={{ fontSize: 10, color: 'var(--ink-3)' }}>رقم الهاتف</span>
            <PhoneLines phones={details.phones} fallback={eff('phone_number', u?.phoneNumber) as string} />
          </div>
          <CopyableBadge label="العنوان" value={eff('address', u?.address)} source={src('address')} />
          <CopyableBadge label="الحالة الوظيفية (حسب المرتبات)" value={payrollActivity} source={src('payroll_activity') || { source_sheet: 'المرتبات' }} />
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
              --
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
                      {doc.val || '--'}
                    </div>
                  </div>
                  <span style={{ fontSize: 16 }}>{isPositive ? '' : ''}</span>
                </div>
              );
            })}
          </div>
        ) : (
          <div style={{ padding: '20px', textAlign: 'center', color: 'var(--ink-3)', fontSize: 13, background: 'var(--ink-wash-1)', borderRadius: 12, fontFamily: 'monospace' }}>
            --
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
          <div style={{ padding: '20px', textAlign: 'center', color: 'var(--ink-3)', fontSize: 13, background: 'var(--ink-wash-1)', borderRadius: 12, fontFamily: 'monospace' }}>
            --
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
                  <div style={{ fontSize: 16, fontWeight: 900, color: 'var(--info)' }}>{bank.primaryBank}</div>
                </div>
                <div style={{ textAlign: 'left' }}>
                  <div style={{ fontSize: 10, color: 'var(--ink-4)', fontWeight: 700, marginBottom: 4 }}>رقم الحساب البنكي / الكود</div>
                  <CopyableBadge label="" value={bank.accountNumber} mono accent="var(--ink-0)" source={TAB_SOURCE.bank} />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 8 }}>
                <div className="field-box" style={{ padding: '8px 10px', borderRadius: 10, background: 'var(--ink-wash-2)' }}>
                  <span style={{ fontSize: 10, color: 'var(--ink-4)' }}>SAIB: </span>
                  <strong className="font-mono-pro" style={{ fontSize: 12, color: bank.saib && bank.saib !== '0' ? 'var(--ink-0)' : 'var(--ink-3)' }}>{bank.saib || '0'}</strong>
                </div>
                <div className="field-box" style={{ padding: '8px 10px', borderRadius: 10, background: 'var(--ink-wash-2)' }}>
                  <span style={{ fontSize: 10, color: 'var(--ink-4)' }}>CIB: </span>
                  <strong className="font-mono-pro" style={{ fontSize: 12, color: bank.cib && bank.cib !== '0' ? 'var(--ink-0)' : 'var(--ink-3)' }}>{bank.cib || '0'}</strong>
                </div>
                <div className="field-box" style={{ padding: '8px 10px', borderRadius: 10, background: 'var(--ink-wash-2)' }}>
                  <span style={{ fontSize: 10, color: 'var(--ink-4)' }}>ADIB: </span>
                  <strong className="font-mono-pro" style={{ fontSize: 12, color: bank.adib && bank.adib !== '0' ? 'var(--ink-0)' : 'var(--ink-3)' }}>{bank.adib || '0'}</strong>
                </div>
                <div className="field-box" style={{ padding: '8px 10px', borderRadius: 10, background: 'var(--ink-wash-2)' }}>
                  <span style={{ fontSize: 10, color: 'var(--ink-4)' }}>DOPAY: </span>
                  <strong className="font-mono-pro" style={{ fontSize: 12, color: bank.dopay && bank.dopay !== '0' ? 'var(--ink-0)' : 'var(--ink-3)' }}>{bank.dopay || '0'}</strong>
                </div>
              </div>
              <FieldSourceLine source={TAB_SOURCE.bank} />
            </div>
          ) : (
            <div style={{ padding: '20px', textAlign: 'center', color: 'var(--ink-3)', fontSize: 13, background: 'var(--ink-wash-1)', borderRadius: 12, fontFamily: 'monospace' }}>
              --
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
              {deds.length > 0 ? `${deds.length} استقطاع مسجل` : '--'}
            </span>
          </div>

          {deds.length > 0 ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {deds.map((d, i) => (
                <div key={i} style={{ padding: '10px 14px', borderRadius: 12, background: 'var(--pink-a08)', border: '1px solid var(--pink-a3)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 800, color: 'var(--danger)' }}>{d.type || 'نفقة شرعية'}</div>
                    <div style={{ fontSize: 11, color: 'var(--ink-1)', marginTop: 2 }}>
                      المستفيد: <strong style={{ color: 'var(--ink-0)' }}>{d.beneficiary || '--'}</strong>
                    </div>
                    {d.department && <div style={{ fontSize: 10, color: 'var(--ink-4)' }}>الإدارة: {d.department}</div>}
                  </div>
                  <div className="font-mono-pro" style={{ fontSize: 16, fontWeight: 900, color: 'var(--danger)' }}>
                    {formatEgp(d.amount)}
                  </div>
                </div>
              ))}
              <FieldSourceLine source={TAB_SOURCE.deductions} />
            </div>
          ) : (
            <div style={{ padding: '24px 16px', textAlign: 'center', background: 'var(--ink-wash-1)', borderRadius: 12, border: '1px solid var(--ink-wash-5)' }}>
              <div style={{ fontSize: 16, fontWeight: 900, color: 'var(--ink-3)', fontFamily: 'monospace' }}>--</div>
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
            {discs.length > 0 ? `${discs.length} تنبيه مسجل` : '--'}
          </span>
        </div>

        {discs.length > 0 ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {discs.map((dc, i) => (
              <div key={i} style={{ padding: '12px 16px', borderRadius: 12, background: 'var(--warn-a08)', border: '1px solid var(--warn-a3-3)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                <div>
                  <div style={{ fontSize: 13, fontWeight: 800, color: 'var(--warn)' }}>{dc.note}</div>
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
          <div style={{ padding: '20px 16px', textAlign: 'center', background: 'var(--ink-wash-1)', borderRadius: 12, border: '1px solid var(--ink-wash-5)' }}>
            <div style={{ fontSize: 16, fontWeight: 900, color: 'var(--ink-3)', fontFamily: 'monospace' }}>--</div>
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
          <CopyableBadge label="الرقم التأميني" value={eff('insurance_number', soc?.insuranceNumber)} mono accent="var(--violet)" source={src('insurance_number')} />
          <CopyableBadge label="الحالة التأمينية" value={eff('insurance_status', details.resolved?.insurance?.sheetStatus)} accent="var(--success)" source={src('insurance_status')} />
          <CopyableBadge label="حركة الاستمارة (س١/س٦)" value={insAction} accent={insRec?.movement ? 'var(--success)' : 'var(--warn)'} source={insSource} />
          <CopyableBadge label="الأجر التأميني" value={eff('insurance_salary', soc?.insuranceSalary ?? workIns?.insuranceSalary) == null ? '' : formatEgp(eff('insurance_salary', soc?.insuranceSalary ?? workIns?.insuranceSalary))} mono accent="var(--info)" source={src('insurance_salary')} />
          <CopyableBadge label="الوظيفة في التأمينات" value={eff('insurance_job_title', soc?.insuranceJobTitle)} source={src('insurance_job_title')} />
          <CopyableBadge label="تاريخ بداية الاشتراك" value={recordedS1} mono source={src('insurance_start_date')} />
          <CopyableBadge label="تاريخ نهاية الاشتراك" value={dmyOrEmpty(eff('subscription_end_date'))} mono source={src('subscription_end_date')} />
          <CopyableBadge label="نوع الاستمارة" value={eff('form_type')} accent="var(--violet)" source={src('form_type')} />
          <CopyableBadge label="تاريخ العملية" value={dmyOrEmpty(eff('record_date'))} mono source={src('record_date')} />
          <CopyableBadge label="حالة التوريد" value={eff('supply_status')} source={src('supply_status')} />
          <CopyableBadge label="طريقه التوريد" value={eff('supply_method', soc?.supplyMethod)} source={src('supply_method')} />
          <CopyableBadge label="مكتب التوريد" value={eff('supply_office')} source={src('supply_office')} />
        </div>

        {/* أرقام وارد التأمين: the nineteen columns exactly as the tab names them,
            values as stored, no date conversion, an empty cell is «--»
            (Hassan, 2026-12-17). */}
        {details.incomingInsurance?.has_warad_row && (
          <div style={{ marginTop: 14 }}>
            <div style={{ fontSize: 11, fontWeight: 800, color: 'var(--ink-3)', marginBottom: 6 }}>أرقام وارد التأمين</div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 8 }}>
              {WARAD_COLUMNS.map(({ label, field, raw }) => (
                <div className="field-box" key={label} style={{ padding: '8px 10px', borderRadius: 10, background: 'var(--ink-wash-2)', minWidth: 0 }}>
                  <div style={{ fontSize: 10, color: 'var(--ink-4)', marginBottom: 3 }}>{label}</div>
                  <div className="font-mono-pro" style={{ fontSize: 12, fontWeight: 800, color: 'var(--ink-0)', overflowWrap: 'anywhere' }}>
                    {cellText(raw ? (details.incomingInsurance.record?.raw_data as Record<string, unknown> | undefined)?.[raw] : details.incomingInsurance.record?.[field as string]) || '--'}
                  </div>
                  <div style={{ fontSize: 9, color: 'var(--ink-4)', marginTop: 2 }}>ارقام وارد التامين</div>
                </div>
              ))}
            </div>
            <FieldSourceLine source={{ source_sheet: 'ارقام وارد التامين' }} />
          </div>
        )}

        {/* شغل تامينات: the tab's own columns, verbatim, with the tab named as their
            source. «الأجر الشامل» used to appear as a bare wage with no source while
            the same row's «الاجر التامينى» and «الحاله التامينيه» were hidden
            (Hassan, 2026-12-17). Nothing is renamed and nothing is converted. */}
        {workIns && (
          <div style={{ marginTop: 14 }}>
            <div style={{ fontSize: 11, fontWeight: 800, color: 'var(--ink-3)', marginBottom: 6 }}>شغل تامينات</div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 8 }}>
              {WORK_INS_COLUMNS.map(({ label, key }) => (
                <div className="field-box" key={label} style={{ padding: '8px 10px', borderRadius: 10, background: 'var(--ink-wash-2)', minWidth: 0 }}>
                  <div style={{ fontSize: 10, color: 'var(--ink-4)', marginBottom: 3 }}>{label}</div>
                  <div className="font-mono-pro" style={{ fontSize: 12, fontWeight: 800, color: 'var(--ink-0)', overflowWrap: 'anywhere' }}>
                    {workInsuranceCell(workIns, key) || '--'}
                  </div>
                  <div style={{ fontSize: 9, color: 'var(--ink-4)', marginTop: 2 }}>شغل تامينات</div>
                </div>
              ))}
            </div>
            <FieldSourceLine source={{ source_sheet: 'شغل تامينات' }} />
          </div>
        )}
      </div>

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
              <div className="field-box" key={idx} style={{ padding: '10px 14px', borderRadius: 10, background: 'var(--ink-wash-2)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--ink-0)' }}>{rq.requestType}</div>
                  <div style={{ fontSize: 11, color: 'var(--ink-4)', marginTop: 2 }}>المستلم: {rq.recipient || '--'}</div>
                  {/* The tab's «ملاحضات» cell is a note, never a value: it used to be
                      printed next to the request name and read as a wage
                      («مفردات مرتب 7000»), Hassan 2026-12-17. */}
                  <div style={{ fontSize: 11, color: 'var(--ink-3)', marginTop: 2 }}>ملاحظات الطلب: {rq.notes || '--'}</div>
                </div>
                <div style={{ textAlign: 'left' }}>
                  <span className="badge-emerald" style={{ fontSize: 11, padding: '3px 8px', borderRadius: 6 }}>{rq.status}</span>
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
              <details key={i} className="field-box" style={{ borderRadius: 12, background: 'var(--ink-wash-2)', padding: '8px 12px' }}>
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
                        <tr key={ri}>{sh.headers.map((h) => (<td key={h} style={{ padding: '4px 8px', borderBottom: '1px solid var(--ink-wash-4)', whiteSpace: 'nowrap' }}>{cellText(r[h]) || '--'}</td>))}</tr>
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
