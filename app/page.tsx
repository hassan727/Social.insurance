'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import Navbar from '@/components/Navbar';
import {
  Users, ShieldCheck, AlertTriangle, GitMerge, FileSpreadsheet,
  UploadCloud, Search, ArrowUpRight, CheckCircle2, TrendingUp,
  Building2, Activity, Sparkles, Sliders, ChevronLeft, Database
} from 'lucide-react';

interface DashboardStats {
  totalEmployees: number;
  egCount: number;
  mgCount: number;
  activeCount: number;
  insuredCount: number;
  openDiscrepancies: number;
  criticalDiscrepancies: number;
  pendingMatches: number;
}

export default function HomePage() {
  const [stats, setStats] = useState<DashboardStats>({
    totalEmployees: 0,
    egCount: 0,
    mgCount: 0,
    activeCount: 0,
    insuredCount: 0,
    openDiscrepancies: 0,
    criticalDiscrepancies: 0,
    pendingMatches: 0,
  });
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    async function loadStats() {
      try {
        const [empRes, dqRes, matchRes] = await Promise.allSettled([
          fetch('/api/employee?limit=1'),
          fetch('/api/data-quality'),
          fetch('/api/matching-review?status=pending&limit=1'),
        ]);

        let empData: any = {};
        if (empRes.status === 'fulfilled' && empRes.value.ok) {
          empData = await empRes.value.json();
        }

        let dqData: any = {};
        if (dqRes.status === 'fulfilled' && dqRes.value.ok) {
          dqData = await dqRes.value.json();
        }

        let matchData: any = {};
        if (matchRes.status === 'fulfilled' && matchRes.value.ok) {
          matchData = await matchRes.value.json();
        }

        const countsByAccount = empData.stats?.by_account || {};
        const countsByStatus = empData.stats?.by_status || {};
        const countsByInsurance = empData.stats?.by_insurance || {};

        setStats({
          totalEmployees: empData.total || 0,
          egCount: countsByAccount['E.G'] || 0,
          mgCount: countsByAccount['m.g'] || 0,
          // The counters read the axes, not the sheet's words (Hassan, 2026-12-15):
          // active comes from payroll presence, insurance from the official sources.
          activeCount: empData.aggregates?.by_activity?.active ?? empData.stats?.by_activity?.active ?? 0,
          insuredCount: empData.aggregates?.by_insurance?.insured ?? 0,
          openDiscrepancies: dqData.stats?.total_open || 0,
          criticalDiscrepancies: dqData.stats?.by_severity?.critical || 0,
          pendingMatches: matchData.count || 0,
        });
      } catch (e) {
        console.error('Failed to load dashboard stats:', e);
      } finally {
        setLoading(false);
      }
    }
    loadStats();
  }, []);

  return (
    <div style={{ minHeight: '100vh', background: 'var(--ink-tone-2)', color: 'var(--surface-2)', paddingBottom: 60 }} dir="rtl">
      <Navbar />

      <main style={{ maxWidth: 1400, margin: '0 auto', padding: '36px 24px' }}>
        {/* Hero Section */}
        <div style={{ marginBottom: 36, position: 'relative' }}>
          <div style={{
            position: 'absolute', top: -50, right: 100, width: 400, height: 250,
            background: 'transparent',
            pointerEvents: 'none', filter: 'blur(40px)',
          }} />

          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12 }}>
            <span style={{
              display: 'inline-flex', alignItems: 'center', gap: 6,
              background: 'var(--primary-soft-a15)', border: '1px solid var(--primary-soft-a3-3)',
              color: 'var(--primary-2)', padding: '4px 12px', borderRadius: 9999, fontSize: 12, fontWeight: 800,
            }}>
              <Sparkles style={{ width: 13, height: 13 }} />
              منظومة إيجيبت جاس المتكاملة لإدارة وتدقيق الموارد البشرية والتأمينات
            </span>
          </div>

          <h1 style={{ fontSize: 32, fontWeight: 900, margin: '0 0 10px', color: 'var(--white)', letterSpacing: '-0.5px' }}>
            لوحة القيادة الذكية والمؤشرات التنفيذية
          </h1>
          <p style={{ fontSize: 15, color: 'var(--text-faint)', margin: 0, maxWidth: 800, lineHeight: 1.6 }}>
            قاعدة بيانات موحدة تربط كافة ملفات الإكسيل (Database, Social Insurance, Medical, Payroll, Archives) في سجل متكامل لكل موظف مع كشف التعارضات آنياً ومطابقة هرمية بالبيانات (رقم قومي / كود / تأمين / اسم).
          </p>
        </div>

        {/* Executive KPI Grid */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 16, marginBottom: 32 }}>
          {/* Card 1: Total Employees */}
          <div style={{ background: 'var(--on-dark-wash-1)', border: '1px solid var(--on-dark-wash)', borderRadius: 18, padding: 20 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
              <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-faint)' }}>إجمالي الموظفين</span>
              <div style={{ width: 36, height: 36, borderRadius: 10, background: 'var(--primary-soft-a15)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <Users style={{ width: 18, height: 18, color: 'var(--primary-soft-tone-1)' }} />
              </div>
            </div>
            <div style={{ fontSize: 30, fontWeight: 900, color: 'var(--white)', fontFamily: 'monospace' }}>
              {loading ? 'جارٍ التحميل…' : stats.totalEmployees.toLocaleString()}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 8, fontSize: 12, color: 'var(--success-tone-2)' }}>
              <TrendingUp style={{ width: 14, height: 14 }} /> قاعدة بيانات موحدة
            </div>
          </div>

          {/* Card 2: E.G Account */}
          <div style={{ background: 'var(--on-dark-wash-1)', border: '1px solid var(--on-dark-wash)', borderRadius: 18, padding: 20 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
              <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-faint)' }}>الشركة غاز مصر (E.G)</span>
              <div style={{ width: 36, height: 36, borderRadius: 10, background: 'var(--sky-a15)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <Building2 style={{ width: 18, height: 18, color: 'var(--accent-sky)' }} />
              </div>
            </div>
            <div style={{ fontSize: 30, fontWeight: 900, color: 'var(--accent-sky)', fontFamily: 'monospace' }}>
              {loading ? 'جارٍ التحميل…' : stats.egCount.toLocaleString()}
            </div>
            <div style={{ marginTop: 8, fontSize: 12, color: 'var(--text-muted)' }}>
              الشركات منفصلة
            </div>
          </div>

          {/* Card 3: m.g Account */}
          <div style={{ background: 'var(--on-dark-wash-1)', border: '1px solid var(--on-dark-wash)', borderRadius: 18, padding: 20 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
              <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-faint)' }}>الشركة مودرن جاز (m.g)</span>
              <div style={{ width: 36, height: 36, borderRadius: 10, background: 'var(--violet-a15-2)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <Building2 style={{ width: 18, height: 18, color: 'var(--violet-tone-2)' }} />
              </div>
            </div>
            <div style={{ fontSize: 30, fontWeight: 900, color: 'var(--violet-tone-2)', fontFamily: 'monospace' }}>
              {loading ? 'جارٍ التحميل…' : stats.mgCount.toLocaleString()}
            </div>
            <div style={{ marginTop: 8, fontSize: 12, color: 'var(--text-muted)' }}>
              الشركات منفصلة
            </div>
          </div>

          {/* Card 4: Insured Employees */}
          <div style={{ background: 'var(--on-dark-wash-1)', border: '1px solid var(--on-dark-wash)', borderRadius: 18, padding: 20 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
              <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-faint)' }}>المؤمن عليهم</span>
              <div style={{ width: 36, height: 36, borderRadius: 10, background: 'var(--success-a15)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <ShieldCheck style={{ width: 18, height: 18, color: 'var(--success-tone-2)' }} />
              </div>
            </div>
            <div style={{ fontSize: 30, fontWeight: 900, color: 'var(--success-tone-2)', fontFamily: 'monospace' }}>
              {loading ? 'جارٍ التحميل…' : stats.insuredCount.toLocaleString()}
            </div>
            <div style={{ marginTop: 8, fontSize: 12, color: 'var(--text-muted)' }}>
              تأمينات اجتماعية نشطة
            </div>
          </div>
        </div>

        {/* Quality & Conflicts Alert Bar */}
        {(stats.openDiscrepancies > 0 || stats.pendingMatches > 0) && (
          <div style={{
            background: stats.criticalDiscrepancies > 0 ? 'var(--danger-a08)' : 'var(--warn-a08)',
            border: `1px solid ${stats.criticalDiscrepancies > 0 ? 'var(--danger-a25)' : 'var(--warn-a25-2)'}`,
            borderRadius: 16,
            padding: '16px 20px',
            marginBottom: 32,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 16,
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <div style={{
                width: 38, height: 38, borderRadius: 10,
                background: stats.criticalDiscrepancies > 0 ? 'var(--danger-a2)' : 'var(--warn-a2)',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
              }}>
                <AlertTriangle style={{ width: 20, height: 20, color: stats.criticalDiscrepancies > 0 ? 'var(--danger-tone-1)' : 'var(--warn-tone-1)' }} />
              </div>
              <div>
                <div style={{ fontSize: 15, fontWeight: 800, color: 'var(--white)' }}>
                  تنبيه جودة البيانات: تم اكتشاف {stats.openDiscrepancies} تعارض {stats.criticalDiscrepancies > 0 ? `(منها ${stats.criticalDiscrepancies} حرج)` : ''}
                  {stats.pendingMatches > 0 ? ` و ${stats.pendingMatches} حالة مطابقة معلقة` : ''}
                </div>
                <div style={{ fontSize: 12, color: 'var(--text-faint)', marginTop: 2 }}>
                  يوجد تباين بين ورقات التأمينات أو الأرشيف وقاعدة البيانات يحتاج مراجعة فورية
                </div>
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <Link
                href="/data-quality"
                style={{
                  display: 'flex', alignItems: 'center', gap: 6,
                  padding: '8px 16px', borderRadius: 8,
                  background: 'var(--danger-tone-1)', color: 'var(--white)', fontSize: 13, fontWeight: 700,
                  textDecoration: 'none',
                }}
              >
                فحص التعارضات <ChevronLeft style={{ width: 14, height: 14 }} />
              </Link>
              {stats.pendingMatches > 0 && (
                <Link
                  href="/matching-review"
                  style={{
                    display: 'flex', alignItems: 'center', gap: 6,
                    padding: '8px 16px', borderRadius: 8,
                    background: 'var(--white-a1)', color: 'var(--white)', fontSize: 13, fontWeight: 700,
                    textDecoration: 'none',
                  }}
                >
                  مراجعة المطابقة
                </Link>
              )}
            </div>
          </div>
        )}

        {/* Feature Navigation Cards */}
        <div style={{ marginBottom: 16 }}>
          <h2 style={{ fontSize: 20, fontWeight: 800, color: 'var(--white)', margin: '0 0 16px' }}>
            بوابات النظام والعمليات الرئيسية
          </h2>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 20 }}>
            {/* Module 1: Employees Directory */}
            <Link
              href="/employees"
              style={{ textDecoration: 'none' }}
              className="glass-card-hover"
            >
              <div style={{ background: 'var(--on-dark-wash-1)', border: '1px solid var(--on-dark-wash)', borderRadius: 18, padding: 24, height: '100%' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
                  <div style={{ width: 44, height: 44, borderRadius: 12, background: 'var(--primary-soft-a2)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <Users style={{ width: 22, height: 22, color: 'var(--primary-soft-tone-1)' }} />
                  </div>
                  <ArrowUpRight style={{ width: 18, height: 18, color: 'var(--text-muted)' }} />
                </div>
                <h3 style={{ fontSize: 17, fontWeight: 800, color: 'var(--white)', margin: '0 0 6px' }}>
                  دليل وسجل الموظفين الموحد
                </h3>
                <p style={{ fontSize: 13, color: 'var(--text-faint)', margin: 0, lineHeight: 1.5 }}>
                  استعراض جميع الموظفين مع فلاتر الشركة والوظيفة وحالة العمل، والاطلاع على الملف الموحد 360° لكل موظف.
                </p>
              </div>
            </Link>

            {/* Module 2: 360 Lookup */}
            <Link
              href="/lookup"
              style={{ textDecoration: 'none' }}
              className="glass-card-hover"
            >
              <div style={{ background: 'var(--on-dark-wash-1)', border: '1px solid var(--on-dark-wash)', borderRadius: 18, padding: 24, height: '100%' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
                  <div style={{ width: 44, height: 44, borderRadius: 12, background: 'var(--violet-a2)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <Search style={{ width: 22, height: 22, color: 'var(--violet-tone-2)' }} />
                  </div>
                  <ArrowUpRight style={{ width: 18, height: 18, color: 'var(--text-muted)' }} />
                </div>
                <h3 style={{ fontSize: 17, fontWeight: 800, color: 'var(--white)', margin: '0 0 6px' }}>
                  استدعاء وتدقيق موظف
                </h3>
                <p style={{ fontSize: 13, color: 'var(--text-faint)', margin: 0, lineHeight: 1.5 }}>
                  بحث فوري بالرقم القومي أو الكود أو الاسم، وسحب بيانات الموظف من كافة الورقةات التاريخية والمالية.
                </p>
              </div>
            </Link>

            {/* Module 3: Dynamic Report Builder */}
            <Link
              href="/report-builder"
              style={{ textDecoration: 'none' }}
              className="glass-card-hover"
            >
              <div style={{ background: 'var(--on-dark-wash-1)', border: '1px solid var(--on-dark-wash)', borderRadius: 18, padding: 24, height: '100%' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
                  <div style={{ width: 44, height: 44, borderRadius: 12, background: 'var(--info-a2)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <Sliders style={{ width: 22, height: 22, color: 'var(--info-tone-1)' }} />
                  </div>
                  <ArrowUpRight style={{ width: 18, height: 18, color: 'var(--text-muted)' }} />
                </div>
                <h3 style={{ fontSize: 17, fontWeight: 800, color: 'var(--white)', margin: '0 0 6px' }}>
                  مصنع التقارير الديناميكي
                </h3>
                <p style={{ fontSize: 13, color: 'var(--text-faint)', margin: 0, lineHeight: 1.5 }}>
                  تصميم استعلامات مخصصة، اختيار الأعمدة، إضافة شروط الفلترة المتقدمة، وتصدير إكسيل بنقرة واحدة.
                </p>
              </div>
            </Link>

            {/* Module 4: Data Quality */}
            <Link
              href="/data-quality"
              style={{ textDecoration: 'none' }}
              className="glass-card-hover"
            >
              <div style={{ background: 'var(--on-dark-wash-1)', border: '1px solid var(--on-dark-wash)', borderRadius: 18, padding: 24, height: '100%' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
                  <div style={{ width: 44, height: 44, borderRadius: 12, background: 'var(--warn-a2)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <AlertTriangle style={{ width: 22, height: 22, color: 'var(--warn-tone-1)' }} />
                  </div>
                  <ArrowUpRight style={{ width: 18, height: 18, color: 'var(--text-muted)' }} />
                </div>
                <h3 style={{ fontSize: 17, fontWeight: 800, color: 'var(--white)', margin: '0 0 6px' }}>
                  مركز جودة البيانات والتعارضات
                </h3>
                <p style={{ fontSize: 13, color: 'var(--text-faint)', margin: 0, lineHeight: 1.5 }}>
                  فحص تلقائي يكشف تناقضات حالة العمل، الأرقام القومية المكررة، غياب الأرقام التأمينية، وفجوات الاشتراك.
                </p>
              </div>
            </Link>

            {/* Module 5: Matching Review */}
            <Link
              href="/matching-review"
              style={{ textDecoration: 'none' }}
              className="glass-card-hover"
            >
              <div style={{ background: 'var(--on-dark-wash-1)', border: '1px solid var(--on-dark-wash)', borderRadius: 18, padding: 24, height: '100%' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
                  <div style={{ width: 44, height: 44, borderRadius: 12, background: 'var(--pink-a2)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <GitMerge style={{ width: 22, height: 22, color: 'var(--pink-tone-1)' }} />
                  </div>
                  <ArrowUpRight style={{ width: 18, height: 18, color: 'var(--text-muted)' }} />
                </div>
                <h3 style={{ fontSize: 17, fontWeight: 800, color: 'var(--white)', margin: '0 0 6px' }}>
                  مراجعة المطابقة والربط الذكي
                </h3>
                <p style={{ fontSize: 13, color: 'var(--text-faint)', margin: 0, lineHeight: 1.5 }}>
                  مراجعة بشرية سريعة لدمج الحالات غير المؤكدة بدقة، أو اعتماد السجلات الجديدة كأشخاص منفصلين.
                </p>
              </div>
            </Link>

            {/* Module 6: Smart Import */}
            <Link
              href="/smart-import"
              style={{ textDecoration: 'none' }}
              className="glass-card-hover"
            >
              <div style={{ background: 'var(--on-dark-wash-1)', border: '1px solid var(--on-dark-wash)', borderRadius: 18, padding: 24, height: '100%' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
                  <div style={{ width: 44, height: 44, borderRadius: 12, background: 'var(--success-wash-2)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <UploadCloud style={{ width: 22, height: 22, color: 'var(--success-tone-2)' }} />
                  </div>
                  <ArrowUpRight style={{ width: 18, height: 18, color: 'var(--text-muted)' }} />
                </div>
                <h3 style={{ fontSize: 17, fontWeight: 800, color: 'var(--white)', margin: '0 0 6px' }}>
                  مركز الاستيراد الذكي
                </h3>
                <p style={{ fontSize: 13, color: 'var(--text-faint)', margin: 0, lineHeight: 1.5 }}>
                  رفع ورقات إكسيل متعددة الأوراق مع التعرف التلقائي على الأعمدة وحماية البيانات من الكتابة العشوائية.
                </p>
              </div>
            </Link>
          </div>
        </div>
      </main>
    </div>
  );
}
