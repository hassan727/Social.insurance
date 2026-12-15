'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import {
  AlertTriangle, CheckCircle2, RefreshCw, Play, ExternalLink,
  ShieldAlert, Info, XCircle, Clock, BarChart3,
  ChevronDown, ChevronUp,
} from 'lucide-react';

// ═══════════════════════════════════════════════════════════════════════════
// TYPES
// ═══════════════════════════════════════════════════════════════════════════

interface DiscrepancyStats {
  total_open: number;
  by_type: Array<{ discrepancy_type: string; count: number; severity: string }>;
  by_severity: { critical: number; warning: number; info: number };
  last_run_at: string | null;
}

interface Discrepancy {
  id: string;
  discrepancy_type: string;
  severity: string;
  source_a: string | null;
  source_b: string | null;
  field_name: string | null;
  value_a: string | null;
  value_b: string | null;
  description: string;
  first_detected_at: string;
  last_checked_at: string;
  employee_id: string | null;
  raw_employee_code: string | null;
  raw_national_id: string | null;
  raw_employee_name: string | null;
  employees_master?: { employee_code: string | null; employee_name: string; company_account: string; current_status: string | null } | null;
}

interface QualityRunSummary {
  success: boolean;
  run_id: string;
  duration_ms: number;
  total_employees_checked: number;
  discrepancies_found: number;
  new_discrepancies: number;
  by_type: Record<string, number>;
  by_severity: { critical: number; warning: number; info: number };
  errors: string[];
}

// ═══════════════════════════════════════════════════════════════════════════
// HELPERS
// ═══════════════════════════════════════════════════════════════════════════

const SEVERITY_COLORS: Record<string, string> = {
  critical: 'var(--danger)',
  warning: 'var(--warn)',
  info: 'var(--ink-3)',
};

const SEVERITY_LABELS: Record<string, string> = {
  critical: 'حرج',
  warning: 'تحذير',
  info: 'معلومة',
};

const TYPE_LABELS: Record<string, string> = {
  active_in_db_resigned_in_res: 'أكتيف في السجل الأساسي للموظف ومستقيل في الاستقالات',
  active_no_insurance_number: 'أكتيف بلا رقم تأميني',
  national_id_multiple_codes: 'رقم قومي متكرر في أكثر من كود',
  insurance_number_multiple_employees: 'رقم تأميني لأكثر من موظف',
  in_insurance_not_in_db: 'في التأمينات وغير موجود في السجل الأساسي للموظف',
  in_db_not_in_insurance: 'في السجل الأساسي للموظف وغير موجود في التأمينات',
  duplicate_bank_account: 'حساب بنكي مكرر',
  multiple_job_titles: 'أكثر من وظيفة بين الملفات',
  insurance_ended_still_active: 'انتهى التأمين والموظف لا يزال أكتيف',
  job_title_mismatch_insurance: 'اختلاف الوظيفة في التأمينات',
  salary_mismatch: 'اختلاف الأجر بين المصادر',
  missing_national_id: 'بلا رقم قومي',
  missing_phone: 'بلا رقم هاتف',
  missing_hire_date: 'بلا تاريخ استلام عمل',
  missing_insurance_number: 'بلا رقم تأميني',
  name_variation_same_code: 'تغيير اسم لنفس الكود',
  code_in_insurance_not_in_master: 'كود في التأمينات غير موجود في السجل الأساسي للموظف',
  invalid_national_id: 'الرقم القومي لا يجتاز الفحص، ولا يوجد رقم صحيح مرتبط بالكود نفسه. تم حفظ الحالة للمراجعة.',
};

// ═══════════════════════════════════════════════════════════════════════════
// CARD COMPONENT
// ═══════════════════════════════════════════════════════════════════════════

function StatCard({ label, value, color, icon }: {
  label: string; value: number; color: string; icon: React.ReactNode;
}) {
  return (
    <div style={{ background: `${color}0f`, border: `1px solid ${color}30`, borderRadius: 14, padding: '16px 18px', display: 'flex', alignItems: 'center', gap: 14 }}>
      <div style={{ width: 40, height: 40, borderRadius: 10, background: `${color}20`, display: 'flex', alignItems: 'center', justifyContent: 'center', color, flexShrink: 0 }}>
        {icon}
      </div>
      <div>
        <div style={{ fontSize: 24, fontWeight: 900, color, lineHeight: 1 }}>{value.toLocaleString('en-GB')}</div>
        <div style={{ fontSize: 11, color: 'var(--ink-4)', fontWeight: 700, marginTop: 2 }}>{label}</div>
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════
// MAIN PAGE
// ═══════════════════════════════════════════════════════════════════════════

export default function DataQualityPage() {
  const [stats, setStats] = useState<DiscrepancyStats | null>(null);
  const [discrepancies, setDiscrepancies] = useState<Discrepancy[]>([]);
  const [selectedType, setSelectedType] = useState<string>('');
  const [selectedSeverity, setSelectedSeverity] = useState<string>('');
  const [loadingList, setLoadingList] = useState(false);
  const [running, setRunning] = useState(false);
  const [lastRunResult, setLastRunResult] = useState<QualityRunSummary | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);

  const loadStats = async () => {
    try {
      const res = await fetch('/api/data-quality?mode=stats');
      const json = await res.json();
      setStats(json.stats);
    } catch (error) {
      console.error('Failed to load stats:', error);
    }
  };

  const loadList = async (type?: string, severity?: string) => {
    setLoadingList(true);
    try {
      const params = new URLSearchParams({ mode: 'list', limit: '100' });
      if (type) params.set('type', type);
      if (severity) params.set('severity', severity);
      const res = await fetch(`/api/data-quality?${params}`);
      const json = await res.json();
      setDiscrepancies(json.discrepancies ?? []);
    } finally {
      setLoadingList(false);
    }
  };

  useEffect(() => { 
    loadStats(); 
    loadList(selectedType || undefined, selectedSeverity || undefined); 
  }, []);
  
  useEffect(() => { 
    loadList(selectedType || undefined, selectedSeverity || undefined); 
  }, [selectedType, selectedSeverity]);

  const runCheck = async () => {
    setRunning(true);
    try {
      const res = await fetch('/api/data-quality', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ triggered_by: 'manual' }),
      });
      const json = await res.json();
      setLastRunResult(json.summary);
      await loadStats();
      await loadList(selectedType || undefined, selectedSeverity || undefined);
    } finally {
      setRunning(false);
    }
  };

  const resolve = async (id: string, action: 'resolved' | 'ignored' | 'false_positive') => {
    await fetch('/api/data-quality', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, action }),
    });
    setDiscrepancies((prev) => prev.filter((d) => d.id !== id));
    if (stats) {
      setStats((s) => s ? { ...s, total_open: s.total_open - 1 } : s);
    }
  };

  return (
    <div style={{ padding: '24px 20px' }}>
      {/* ── Header ── */}
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: 24, flexWrap: 'wrap', gap: 12 }}>
          <div>
            <h1 style={{ fontSize: 22, fontWeight: 900, color: 'var(--ink-0)', margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
              <ShieldAlert style={{ width: 20, height: 20, color: 'var(--warn)' }} />
              مركز جودة البيانات والتعارضات
            </h1>
            <p style={{ fontSize: 12, color: 'var(--ink-3)', margin: '4px 0 0' }}>
              اكتشاف وتتبع التعارضات والبيانات الناقصة والأخطاء عبر جميع المصادر
              {stats?.last_run_at && (
                <span style={{ marginRight: 8, color: 'var(--ink-4)' }}>
                  · آخر فحص: {new Date(stats.last_run_at).toLocaleString('en-GB')}
                </span>
              )}
            </p>
          </div>
          <button
            onClick={runCheck}
            disabled={running}
            style={{
              display: 'flex', alignItems: 'center', gap: 8,
              padding: '10px 20px', borderRadius: 12,
              background: running ? 'var(--primary-a05)' : 'var(--primary-2)',
              border: '1px solid var(--brand-wash-5)',
              color: 'var(--white)', fontSize: 13, fontWeight: 700, cursor: running ? 'default' : 'pointer',
              boxShadow: running ? 'none' : '0 4px 20px var(--brand-wash-4)',
            }}
          >
            {running
              ? <><RefreshCw style={{ width: 14, height: 14, animation: 'spin 0.8s linear infinite' }} />جاري الفحص...</>
              : <><Play style={{ width: 14, height: 14 }} />تشغيل فحص شامل</>
            }
          </button>
        </div>

        {/* ── Last Run Result ── */}
        {lastRunResult && (
          <div style={{ marginBottom: 20, padding: '14px 18px', borderRadius: 12, background: lastRunResult.success ? 'var(--success-wash)' : 'var(--pink-a08-3)', border: `1px solid ${lastRunResult.success ? 'var(--success-a25-2)' : 'var(--pink-a25-4)'}` }}>
            <div style={{ fontSize: 13, fontWeight: 700, color: lastRunResult.success ? 'var(--success)' : 'var(--danger)', marginBottom: 6 }}>
              {lastRunResult.success ? '' : ''} نتيجة الفحص — {lastRunResult.duration_ms}ms
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, fontSize: 12, color: 'var(--ink-4)' }}>
              <span>موظفين تم فحصهم: <strong style={{ color: 'var(--ink-1)' }}>{lastRunResult.total_employees_checked}</strong></span>
              <span>تعارضات مكتشفة: <strong style={{ color: 'var(--warn)' }}>{lastRunResult.discrepancies_found}</strong></span>
              <span>جديدة: <strong style={{ color: 'var(--danger)' }}>{lastRunResult.new_discrepancies}</strong></span>
              {lastRunResult.errors.length > 0 && <span style={{ color: 'var(--danger)' }}>أخطاء: {lastRunResult.errors.join('; ')}</span>}
            </div>
          </div>
        )}

        {/* ── Stats Cards ── */}
        {stats && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: 12, marginBottom: 24 }}>
            <StatCard label="إجمالي التعارضات المفتوحة" value={stats.total_open} color="var(--primary)" icon={<BarChart3 style={{ width: 18, height: 18 }} />} />
            <StatCard label="حرجة" value={stats.by_severity.critical} color="var(--danger)" icon={<XCircle style={{ width: 18, height: 18 }} />} />
            <StatCard label="تحذيرات" value={stats.by_severity.warning} color="var(--warn)" icon={<AlertTriangle style={{ width: 18, height: 18 }} />} />
            <StatCard label="معلوماتية" value={stats.by_severity.info} color="var(--info)" icon={<Info style={{ width: 18, height: 18 }} />} />
          </div>
        )}

        {/* ── Type breakdown ── */}
        {stats && stats.by_type.length > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 24 }}>
            <button
              onClick={() => setSelectedType('')}
              style={{ padding: '5px 12px', borderRadius: 8, background: !selectedType ? 'var(--brand-wash-2)' : 'var(--ink-wash-3)', border: `1px solid ${!selectedType ? 'var(--brand-wash-5)' : 'var(--ink-wash-6)'}`, color: !selectedType ? 'var(--primary)' : 'var(--ink-3)', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}
            >
              الكل ({stats.total_open})
            </button>
            {stats.by_type.map(({ discrepancy_type, count, severity }) => {
              const color = SEVERITY_COLORS[severity] ?? 'var(--ink-3)';
              const isSelected = selectedType === discrepancy_type;
              return (
                <button
                  key={discrepancy_type}
                  onClick={() => setSelectedType(isSelected ? '' : discrepancy_type)}
                  style={{ padding: '5px 12px', borderRadius: 8, background: isSelected ? `${color}20` : 'var(--ink-wash-3)', border: `1px solid ${isSelected ? `${color}50` : 'var(--ink-wash-6)'}`, color: isSelected ? color : 'var(--ink-3)', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}
                >
                  {TYPE_LABELS[discrepancy_type] ?? discrepancy_type} ({count})
                </button>
              );
            })}
          </div>
        )}

        {/* ── Discrepancies List ── */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {loadingList ? (
            <div style={{ padding: 40, textAlign: 'center', color: 'var(--ink-4)' }}>
              <RefreshCw style={{ width: 24, height: 24, animation: 'spin 0.8s linear infinite', margin: '0 auto 10px', display: 'block' }} />
              جاري تحميل التعارضات...
            </div>
          ) : discrepancies.length === 0 ? (
            <div style={{ padding: 60, textAlign: 'center', color: 'var(--ink-4)' }}>
              <CheckCircle2 style={{ width: 40, height: 40, color: 'var(--success)', opacity: 0.4, margin: '0 auto 12px', display: 'block' }} />
              <div style={{ fontSize: 14, color: 'var(--success)' }}>لا توجد تعارضات مفتوحة</div>
              <div style={{ fontSize: 12, color: 'var(--ink-4)', marginTop: 4 }}>قم بتشغيل فحص شامل للكشف عن أي تعارضات جديدة</div>
            </div>
          ) : discrepancies.map((d) => {
            const color = SEVERITY_COLORS[d.severity] ?? 'var(--ink-3)';
            const isExpanded = expanded === d.id;
            const emp = d.employees_master;
            const empName = emp?.employee_name ?? d.raw_employee_name ?? 'لا توجد قيمة مسجلة';
            const empCode = emp?.employee_code ?? d.raw_employee_code ?? 'لا توجد قيمة مسجلة';
            const empAccount = emp?.company_account ?? 'لا توجد قيمة مسجلة';

            return (
              <div key={d.id} style={{ background: `${color}06`, border: `1px solid ${color}25`, borderRadius: 12, overflow: 'hidden' }}>
                <div
                  style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '12px 14px', cursor: 'pointer' }}
                  onClick={() => setExpanded(isExpanded ? null : d.id)}
                >
                  {/* Severity dot */}
                  <div style={{ width: 8, height: 8, borderRadius: '50%', background: color, flexShrink: 0 }} />

                  {/* Employee info */}
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 2 }}>
                      <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-1)' }}>{empName}</span>
                      <span style={{ fontSize: 10, fontFamily: "'JetBrains Mono', monospace", color: 'var(--primary)' }}>{empCode}</span>
                      <span style={{ fontSize: 10, color: 'var(--ink-3)' }}>{empAccount}</span>
                      <span style={{ fontSize: 10, padding: '1px 8px', borderRadius: 999, background: `${color}20`, color, fontWeight: 700 }}>
                        {SEVERITY_LABELS[d.severity] ?? d.severity}
                      </span>
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--ink-4)' }}>
                      {TYPE_LABELS[d.discrepancy_type] ?? d.discrepancy_type}
                    </div>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    {/* Go to employee profile */}
                    {d.employee_id && (
                      <Link
                        href={`/employee/${d.employee_id}`}
                        onClick={(e) => e.stopPropagation()}
                        style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: 28, height: 28, borderRadius: 7, background: 'var(--brand-wash-1)', border: '1px solid var(--brand-wash-2)', color: 'var(--primary)', textDecoration: 'none' }}
                        title="ملف الموظف"
                      >
                        <ExternalLink style={{ width: 11, height: 11 }} />
                      </Link>
                    )}
                    {isExpanded ? <ChevronUp style={{ width: 14, height: 14, color: 'var(--ink-3)' }} /> : <ChevronDown style={{ width: 14, height: 14, color: 'var(--ink-3)' }} />}
                  </div>
                </div>

                {isExpanded && (
                  <div style={{ padding: '0 14px 14px', borderTop: `1px solid ${color}15` }}>
                    {/* Description */}
                    <div style={{ padding: '10px 0', fontSize: 12, color: 'var(--ink-3)', borderBottom: '1px solid var(--ink-wash-4)' }}>
                      {d.description}
                    </div>

                    {/* Value comparison */}
                    {(d.value_a || d.value_b) && (
                      <div style={{ display: 'flex', gap: 10, marginTop: 10, flexWrap: 'wrap' }}>
                        {d.source_a && d.value_a && (
                          <div style={{ flex: 1, minWidth: 120, padding: '8px 10px', borderRadius: 8, background: 'var(--pink-a08-3)', border: '1px solid var(--pink-a2-3)' }}>
                            <div style={{ fontSize: 9, color: 'var(--ink-4)', fontWeight: 700, marginBottom: 3 }}>{d.source_a}</div>
                            <div style={{ fontSize: 12, color: 'var(--danger)', fontWeight: 700 }}>{d.value_a}</div>
                          </div>
                        )}
                        {d.source_b && d.value_b && (
                          <div style={{ flex: 1, minWidth: 120, padding: '8px 10px', borderRadius: 8, background: 'var(--warn-a08-2)', border: '1px solid var(--danger-a08-2)' }}>
                            <div style={{ fontSize: 9, color: 'var(--ink-4)', fontWeight: 700, marginBottom: 3 }}>{d.source_b}</div>
                            <div style={{ fontSize: 12, color: 'var(--warn)', fontWeight: 700 }}>{d.value_b}</div>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Meta */}
                    <div style={{ display: 'flex', gap: 12, marginTop: 10, fontSize: 10, color: 'var(--ink-4)', flexWrap: 'wrap' }}>
                      <span><Clock style={{ width: 9, height: 9, display: 'inline', marginLeft: 2 }} />اكتشف: {new Date(d.first_detected_at).toLocaleDateString('en-GB')}</span>
                      {d.field_name && <span>الحقل: {d.field_name}</span>}
                    </div>

                    {/* Actions */}
                    <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
                      <button
                        onClick={() => resolve(d.id, 'resolved')}
                        style={{ padding: '5px 12px', borderRadius: 7, background: 'var(--success-wash)', border: '1px solid var(--success-line)', color: 'var(--success)', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}
                      >
                        تم الحل
                      </button>
                      <button
                        onClick={() => resolve(d.id, 'ignored')}
                        style={{ padding: '5px 12px', borderRadius: 7, background: 'var(--ink-wash-3)', border: '1px solid var(--ink-wash-6)', color: 'var(--ink-4)', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}
                      >
                        تجاهل
                      </button>
                      <button
                        onClick={() => resolve(d.id, 'false_positive')}
                        style={{ padding: '5px 12px', borderRadius: 7, background: 'var(--ink-wash-3)', border: '1px solid var(--ink-wash-6)', color: 'var(--ink-4)', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}
                      >
                        إيجابية كاذبة
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
    </div>
  );
}
