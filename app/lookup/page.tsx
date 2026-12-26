'use client';

import { useState, useEffect, useRef, useTransition, useCallback } from 'react';
import {
  Search, User, Calendar, AlertTriangle, CheckCircle2, XCircle,
  FileText, Clock, Building2, FileSpreadsheet, AlertCircle, Briefcase,
  History, Layers, Copy, Sparkles, ShieldCheck, X, ChevronLeft, Download,
  CreditCard, HeartPulse, FolderCheck, AlertOctagon, HelpCircle, FileCheck, Check,
  Phone, MapPin, Building, Award, ShieldAlert, BadgeCheck, Stethoscope, Landmark
} from 'lucide-react';
import { toast } from 'sonner';
import { dmy } from '@/lib/dates';
import { motion, AnimatePresence } from 'framer-motion';
import * as XLSX from 'xlsx';
import type { SearchCandidate, EmployeeDetailsResult, MonthAvailability } from '@/lib/lookupService';
import { monthSourceLabel, monthStatusPhrase, type MonthSource } from '@/lib/monthLighting';
import { computeS1Date } from '@/lib/subscriptionDates';
import { searchIsReady } from '@/lib/searchInput';
import { resolveChips, activityFromText, isDangerCard, DANGER_CARD_CLASS } from '@/lib/employeeState';
import StatusChips from '@/components/StatusChips';
import UnifiedEmployeeCard from '@/components/UnifiedEmployeeCard';
import WaradCards from '@/components/WaradCards';
import EmployeeChecklistPanel from '@/components/EmployeeChecklistPanel';

function headerStateOf(details: EmployeeDetailsResult) {
  return resolveChips({
    resigned: details.resignation?.found,
    resignationDate: details.resignation?.resignation_date ?? null,
    insuranceStatus: (details.incomingInsurance?.record?.insurance_status as string | undefined) || (details.masterStatus?.insuranceValue as string | undefined),
    insurance: details.insurance,
    activity: details.activity?.state,
  });
}

import SearchOperationsLogPanel from '@/components/SearchOperationsLogPanel';
import { todayInSheets } from '@/lib/dateOnly';

/* ─── Status helpers ─── */
// The colors are keyed on the month's own words, produced by the single
// formatter in lib/monthLighting.ts, never on a word inside a phrase.
// A month in one sheet only keeps the brand tint it always had; «مرتبات وتأمينات»
// stays neutral, as it always has, until the owner rules on a color for it.
function getStatusCfg(status: string) {
  if (status === monthSourceLabel('payroll') || status === monthSourceLabel('insurance'))
    return { cardCls: 'status-info', badgeCls: 'badge-brand', Icon: FileSpreadsheet, iconColor: 'var(--primary)' };
  if (status.includes('غير مستورد'))
    return { cardCls: 'status-neutral', badgeCls: 'badge-slate', Icon: AlertCircle, iconColor: 'var(--ink-4)' };
  return { cardCls: 'status-neutral', badgeCls: 'badge-slate', Icon: AlertCircle, iconColor: 'var(--ink-4)' };
}

/* ─── Copyable data row ─── */
function DataRow({ label, value, mono = false, accent, hint }: {
  label: string; value?: unknown; mono?: boolean; accent?: string; hint?: string;
}) {
  const strVal = value != null ? String(value) : '';
  const [copied, setCopied] = useState(false);
  return (
    <div
      style={{ padding: '14px 16px', borderRadius: 14, background: 'var(--ink-wash-2)', border: '1px solid var(--ink-wash-7)', position: 'relative' }}
      className="glass-card-hover"
      onMouseEnter={(e) => {
        const b = e.currentTarget.querySelector<HTMLElement>('.copy-btn');
        if (b) b.style.opacity = '1';
      }}
      onMouseLeave={(e) => {
        const b = e.currentTarget.querySelector<HTMLElement>('.copy-btn');
        if (b) b.style.opacity = '0';
      }}
    >
      <p style={{ fontSize: 11, fontWeight: 800, color: 'var(--ink-1)', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: 6 }}>{label}</p>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <span
          className={mono ? 'font-mono-pro' : ''}
          style={{ fontSize: 14, fontWeight: 700, color: strVal ? (accent || 'var(--ink-0)') : 'var(--ink-4)', fontStyle: strVal ? 'normal' : 'italic', wordBreak: 'break-all' }}
        >
          {strVal || '--'}
        </span>
        {strVal && (
          <button
            className="copy-btn"
            type="button"
            aria-label={`نسخ ${label}`}
            title={`نسخ ${label}`}
            onClick={() => { navigator.clipboard.writeText(strVal); setCopied(true); setTimeout(() => setCopied(false), 1800); }}
            style={{ flexShrink: 0, opacity: 0, transition: 'opacity 0.2s', background: copied ? 'var(--success-wash)' : 'var(--ink-wash-4)', border: 'none', borderRadius: 8, padding: 6, cursor: 'pointer', color: copied ? 'var(--success)' : 'var(--ink-3)', display: 'flex' }}
          >
            {copied ? <CheckCircle2 style={{ width: 14, height: 14 }} /> : <Copy style={{ width: 14, height: 14 }} />}
          </button>
        )}
      </div>
      {hint && (
        <div style={{ fontSize: 10, color: 'var(--ink-4)', marginTop: 4 }}>{hint}</div>
      )}
    </div>
  );
}

/* ─── Copyable Cell Number / Value (White text + Copy button) ─── */
function CopyableCellNumber({ value, label }: { value?: string | number | null; label?: string }) {
  const [copied, setCopied] = useState(false);
  const str = value && value !== '—' ? String(value).trim() : '';

  if (!str) return null;

  return (
    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
      <span className="font-mono-pro" style={{ color: 'var(--ink-0)', fontWeight: 800, fontSize: 13, letterSpacing: '0.02em' }}>
        {str}
      </span>
      <button
        type="button"
        aria-label={`نسخ ${label || 'الرقم'}`}
        onClick={(e) => {
          e.stopPropagation();
          navigator.clipboard.writeText(str);
          setCopied(true);
          toast.success(`تم نسخ ${label || 'الرقم'}: ${str}`);
          setTimeout(() => setCopied(false), 1500);
        }}
        style={{
          background: copied ? 'var(--success-a25-2)' : 'var(--ink-wash-5)',
          border: `1px solid ${copied ? 'var(--success)' : 'var(--ink-wash-9)'}`,
          borderRadius: 6,
          padding: '2px 5px',
          cursor: 'pointer',
          color: copied ? 'var(--success)' : 'var(--ink-0)',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          transition: 'all 0.15s ease',
        }}
        title={`نسخ ${label || 'الرقم'}`}
      >
        {copied ? (
          <Check style={{ width: 11, height: 11, color: 'var(--success)' }} />
        ) : (
          <Copy style={{ width: 11, height: 11, color: 'var(--ink-0)' }} />
        )}
      </button>
    </div>
  );
}

function FieldCard({ label, children, accent, span, nowrap }: { label: string; children: React.ReactNode; accent?: string; span?: number; nowrap?: boolean }) {
  return (
    <div className="field-box" style={{
      background: 'var(--ink-wash-1)',
      borderRadius: 12,
      padding: '8px 12px',
      minWidth: 0,
      gridColumn: span ? ('span ' + span) : undefined,
    }}>
      <div style={{ fontSize: 10, color: accent || 'var(--ink-4)', marginBottom: 4, fontWeight: 700 }}>{label}</div>
      <div style={{ minWidth: 0, overflowWrap: nowrap ? 'normal' : 'anywhere', whiteSpace: nowrap ? 'nowrap' : undefined }}>{children}</div>
    </div>
  );
}

/* Insurance profession you can edit straight on the employee card (Hassan 2026-11-28).
   Saves to employees_master.insurance_job_title through /api/lookup/update-ins-job. */
function InsJobEditField({ value, saving, onSave, placeholder, mono, label = 'الوظيفة في التأمينات' }: { value?: string | null; saving: boolean; onSave: (v: string) => void; placeholder?: string; mono?: boolean; label?: string }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const save = () => {
    const v = draft.trim();
    if (!v) { toast.warning(`أدخل ${label} أولًا`); return; }
    onSave(v);
    setEditing(false);
  };
  if (!editing) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <span style={{ fontSize: 11, fontWeight: 800, color: value ? 'var(--ink-0)' : 'var(--ink-4)', whiteSpace: 'normal', overflowWrap: 'anywhere' }}>{value || ''}</span>
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); setDraft(value || ''); setEditing(true); }}
          title={`تعديل ${label} — يُحفظ في السجل الأساسي للموظف (ملف الموظف)`}
          aria-label={`تعديل ${label}`}
          style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '2px 8px', borderRadius: 8, fontSize: 10, fontWeight: 800, background: 'var(--warn-wash)', border: '1px solid var(--warn-a5)', color: 'var(--warn)', cursor: 'pointer', flexShrink: 0 }}
        >
          ✏️ تعديل
        </button>
      </div>
    );
  }
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 5 }} onClick={(e) => e.stopPropagation()}>
      <input
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } if (e.key === 'Escape') setEditing(false); }}
        autoFocus
        placeholder={placeholder || `اكتب ${label}…`}
        aria-label={`قيمة ${label}`}
        className="input-dark"
        style={{ fontSize: 11, padding: '4px 8px', borderRadius: 8, minWidth: 130, flex: 1 }}
      />
      <button type="button" disabled={saving} onClick={save} aria-label={`حفظ ${label}`} style={{ padding: '4px 10px', borderRadius: 8, fontSize: 10, fontWeight: 800, background: 'var(--success)', color: 'var(--white)', border: 'none', cursor: 'pointer', flexShrink: 0 }}>{saving ? '…' : 'حفظ'}</button>
      <button type="button" onClick={() => setEditing(false)} aria-label="إلغاء التعديل" style={{ padding: '4px 8px', borderRadius: 8, fontSize: 10, fontWeight: 800, background: 'var(--ink-wash-5)', color: 'var(--ink-2)', border: '1px solid var(--ink-wash-8)', cursor: 'pointer', flexShrink: 0 }}>إلغاء</button>
    </div>
  );
}


export default function LookupPage() {
  const [query, setQuery] = useState('');
  const [candidates, setCandidates] = useState<SearchCandidate[]>([]);
  // Interactive S1: per-employee month for the S1 start date. Pick an employee card
  // (circle on the card), then a green month at the top applies to that employee only.
  // In-memory only: no override = default (first joint month).
  const [s1EmpMonths, setS1EmpMonths] = useState<Record<string, { year: number; month: number }>>({});
  const [s1EmpSel, setS1EmpSel] = useState<string | null>(null);
  // Editable insurance profession per employee (Hassan, 2026-11-28): saved directly to
  // employees_master.insurance_job_title via /api/lookup/update-ins-job. Payroll
  // profession, sheets and the search log are never touched; a new official print
  // import keeps its behavior and may overwrite the value (his decision).
  const [insJobEditing, setInsJobEditing] = useState<string | null>(null);
  const [insJobDraft, setInsJobDraft] = useState('');
  const [insJobSaving, setInsJobSaving] = useState(false);

  // Phone / insurance number edited from the card: same route, same history, same rule
  // (uploads only fill while empty; only this manual edit changes a filled value).
  const saveMasterField = async (candId: string, nid: string, field: 'phone_number' | 'insurance_number', value: string) => {
    if (!nid) return;
    const v = value.trim();
    if (!v) { toast.warning('أدخل القيمة أولًا'); return; }
    setInsJobSaving(true);
    try {
      const res = await fetch('/api/lookup/update-ins-job', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ national_id: nid, field, value: v }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) { toast.error(data.error || 'حصل خطأ أثناء الحفظ'); return; }
      setCandidates((prev) => prev.map((x) => (x.id === candId ? { ...x, [field]: v } : x)));
      setSelectedCandidate((prev) => (prev && (prev.id === candId || prev.national_id === nid) ? { ...prev, [field]: v } : prev));
      toast.success('حُفظ في ملف الموظف');
    } catch {
      toast.error('حصل خطأ أثناء الحفظ');
    } finally {
      setInsJobSaving(false);
    }
  };

  const saveInsJobEdit = async (candId: string, nid: string, value: string) => {
    if (!nid) return;
    const v = value.trim();
    if (!v) {
      toast.warning('أدخل الوظيفة في التأمينات أولًا');
      return;
    }
    setInsJobSaving(true);
    try {
      const res = await fetch('/api/lookup/update-ins-job', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ national_id: nid, insurance_job_title: v }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        toast.error(data.error || 'حصل خطأ أثناء الحفظ');
        return;
      }
      setCandidates((prev) => prev.map((x) => (x.id === candId ? { ...x, insurance_job_title: v } : x)));
      setSelectedCandidate((prev) => (prev && (prev.id === candId || prev.national_id === nid) ? { ...prev, insurance_job_title: v } : prev));
      setInsJobEditing(null);
      toast.success('حُفظت الوظيفة في التأمينات في ملف الموظف');
    } catch {
      toast.error('حصل خطأ أثناء الحفظ');
    } finally {
      setInsJobSaving(false);
    }
  };
  const [searching, setSearching] = useState(false);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [searchTargetPeriod, setSearchTargetPeriod] = useState<string>('auto'); // 'auto' or 'YYYY-M'
  const [selectedCandidate, setSelectedCandidate] = useState<SearchCandidate | null>(null);
  const [details, setDetails] = useState<EmployeeDetailsResult | null>(null);
  const [activeProfileTab, setActiveProfileTab] = useState<'unified' | 'timeline'>('unified');
  const [loadingDetails, setLoadingDetails] = useState(false);
  const [availablePeriods, setAvailablePeriods] = useState<MonthAvailability[]>([]);
  const [selectedYear, setSelectedYear] = useState<number>(new Date().getFullYear());
  const [selectedMonth, setSelectedMonth] = useState<number>(new Date().getMonth() + 1);
  const [, startTransition] = useTransition();
  const [exportingHistory, setExportingHistory] = useState(false);
  const [searchAccount, setSearchAccount] = useState<string>('all');
  const [searchMode, setSearchMode] = useState<'nid' | 'code' | 'name'>('nid');
  const [accountOptions, setAccountOptions] = useState<{ account_code: string; account_name: string }[]>([]);
  useEffect(() => {
    fetch('/api/lookup/search?list=accounts')
      .then((r) => r.json())
      .then((d) => { if (d?.success) setAccountOptions(d.accounts || []); })
      .catch(() => { /* dropdown keeps "all" */ });
  }, []);
  const [searchPurpose, setSearchPurpose] = useState<'general' | 's1' | 's6' | 'details' | 'discrepancy' | 'supplied' | 'archives'>('general');
  // A national id that does not hold together is a search signal, not a dead end
  // (Hassan, 2026-12-15): the answer says which id was used instead, and the
  // screen shows it instead of silently swapping the person.
  const [nidCorrection, setNidCorrection] = useState<{ searched: string; corrected_national_id: string | null; source: string[]; codes: string[] } | null>(null);
  const [viewMode, setViewMode] = useState<'lookup' | 'operations_log'>('lookup');
  const [todayOpsCount, setTodayOpsCount] = useState<number>(0);

  // Hassan (2026-11-28): once a search is open, the hero collapses into ONE sticky toolbar row
  // (search box + month + purpose + operations log) so the employee cards are visible without
  // scrolling. Nothing is removed: every month, every purpose and the operations log stay
  // reachable from the compact toolbar, and the full results card can be re-opened.
  const [showResultsCardBody, setShowResultsCardBody] = useState<boolean>(false);
  const heroRef = useRef<HTMLDivElement | null>(null);
  const [heroH, setHeroH] = useState<number>(0);
  const compactSearch = !loadingDetails && (candidates.length > 0 || !!details);

  useEffect(() => {
    if (!compactSearch) { setHeroH(0); return; }
    const el = heroRef.current;
    if (!el) return;
    const measure = () => setHeroH(el.offsetHeight);
    measure();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    if (ro) ro.observe(el);
    return () => { if (ro) ro.disconnect(); };
  }, [compactSearch, candidates.length, details, searchPurpose, searchTargetPeriod]);
  const timerRef = useRef<NodeJS.Timeout | null>(null);
  const searchContainerRef = useRef<HTMLDivElement>(null);

  const refreshTodayOpsCount = useCallback(() => {
    fetch('/api/lookup/search-history?limit=1&date=today')
      .then((r) => r.json())
      .then((d) => {
        if (d.success && d.stats) setTodayOpsCount(d.stats.today);
      })
      .catch(() => { });
  }, []);

  useEffect(() => {
    refreshTodayOpsCount();
  }, [refreshTodayOpsCount]);

  const handleSelectEmployeeFromLog = (emp: { national_id?: string; employee_code?: string; employee_name?: string }) => {
    setViewMode('lookup');
    const natId = emp.national_id?.trim() || '';
    if (natId && natId.length === 14) {
      setQuery(natId);
      handleSearchImmediate(natId, 'auto');
    } else {
      toast.warning('الموظف المحدد ليس له رقم قومي مكون من 14 رقمًا، ولا يمكن الاستعلام المباشر عنه');
    }
  };

  useEffect(() => {
    fetch('/api/lookup/periods')
      .then((r) => r.json())
      .then((d) => {
        if (d.success && d.periods.length > 0) {
          setAvailablePeriods(d.periods);
          setSelectedYear(d.periods[0].year);
          setSelectedMonth(d.periods[0].month);
        }
      }).catch(console.error);
  }, []);

  // Close dropdown on click outside
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (searchContainerRef.current && !searchContainerRef.current.contains(event.target as Node)) {
        setDropdownOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, []);

  const buildSearchUrl = (val: string, periodVal: string = searchTargetPeriod) => {
    let url = `/api/lookup/search?q=${encodeURIComponent(val.trim())}&purpose=${encodeURIComponent(searchPurpose)}`;
    if (periodVal !== 'auto') {
      const [y, m] = periodVal.split('-');
      if (y && m) url += `&year=${y}&month=${m}`;
    }
    url += `&account=${searchAccount}`;
    url += `&smode=${searchMode}`;
    return url;
  };

  // ── One search at a time, newest wins ────────────────────────────────────
  // Hassan, 2026-12-07: typing a national id sometimes showed a wrong employee
  // first and then the right one. Two things caused it: the box searched while
  // the id was still incomplete (a partial id matched other people), and an
  // older answer that came back late could replace the newer one. Both are
  // closed here: a national id is searched only when it is complete, and only
  // the answer to the newest query is allowed to reach the screen.
  const searchSeq = useRef(0);
  const searchAbort = useRef<AbortController | null>(null);

  const runSearch = async (val: string, periodVal: string): Promise<{ success?: boolean; results?: SearchCandidate[] } | null> => {
    const seq = ++searchSeq.current;
    searchAbort.current?.abort();
    const ctrl = new AbortController();
    searchAbort.current = ctrl;
    try {
      const res = await fetch(buildSearchUrl(val, periodVal), { signal: ctrl.signal });
      const data = await res.json();
      if (seq !== searchSeq.current) return null; // an older search answered late
      return data;
    } catch {
      return null; // aborted by a newer query, or the network failed
    }
  };

  // A national id is searched only when it is complete: 14 digits, or a pasted
  // list of complete ids (lib/searchInput.ts). Code and name searches still run
  // as you type.
  const queryIsSearchable = (val: string): boolean => searchIsReady(val, searchMode);

  // A card picked from a name / code / partial-ID list is written to the search history with the current
  // purpose, exactly like a full national-ID search is (one row per national ID per day).
  // Cards with no national ID (unlinked payroll) cannot be logged: the history is keyed by national ID.
  const logPickedToHistory = (c: SearchCandidate) => {
    if (c.record_kind !== 'master') return;
    const nid = (c.national_id || '').replace(/\D/g, '');
    if (nid.length !== 14) return;
    fetch(buildSearchUrl(nid, 'auto')).catch(() => { /* history logging must never block opening the card */ });
  };

  /**
   * Nothing searched, nothing on screen. Used whenever the box no longer holds a
   * searchable term, so no result from an earlier term can sit under a new one.
   */
  const clearResults = () => {
    setCandidates([]);
    setDetails(null);
    setSelectedCandidate(null);
    setSearching(false);
    setDropdownOpen(false);
  };

  const handleQueryChange = (val: string, periodVal: string = searchTargetPeriod) => {
    setQuery(val);
    if (timerRef.current) clearTimeout(timerRef.current);

    let currentPeriod = periodVal;
    const digits = val.replace(/\D/g, '');
    const tokens = val.split(/[\r\n,]+/).map(t => t.replace(/\D/g, '')).filter(t => t.length === 14);

    // If input is empty, reset state
    if (val.trim().length === 0) {
      if (searchTargetPeriod !== 'auto') {
        setSearchTargetPeriod('auto');
        currentPeriod = 'auto';
      }
      clearResults();
      return;
    }

    // Never search an incomplete national id: a partial id matches other people
    // and used to flash a wrong employee before the right one. The screen is
    // cleared with it: leaving the previous man's card under a new term made the
    // screen read as if the term had matched him (2026-12-09).
    if (!queryIsSearchable(val)) {
      clearResults();
      return;
    }

    // A complete national id (or a pasted list of them) auto-searches smoothly.
    setSearching(true);
    timerRef.current = setTimeout(async () => {
      const data = await runSearch(val, currentPeriod);
      if (data?.success) {
        const resList = data.results || [];
        setCandidates(resList);
        setDropdownOpen(resList.length > 0);
      }
      setSearching(false);
    }, 200);
  };

  const handleSearchImmediate = async (
    searchTerm?: string,
    periodVal: string = searchTargetPeriod,
    noAutoOpen: boolean = false
  ) => {
    const val = (searchTerm !== undefined ? searchTerm : query).trim();
    if (timerRef.current) clearTimeout(timerRef.current);

    const digits = val.replace(/\D/g, '');
    const tokens = val.split(/[\r\n,]+/).map(t => t.replace(/\D/g, '')).filter(t => t.length === 14);

    if (!queryIsSearchable(val)) {
      toast.info(searchMode === 'nid'
        ? 'اكتب الرقم القومي كامل (14 رقم). البحث برقم ناقص بيجيب موظفين تانيين.'
        : 'اكتب حرفين على الأقل.');
      return;
    }

    setSearching(true);
    setDropdownOpen(false);
    try {
      const data = await runSearch(val, periodVal);
      if (data?.success) {
        const results: SearchCandidate[] = data.results || [];
        setCandidates(results);
        setNidCorrection((data as { national_id_correction?: { searched: string; corrected_national_id: string | null; source: string[]; codes: string[] } }).national_id_correction ?? null);
        refreshTodayOpsCount();
        if (results.length === 0) {
          toast.info('لا توجد نتائج مطابقة');
        } else if (!noAutoOpen && results.length === 1) {
          // Exactly 1 match found - open profile immediately
          logPickedToHistory(results[0]);
          loadEmployeeDetails(results[0]);
          setDropdownOpen(false);
        } else if (!noAutoOpen) {
          // Check for exact match on national_id
          const exactMatch = results.find(
            (c) => c.national_id === digits
          );
          if (exactMatch) {
            loadEmployeeDetails(exactMatch);
            setDropdownOpen(false);
          } else {
            toast.success(`عدد النتائج المطابقة: ${results.length}`);
          }
        } else {
          toast.success(`تم تحديث الجدول بنجاح. عدد النتائج: ${results.length}.`);
        }
      }
    } catch {
      toast.error('خطأ أثناء البحث');
    } finally {
      setSearching(false);
    }
  };

  const handleTargetPeriodChange = (newPeriod: string) => {
    setSearchTargetPeriod(newPeriod);
    let targetY: number | undefined;
    let targetM: number | undefined;
    if (newPeriod !== 'auto') {
      const [y, m] = newPeriod.split('-');
      if (y && m) {
        targetY = parseInt(y, 10);
        targetM = parseInt(m, 10);
        setSelectedYear(targetY);
        setSelectedMonth(targetM);
        toast.info(`شهر الفحص: ${m} / ${y}`);
      }
    } else {
      toast.info('شهر الفحص: أول شهر ظهور (تلقائي)');
    }

    // Per-employee S1 month: the clicked month belongs to the picked employee only.
    const effSelId = s1EmpSel || (candidates.length === 1 ? candidates[0].id : null);
    if (newPeriod !== 'auto') {
      const [yy, mm] = newPeriod.split('-');
      const yNum = parseInt(yy, 10);
      const mNum = parseInt(mm, 10);
      if (effSelId && !isNaN(yNum) && !isNaN(mNum)) {
        setS1EmpMonths((prev) => ({ ...prev, [effSelId]: { year: yNum, month: mNum } }));
      } else if (!effSelId) {
        toast.warning('لتخصيص شهر لموظف: اضغط الدائرة على بطاقته ثم اختر الشهر');
      }
    } else {
      if (effSelId) {
        setS1EmpMonths((prev) => { const n = { ...prev }; delete n[effSelId]; return n; });
      } else {
        setS1EmpMonths({});
      }
    }

    const q = query.trim() || (candidates.length > 0 ? (candidates[0].national_id || '') : '');
    if (q.replace(/\D/g, '').length === 14) {
      handleSearchImmediate(q, newPeriod, true);
    } else if (selectedCandidate && details && targetY && targetM) {
      loadEmployeeDetails(selectedCandidate, targetY, targetM);
    }
  };

  const detailsReq = useRef(0);
  const loadEmployeeDetails = async (c: SearchCandidate, year?: number, month?: number) => {
    const reqId = ++detailsReq.current;
    setLoadingDetails(true);
    setSelectedCandidate(c);
    // Keep candidates so the table of search results stays visible and exportable
    setDropdownOpen(false);

    let y = year;
    let m = month;
    if (y === undefined || m === undefined) {
      if (searchTargetPeriod !== 'auto') {
        const [targetY, targetM] = searchTargetPeriod.split('-');
        y = parseInt(targetY, 10);
        m = parseInt(targetM, 10);
      } else {
        y = c.first_both_year ?? selectedYear;
        m = c.first_both_m ?? selectedMonth;
      }
    }

    setSelectedYear(y);
    setSelectedMonth(m);
    const p = new URLSearchParams();
    if (c.national_id) p.set('national_id', c.national_id);
    if (c.employee_code) p.set('employee_code', c.employee_code);
    if (c.employee_name) p.set('employee_name', c.employee_name);
    if (c.company_account && c.company_account !== '—') p.set('company_account', c.company_account);
    p.set('selected_year', String(y));
    p.set('selected_month', String(m));
    try {
      const res = await fetch(`/api/lookup/details?${p.toString()}`);
      const data = await res.json();
      if (reqId !== detailsReq.current) return;
      if (data.success) {
        // No toast here. Opening a card is not an action that needs confirming:
        // the card on screen is the answer. The old «تم استدعاء: …» line fired on
        // every search-opened card, from a place that owns no action (2026-12-09).
        setDetails(data.details);
      }
    } catch { toast.error('حدث خطأ أثناء جلب البيانات'); }
    finally { if (reqId === detailsReq.current) setLoadingDetails(false); }
  };

  const handlePeriodChange = (y: number, m: number) => {
    setSelectedYear(y); setSelectedMonth(m);
    if (selectedCandidate) void loadEmployeeDetails(selectedCandidate, y, m);
  };

  const handleClearSearch = () => {
    setQuery('');
    setCandidates([]);
    setDropdownOpen(false);
    setSearchTargetPeriod('auto');
    if (timerRef.current) clearTimeout(timerRef.current);
  };

  const handleResetToNewSearch = () => {
    setQuery('');
    setCandidates([]);
    setSelectedCandidate(null);
    setDetails(null);
    setDropdownOpen(false);
    setSearchTargetPeriod('auto');
    if (timerRef.current) clearTimeout(timerRef.current);
    toast.info('تم تفريغ الشاشة والعودة إلى الوضع الافتراضي (أول ظهور تلقائي)');
  };

  // Recompute the S1 start date from the month picked in the top month bar with the
  // one formula the app has: days in month − attendance + 1 (lib/subscriptionDates.ts).
  // Returns null on 'auto' (default behavior stays) or when the chosen month cannot
  // yield a date (missing/zero/overflow attendance), in which case the default
  // calculated value remains displayed.
  const s1OverrideFor = (c: SearchCandidate): { date: string; formula: string; monthLabel?: string } | null => {
    const sel = s1EmpMonths[c.id];
    if (!sel || !c.s1_months) return null;
    const rec = c.s1_months.find((mm) => mm.year === sel.year && mm.month === sel.month);
    if (!rec) return null;
    const calc = computeS1Date(sel.year, sel.month, rec.attendance_days, null);
    if (calc.basis !== 'computed' || !calc.calculatedDate) return null;
    const [yy, mm, dd] = calc.calculatedDate.split('-');
    return { date: `${dd}/${mm}/${yy}`, formula: calc.formula, monthLabel: `${sel.month}/${sel.year}` };
  };

  // A month that yields no س1 keeps the default date on screen. No sentence about why:
  // the card shows facts, not the app's reasoning (Hassan, 2026-12-09).

  // Effective picked employee for the top month bar: explicit pick, or the only result.
  const effS1SelId = s1EmpSel || (candidates.length === 1 && candidates[0] ? candidates[0].id : null);
  const effS1Ov = effS1SelId ? s1EmpMonths[effS1SelId] : undefined;

  const handleExportCurrentSearchResults = () => {
    if (!candidates || candidates.length === 0) {
      toast.warning('لا توجد نتائج بحث لتصديرها');
      return;
    }

    const exportRows = candidates.map((c, idx) => {
      const s1Date = s1OverrideFor(c)?.date || c.s1_info?.calculatedDate || c.s1_info?.recordedDate || '--';
      const s6Date = c.s6_info?.calculatedDate || c.s6_info?.message || '--';

      return {
        'م': idx + 1,
        'اسم الموظف': c.employee_name || 'بدون اسم',
        'الكود': c.employee_code || '--',
        'الرقم القومي': c.national_id || '--',
        'الرقم التأميني': c.insurance_number || '--',
        'الوظيفة الحالية': c.job_title || '--',
        'الوظيفة في التأمينات': c.insurance_job_title || '--',
        'الشركة': c.account_display?.status === 'conflict'
          ? `غير محسوم (الدليل: ${c.account_display.masterCode || '--'} / الوارد: ${c.account_display.waradCode || '--'})`
          : (c.company_account && c.company_account !== '—' ? c.company_account : '--'),
        'أول ظهور مشترك': c.first_both_month || '--',
        'أيام الحضور': c.attendance_days || '--',
        'تاريخ بداية الاشتراك (س١)': s1Date,
        'تاريخ نهاية الاشتراك (س٦)': s6Date,
        'رقم الهاتف': c.phone_number || '--',
        'جاهزية س١': (s1OverrideFor(c) || c.s1_info?.status === 'calculated' || Boolean(c.s1_info?.recordedDate)) ? `جاهز (${s1OverrideFor(c)?.date || c.s1_info?.calculatedDate || c.s1_info?.recordedDate || ''})` : '--',
        'جاهزية س٦': c.s6_info?.status === 'calculated' ? `جاهز س٦ (${c.s6_info?.calculatedDate || ''})` : '--',
        'حالة التأمين': resolveChips({ resigned: c.has_resignation, resignationDate: c.resignation_date, insuranceStatus: c.insurance_status, insurance: c.insurance_state ? { state: c.insurance_state } : null }).insurance?.label || '--',
        'حالة العمل': resolveChips({ resigned: c.has_resignation, resignationDate: c.resignation_date, activityText: c.status, activity: (c.activity_state === 'active' || c.activity_state === 'not_active' || c.activity_state === 'resigned') ? c.activity_state : activityFromText(c.status) }).activity?.label || '--',
      };
    });

    const worksheet = XLSX.utils.json_to_sheet(exportRows);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'نتائج البحث');

    // Auto column widths
    const maxCols = Object.keys(exportRows[0] || {}).map(k => ({ wch: Math.max(k.length * 2, 16) }));
    worksheet['!cols'] = maxCols;

    const queryClean = query.trim() || 'نتائج_البحث';
    const filename = `استدعاء_موظفين_${queryClean}_${todayInSheets()}.xlsx`;
    XLSX.writeFile(workbook, filename);
    toast.success(`تم تصدير ملف Excel: ${candidates.length} موظف`);
  };

  const handleExportSearchHistory = async () => {
    setExportingHistory(true);
    const purposeLabelMap: Record<string, string> = {
      general: 'بحث عام',
      s1: 'س١ — تسجيل جديد',
      s6: 'س٦ — إنهاء اشتراك',
      details: 'تفاصيل موظف كاملة',
      discrepancy: 'ورقة المناقضات',
      supplied: 'تم التوريد',
      archives: 'الأرشيف والمستندات',
    };
    const purposeLabel = purposeLabelMap[searchPurpose] || 'سجل العمليات';
    toast.info(`جاري تجهيز وتصدير ملف Excel لـ ${purposeLabel}...`);

    try {
      const response = await fetch(`/api/lookup/export-search-history?unique=true&purpose=${searchPurpose}`);

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.error || 'تعذر تصدير سجل البحث');
      }

      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const disp = response.headers.get('Content-Disposition') || '';
      let filename = `سجل_البحث_${searchPurpose}_${todayInSheets()}.xlsx`;
      if (disp.includes('filename=')) {
        const match = disp.match(/filename="?([^";]+)"?/);
        if (match && match[1]) filename = decodeURIComponent(match[1]);
      }
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
      document.body.removeChild(a);

      toast.success(`تم تصدير ملف Excel بنجاح: ${filename}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'حدث خطأ أثناء التصدير';
      toast.error(message);
    } finally {
      setExportingHistory(false);
    }
  };

  // Check if current active candidate or search results have joint data (in both sheets) for a given year & month
  const isPeriodBothAvailable = (year: number, month: number): boolean => {
    const key = `${year}-${month}`;
    if (selectedCandidate?.joint_periods) {
      return selectedCandidate.joint_periods.includes(key);
    }
    if (candidates.length > 0) {
      return candidates.some((c) => c.joint_periods?.includes(key));
    }
    if (details?.allMonthsHistory) {
      return details.allMonthsHistory.some(
        (m) => m.year === year && m.month === month && m.lit
      );
    }
    return false;
  };

  // What a lit month actually holds for the person on screen: payroll, insurance
  // or both (owner rule, 2026-12-07). Falls back to the month being lit when the
  // source map is missing (older payloads).
  const periodSource = (year: number, month: number): MonthSource | null => {
    const key = `${year}-${month}`;
    const fromCandidate = (c: SearchCandidate | null | undefined): MonthSource | null => {
      if (!c) return null;
      const src = c.joint_period_sources?.[key];
      if (src === 'payroll' || src === 'insurance' || src === 'both') return src;
      return c.joint_periods?.includes(key) ? 'both' : null;
    };
    if (selectedCandidate) return fromCandidate(selectedCandidate);
    if (candidates.length > 0) {
      for (const c of candidates) {
        const src = fromCandidate(c);
        if (src) return src;
      }
      return null;
    }
    if (details?.allMonthsHistory) {
      const h = details.allMonthsHistory.find((m) => m.year === year && m.month === month);
      if (h?.lit) return h.inPayroll && h.inInsurance ? 'both' : h.inPayroll ? 'payroll' : 'insurance';
    }
    return null;
  };

  // The month the card speaks about: the one he picked from the lit chips, or
  // the latest lit month when nothing is picked. The badge is recomputed for
  // that month, so two months can show two different answers for one person.
  const monthKeyOf = (keys: string[] | undefined, target: string): string | null => {
    if (target !== 'auto') return target;
    const sorted = (keys ?? []).slice().sort((a, b) => {
      const [ay, am] = a.split('-').map(Number);
      const [by, bm] = b.split('-').map(Number);
      return ay - by || am - bm;
    });
    return sorted.length ? sorted[sorted.length - 1] : null;
  };

  const monthStatusFor = (c: SearchCandidate): { y: number; m: number; src: MonthSource; phrase: string } | null => {
    const key = monthKeyOf(c.joint_periods, searchTargetPeriod);
    if (!key) return null;
    const [y, m] = key.split('-').map(Number);
    const src = periodSource(y, m);
    if (!src) return null;
    return { y, m, src, phrase: monthStatusPhrase(src) };
  };

  const hasAnyJointPeriod = (): boolean => {
    if (selectedCandidate?.joint_periods) {
      return selectedCandidate.joint_periods.length > 0;
    }
    if (candidates.length > 0) {
      return candidates.some(
        (c) =>
          (c.joint_periods && c.joint_periods.length > 0) ||
          (c.first_both_month &&
            !c.first_both_month.includes('لم يظهر') &&
            !c.first_both_month.includes('غير متوفر'))
      );
    }
    if (details?.allMonthsHistory) {
      return details.allMonthsHistory.some((m) => m.lit);
    }
    return false;
  };

  // One verdict for the whole open file: a resigned employee's banner and profile
  // card are red end to end, and a Not active one too (Hassan, 2026-12-17/19). Same
  // rule the search result card uses, computed once here.
  const detailsDanger = details
    ? isDangerCard({ resigned: details.resignation?.found, activity: details.activity?.state })
    : false;

  return (
    <div className="theme-pro" style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', position: 'relative', overflowX: 'clip' }}>
      <div className="orb orb-tl" style={{ opacity: 0.12 }} />
      <div className="orb orb-bl" style={{ opacity: 0.08 }} />

      <main style={{ width: '94%', maxWidth: 1800, margin: '0 auto', padding: '2rem 1rem', flex: 1, position: 'relative', zIndex: 10 }}>

        {/* ═══ VIEW MODE SELECTOR: 360° Lookup vs Operations Log (CRUD & Export) ═══ */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12, marginBottom: 20 }}>
          <div className="seg">
            <button
              type="button"
              onClick={() => setViewMode('lookup')}
              className={`seg-btn${viewMode === 'lookup' ? ' is-active' : ''}`}
              aria-pressed={viewMode === 'lookup'}
            >
              <Search style={{ width: 16, height: 16 }} />
              <span>فحص الموظف الشامل</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('operations_log')}
              className={`seg-btn${viewMode === 'operations_log' ? ' is-active' : ''}`}
              aria-pressed={viewMode === 'operations_log'}
            >
              <History style={{ width: 16, height: 16 }} />
              <span>سجل العمليات والبحث اليومي</span>
              {todayOpsCount > 0 && (
                <span className="seg-count">
                  {todayOpsCount} اليوم
                </span>
              )}
            </button>
          </div>

          {viewMode === 'lookup' && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <button
                type="button"
                onClick={() => setViewMode('operations_log')}
                className="btn-ghost"
                style={{
                  display: 'inline-flex', alignItems: 'center', gap: 6,
                  padding: '8px 14px', borderRadius: 10, fontSize: 12, fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                <History style={{ width: 14, height: 14 }} />
                <span>`عرض جدول سجل البحث وتعديله`{todayOpsCount})</span>
              </button>
            </div>
          )}
        </div>

        {viewMode === 'operations_log' ? (
          <SearchOperationsLogPanel
            onSelectEmployee={handleSelectEmployeeFromLog}
            onRefreshCount={setTodayOpsCount}
          />
        ) : (
          <>
            {/* ═══ SEARCH HERO ═══ */}
            <motion.div
              initial={{ opacity: 0, y: -20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
              className="glass-card"
              ref={heroRef}
              style={compactSearch
                ? { borderRadius: 16, padding: '10px 14px', marginBottom: 12 }
                : { borderRadius: 24, padding: '2rem 2.5rem', marginBottom: 20, position: 'relative', zIndex: 40 }}
            >
              {/* corner glow contained */}
              <div style={{ position: 'absolute', inset: 0, borderRadius: 24, overflow: 'hidden', pointerEvents: 'none' }}>
                <div style={{ position: 'absolute', top: 0, right: 0, width: 250, height: 250, borderRadius: '50%', background: 'transparent' }} />
              </div>

              <div style={{ position: 'relative', zIndex: 1 }}>
                <span className="badge-brand" style={{ display: compactSearch ? 'none' : 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11, fontWeight: 700, padding: '4px 14px', borderRadius: 9999, marginBottom: 14 }}>
                  <Sparkles style={{ width: 12, height: 12 }} />
                  محرك الاستعلام والتدقيق الفوري
                </span>

                <div style={{ display: compactSearch ? 'none' : 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12, marginBottom: 8 }}>
                  <div>
                    <h1 style={{ fontSize: 28, fontWeight: 900, color: 'var(--ink-0)', letterSpacing: '-0.3px', margin: '0 0 8px' }}>
                      استدعاء وفحص ملف الموظف
                    </h1>
                    <p style={{ fontSize: 13, color: 'var(--ink-4)', margin: 0, maxWidth: 640 }}>
                      البحث بالكود أو الاسم أو الرقم القومي — دقة تامة في تدقيق السجلات ومطابقة المرتبات والتأمينات ومنع تكرار السجلات
                    </p>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    {/* Switch to Operations Table */}
                    <button
                      type="button"
                      onClick={() => setViewMode('operations_log')}
                      className="btn-ghost"
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                        padding: '10px 14px',
                        borderRadius: 12,
                        fontSize: 12,
                        fontWeight: 700,
                        cursor: 'pointer',
                        whiteSpace: 'nowrap',
                      }}
                      title="فتح سجل العمليات بالكامل، مع إمكانية تصدير السجلات المحددة أو حذفها."
                    >
                      <History style={{ width: 15, height: 15 }} />
                      <span>`جدول سجل العمليات`</span>
                    </button>

                    {/* Export Search History Button — exports ALL ops log, NOT current search */}
                    <button
                      type="button"
                      onClick={() => {
                        // Open the operations log panel so user can see + export from there
                        setViewMode('operations_log');
                        toast.info('افتح سجل العمليات لتصدير جميع السجلات أو السجلات المحددة.');
                      }}
                      disabled={exportingHistory}
                      className="btn-primary"
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 8,
                        padding: '10px 18px',
                        borderRadius: 12,
                        fontSize: 13,
                        fontWeight: 700,
                        cursor: exportingHistory ? 'not-allowed' : 'pointer',
                        opacity: exportingHistory ? 0.6 : 1,
                        border: 'none',
                        whiteSpace: 'nowrap',
                        background: 'var(--primary)', color: 'var(--white)',
                      }}
                      title="فتح سجل العمليات بالكامل، مع إمكانية تصدير السجلات المحددة أو حذفها."
                    >
                      <History style={{ width: 16, height: 16 }} />
                      <span>سجل العمليات الكامل ({todayOpsCount})</span>
                    </button>
                  </div>
                </div>

                {/* Target Month Mode Filter */}
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: compactSearch ? 6 : 10, marginBottom: compactSearch ? 6 : 18 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 700, color: 'var(--ink-2)' }}>
                    <Calendar style={{ width: 15, height: 15, color: 'var(--primary)' }} />
                    <span>نطاق شهر الفحص:</span>
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
                    <button
                      type="button"
                      onClick={() => handleTargetPeriodChange('auto')}
                      aria-pressed={effS1Ov ? false : searchTargetPeriod === 'auto'}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                        padding: '5px 12px',
                        borderRadius: 10,
                        fontSize: 11,
                        fontWeight: (effS1Ov ? false : searchTargetPeriod === 'auto') ? 800 : 600,
                        background: (effS1Ov ? false : searchTargetPeriod === 'auto') ? 'var(--brand-wash-3)' : 'var(--ink-wash-2)',
                        border: (effS1Ov ? false : searchTargetPeriod === 'auto') ? '1.5px solid var(--primary)' : '1px solid var(--ink-wash-5)',
                        color: (effS1Ov ? false : searchTargetPeriod === 'auto') ? 'var(--ink-0)' : 'var(--ink-4)',
                        cursor: 'pointer',
                        transition: 'all 0.15s ease',
                      }}
                    >
                      <Sparkles style={{ width: 12, height: 12, color: (effS1Ov ? false : searchTargetPeriod === 'auto') ? 'var(--primary)' : 'inherit' }} />
                      أول شهر ظهور مشترك (تلقائي)
                      {hasAnyJointPeriod() && (
                        <span
                          title="الموظف ظاهر في شهر واحد على الأقل (مرتبات أو تأمينات أو كلاهما)"
                          className="online-dot-container"
                          style={{ marginRight: 2 }}
                        >
                          <span className="online-dot-ping" />
                          <span className="online-dot-core" />
                        </span>
                      )}
                    </button>

                    {availablePeriods.map((p) => {
                      const val = `${p.year}-${p.month}`;
                      const isActive = effS1Ov ? (effS1Ov.year === p.year && effS1Ov.month === p.month) : searchTargetPeriod === val;
                      const litSrc = periodSource(p.year, p.month);
                      const isBoth = Boolean(litSrc) || isPeriodBothAvailable(p.year, p.month);
                      return (
                        <button
                          key={`hero_target_${val}`}
                          type="button"
                          onClick={() => handleTargetPeriodChange(val)}
                          aria-pressed={isActive}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 6,
                            padding: '5px 12px',
                            borderRadius: 10,
                            fontSize: 11,
                            fontWeight: isActive ? 800 : 600,
                            background: isActive
                              ? 'var(--brand-wash-3)'
                              : isBoth
                                ? 'var(--success-a08)'
                                : 'var(--ink-wash-2)',
                            border: isActive
                              ? '1.5px solid var(--primary)'
                              : isBoth
                                ? '1px solid var(--success-a4)'
                                : '1px solid var(--ink-wash-5)',
                            color: isActive ? 'var(--ink-0)' : isBoth ? 'var(--success)' : 'var(--ink-4)',
                            cursor: 'pointer',
                            transition: 'all 0.15s ease',
                          }}
                          title={
                            isBoth
                              ? `${monthSourceLabel(litSrc) || 'متوفر'} في شهر ${p.month}/${p.year}`
                              : `فحص شهر ${p.month}/${p.year}`
                          }
                        >
                          <span className="font-mono-pro">شهر {p.month}/{p.year}</span>
                          {litSrc && (
                            <span style={{ fontSize: 9, fontWeight: 700, opacity: 0.9 }}>
                              {monthSourceLabel(litSrc)}
                            </span>
                          )}
                          {isBoth && (
                            <span
                              className="online-dot-container"
                              style={{ marginRight: 2 }}
                            >
                              <span className="online-dot-ping" />
                              <span className="online-dot-core" />
                            </span>
                          )}
                          {isActive && <CheckCircle2 style={{ width: 12, height: 12, color: 'var(--success)' }} />}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* ─── Search Purpose Selector ─── */}
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: compactSearch ? 6 : 10, marginBottom: compactSearch ? 8 : 18, padding: compactSearch ? '0' : '12px 16px', borderRadius: 14, background: compactSearch ? 'transparent' : 'var(--ink-wash-1)', border: compactSearch ? 'none' : '1px solid var(--ink-wash-5)' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 700, color: 'var(--ink-4)', flexShrink: 0 }}>
                    <FileText style={{ width: 14, height: 14, color: 'var(--primary)' }} />
                    <span>غرض البحث:</span>
                  </div>
                  {([
                    { key: 'general', label: 'بحث عام', emoji: '', border: 'var(--primary)' },
                    { key: 's1', label: 'س١ — تسجيل تأمين جديد', emoji: '', border: 'var(--info)' },
                    { key: 's6', label: 'س٦ — إنهاء اشتراك', emoji: '🔴', border: 'var(--danger)' },
                    { key: 'discrepancy', label: 'ورقة المناقضات', emoji: '', border: 'var(--warn)' },
                    { key: 'supplied', label: 'تم التوريد', emoji: '📤', border: 'var(--primary)' },
                    { key: 'archives', label: 'الأرشيف والمستندات', emoji: '', border: 'var(--success)' },
                    { key: 'details', label: 'تفاصيل موظف كاملة', emoji: '👤', border: 'var(--violet)' },
                  ] as const).map((p) => (
                    <button
                      key={p.key}
                      type="button"
                      onClick={() => setSearchPurpose(p.key)}
                      aria-pressed={searchPurpose === p.key}
                      style={{
                        display: 'inline-flex', alignItems: 'center', gap: 6,
                        padding: '6px 14px', borderRadius: 10, fontSize: 12,
                        fontWeight: searchPurpose === p.key ? 800 : 600,
                        background: searchPurpose === p.key ? 'var(--brand-wash-2)' : 'var(--ink-wash-2)',
                        border: searchPurpose === p.key ? `1.5px solid ${p.border}` : '1px solid var(--ink-wash-5)',
                        color: searchPurpose === p.key ? 'var(--ink-0)' : 'var(--ink-4)',
                        cursor: 'pointer', transition: 'all 0.15s ease',
                        boxShadow: searchPurpose === p.key ? `0 0 10px ${p.border}44` : 'none',
                      }}
                    >
                      <span style={{ fontSize: 13 }}>{p.emoji}</span>
                      {p.label}
                      {searchPurpose === p.key && <CheckCircle2 style={{ width: 12, height: 12, color: p.border }} />}
                    </button>
                  ))}
                </div>

                {/* National ID Exclusive Search Banner & Live Digit Counter */}
                <div style={{ display: compactSearch ? 'none' : 'flex', maxWidth: 780, alignItems: 'center', justifyContent: 'space-between', marginBottom: 10, flexWrap: 'wrap', gap: 8 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={{
                      fontSize: 12,
                      fontWeight: 800,
                      color: 'var(--info)',
                      background: 'var(--info-a06)',
                      border: '1px solid var(--info-a22)',
                      borderRadius: 10,
                      padding: '4px 12px',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 6,
                    }}>
                      <ShieldCheck style={{ width: 14, height: 14, color: 'var(--info)' }} />
                      <span>البحث بالكود أو الاسم أو الرقم القومي أو أي رقم داخلي</span>
                    </span>
                    <span style={{ fontSize: 11, color: 'var(--ink-4)' }}>
                      (الكود قد يتكرر بين الشركات: تظهر كل النتائج، كل واحدة باسم الشركة الخاص بها)
                    </span>
                  </div>

                  {/* Real-time 14-digit Counter Badge (announced to screen readers) */}
                  <div role="status" aria-live="polite" aria-atomic="true" style={{ display: 'contents' }}>
                  {searchMode === 'nid' && query.trim().length > 0 && (() => {
                    const count = query.replace(/\D/g, '').length;
                    if (count === 14) {
                      return (
                        <span style={{
                          fontSize: 12,
                          fontWeight: 800,
                          color: 'var(--success)',
                          background: 'var(--success-a15-2)',
                          border: '1px solid var(--success-a4-3)',
                          borderRadius: 10,
                          padding: '4px 12px',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 6,
                        }}>
                          <CheckCircle2 style={{ width: 14, height: 14 }} />
                          <span>14 / 14 رقماً (مكتمل وجاهز للبحث)</span>
                        </span>
                      );
                    }
                    if (count < 14) {
                      return (
                        <span style={{
                          fontSize: 12,
                          fontWeight: 800,
                          color: 'var(--warn)',
                          background: 'var(--warn-wash)',
                          border: '1px solid var(--warn-a4-3)',
                          borderRadius: 10,
                          padding: '4px 12px',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 6,
                        }}>
                          <Clock style={{ width: 14, height: 14 }} />
                          <span>تم كتابة {count} من 14 رقماً (متبقي {14 - count})</span>
                        </span>
                      );
                    }
                    return (
                      <span style={{
                        fontSize: 12,
                        fontWeight: 800,
                        color: 'var(--danger)',
                        background: 'var(--pink-a15-2)',
                        border: '1px solid var(--pink-a4-3)',
                        borderRadius: 10,
                        padding: '4px 12px',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                      }}>
                        <AlertTriangle style={{ width: 14, height: 14 }} />
                        <span>تنبيه: {count} رقمًا (أكثر من 14)</span>
                      </span>
                    );
                  })()}
                  </div>
                </div>

                {/* --- Toolbar row: search box + compact month / purpose / log controls --- */}
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', flexWrap: 'wrap' }}>
                  {compactSearch && (
                    <div style={{ fontSize: 13, fontWeight: 800, color: 'var(--ink-1)', whiteSpace: 'nowrap', display: 'inline-flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                      <Search style={{ width: 15, height: 15, color: 'var(--primary)' }} />
                      <span>فتح الموظف</span>
                    </div>
                  )}

                <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8, fontSize: 13, fontWeight: 800, color: 'var(--ink-1)' }}>
                  <span>طريقة البحث:</span>
                    <select
                    aria-label="طريقة البحث"
                    value={searchMode}
                    onChange={(e) => {
                      setSearchMode(e.target.value as 'nid' | 'code' | 'name');
                      setCandidates([]);
                      setDropdownOpen(false);
                    }}
                    style={{ padding: '10px 12px', minWidth: 140, borderRadius: 10, background: 'var(--ink-wash-4)', color: 'var(--ink-0)', border: '1px solid var(--ink-wash-9)', fontSize: 14, fontWeight: 700 }}
                  >
                    <option value="nid">الرقم القومي</option>
                    <option value="code">الكود</option>
                    <option value="name">الاسم</option>
                  </select>
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8, fontSize: 13, fontWeight: 800, color: 'var(--ink-1)' }}>
                  <span>نطاق البحث (الشركة):</span>
                    <select
                    aria-label="نطاق البحث: الشركة"
                    value={searchAccount}
                    onChange={(e) => {
                      const v = e.target.value;
                      setSearchAccount(v);
                      setCandidates([]);
                      setDropdownOpen(false);
                    }}
                    style={{ padding: '10px 12px', minWidth: 200, borderRadius: 10, background: 'var(--ink-wash-4)', color: 'var(--ink-0)', border: '1px solid var(--ink-wash-9)', fontSize: 14, fontWeight: 700 }}
                  >
                    <option value="all">كل الشركات</option>
                    {accountOptions.map((a) => (
                      <option key={a.account_code} value={a.account_code}>{a.account_name}</option>
                    ))}
                  </select>
                </label>
                {/* Search Input Container */}
                <div
                  ref={searchContainerRef}
                  className="search-glow"
                  style={{ position: 'relative', maxWidth: compactSearch ? 'none' : 780, flex: '1 1 460px', minWidth: 300, borderRadius: 18 }}
                >
                  <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                    <Search
                      style={{
                        width: 20,
                        height: 20,
                        color: 'var(--primary)',
                        position: 'absolute',
                        right: 18,
                        top: '50%',
                        transform: 'translateY(-50%)',
                        pointerEvents: 'none',
                        zIndex: 2,
                      }}
                    />
                    <input
                      type="text"
                      aria-label={searchMode === 'code' ? 'صندوق البحث بالكود' : searchMode === 'name' ? 'صندوق البحث باسم الموظف' : 'صندوق البحث بالرقم القومي'}
                      value={query}
                      onChange={(e) => handleQueryChange(e.target.value)}
                      onFocus={() => { if (query.trim().length >= 3) setDropdownOpen(true); }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleSearchImmediate();
                        } else if (e.key === 'Escape') {
                          setDropdownOpen(false);
                        }
                      }}
                      placeholder={
                        searchMode === 'code'
                          ? "اكتب الكود ثم اضغط بحث"
                          : searchMode === 'name'
                            ? "اكتب اسم الموظف ثم اضغط بحث"
                            : searchTargetPeriod === 'auto'
                              ? "اكتب الرقم القومي (14 رقماً) ثم اضغط بحث"
                              : `فحص شهر ${searchTargetPeriod.split('-')[1]}/${searchTargetPeriod.split('-')[0]}: اكتب الرقم القومي...`
                      }
                      className="input-dark font-mono-pro"
                      dir="rtl"
                      style={{
                        paddingRight: 52,
                        paddingLeft: 125,
                        paddingTop: compactSearch ? 11 : 18,
                        paddingBottom: compactSearch ? 11 : 18,
                        borderRadius: 18,
                        fontSize: 15,
                        fontWeight: 600,
                        letterSpacing: '0.02em',
                      }}
                    />

                    {/* Left controls: Loading dots / Clear button / Search Button */}
                    <div style={{ position: 'absolute', left: 8, top: '50%', transform: 'translateY(-50%)', display: 'flex', alignItems: 'center', gap: 6, zIndex: 3 }}>
                      {searching && (
                        <div style={{ display: 'flex', gap: 4, padding: '0 6px' }}>
                          {[0, 0.15, 0.3].map((d) => (
                            <span key={d} style={{ width: 6, height: 6, borderRadius: '50%', background: 'var(--primary)', animation: `bounce-dot 0.8s ${d}s ease-in-out infinite` }} />
                          ))}
                        </div>
                      )}

                      {query && !searching && (
                        <button
                          type="button"
                          onClick={handleClearSearch}
                          title="مسح نص البحث"
                          style={{
                            background: 'var(--ink-wash-4)',
                            border: 'none',
                            borderRadius: 8,
                            padding: 7,
                            cursor: 'pointer',
                            color: 'var(--ink-4)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                          }}
                        >
                          <X style={{ width: 15, height: 15 }} />
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => handleSearchImmediate()}
                        className="btn-primary"
                        style={{
                          padding: '8px 14px',
                          borderRadius: 12,
                          fontSize: 13,
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 6,
                          cursor: 'pointer',
                          border: 'none',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        <span>بحث</span>
                        <span style={{ fontSize: 10, opacity: 0.7, background: 'var(--ink-a14)', padding: '1px 5px', borderRadius: 4, fontFamily: 'monospace' }}>↵</span>
                      </button>
                    </div>
                  </div>

                </div>

                  {compactSearch && (
                    <>
                      <button
                        type="button"
                        onClick={() => setViewMode('operations_log')}
                        title="سجل العمليات والبحث اليومي"
                        className="btn-ghost"
                        style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '9px 12px', borderRadius: 12, fontSize: 12, fontWeight: 700, cursor: 'pointer', flexShrink: 0, whiteSpace: 'nowrap' }}
                      >
                        <History style={{ width: 15, height: 15 }} />
                        <span>السجل</span>
                      </button>
                    </>
                  )}
                </div>
              </div>
            </motion.div>



            {/* ═══ LOADING ═══ */}
            <AnimatePresence>
              {loadingDetails && (
                <motion.div
                  initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
                  className="glass-card"
                  style={{ borderRadius: 24, padding: '5rem 2rem', textAlign: 'center', marginBottom: 20 }}
                >
                  <div style={{ position: 'relative', width: 60, height: 60, margin: '0 auto 20px' }}>
                    <div style={{ position: 'absolute', inset: 0, borderRadius: '50%', border: '2.5px solid var(--brand-wash-2)', borderTop: '2.5px solid var(--primary)', animation: 'spin-dual 0.9s linear infinite' }} />
                    <div style={{ position: 'absolute', inset: 10, borderRadius: '50%', border: '2px solid var(--primary-a07)', borderBottom: '2px solid var(--violet)', animation: 'spin-dual 0.6s linear infinite reverse' }} />
                    <div style={{ position: 'absolute', inset: 20, borderRadius: '50%', background: 'var(--brand-wash-1)', animation: 'orb-pulse 2s ease-in-out infinite' }} />
                  </div>
                  <h3 style={{ fontSize: 15, fontWeight: 700, color: 'var(--ink-0)', marginBottom: 8 }}>جارٍ فحص بيانات الموظف...</h3>
                  <p style={{ fontSize: 12, color: 'var(--ink-3)' }}>فحص أرقام وارد التأمين · ملف الاستقالات · ملفات المرتبات والتأمينات</p>
                </motion.div>
              )}
            </AnimatePresence>

            {/* The written id failed the check and the program followed the
                performance code: say so, with the id it used. */}
            {nidCorrection && candidates.length > 0 && (
              <div style={{ marginBottom: 14, padding: '10px 14px', borderRadius: 12, background: 'var(--ink-wash-4)', border: '1px solid var(--ink-wash-8)', fontSize: 12, color: 'var(--ink-1)', display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <span style={{ fontWeight: 800 }}>الرقم المكتوب ({nidCorrection.searched}) غير صالح.</span>
                <span>تم الوصول للموظف بالكود {nidCorrection.codes.join(' / ')}.</span>
                {nidCorrection.corrected_national_id && (
                  <span>
                    الرقم الصحيح: <span className="font-mono-pro">{nidCorrection.corrected_national_id}</span>
                    {nidCorrection.source.length ? ` · المصدر: ${nidCorrection.source.join(' / ')}` : ''}
                  </span>
                )}
              </div>
            )}

            {/* ═══ SEARCH RESULTS TABLE (When matches exist) ═══ */}
            <AnimatePresence>
              {!loadingDetails && candidates.length > 0 && (
                <motion.div
                  initial={{ opacity: 0, y: 16 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  className="glass-card"
                  style={{ borderRadius: 24, overflow: 'hidden', marginBottom: 20, border: '1px solid var(--brand-wash-4)' }}
                >
                  <div style={{ padding: '1.25rem 1.75rem', display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12, borderBottom: '1px solid var(--ink-wash-6)', background: 'var(--surface-2)' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                      <div style={{ width: 40, height: 40, borderRadius: 12, background: 'var(--brand-wash-3)', border: '1px solid var(--brand-wash-5)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                        <Search style={{ width: 20, height: 20, color: 'var(--primary)' }} />
                      </div>
                      <div>
                        <h3 style={{ fontSize: 17, fontWeight: 800, color: 'var(--ink-0)', margin: '0 0 4px' }}>
                          نتائج البحث الموحدة ({candidates.length} موظف)
                        </h3>
                        <p style={{ fontSize: 12, color: 'var(--ink-2)', margin: 0, display: compactSearch ? 'none' : 'block' }}>
                          أول شهر ظهور مشترك، وأيام الحضور، والشركة، وحالة التأمين، وموقف الاستقالات. اضغط على البطاقة لفتح الملف الكامل
                          {candidates.length > 1 && (
                            <span style={{ color: 'var(--primary)' }}>. لتخصيص شهر لموظف: اضغط الدائرة على بطاقته ثم اختر الشهر من الأعلى</span>
                          )}
                        </p>
                      </div>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                      {compactSearch && details && (
                        <button
                          type="button"
                          onClick={() => setShowResultsCardBody((v) => !v)}
                          style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 800, padding: '7px 14px', borderRadius: 10, background: 'var(--ink-wash-4)', color: 'var(--ink-2)', border: '1px solid var(--ink-wash-7)', cursor: 'pointer' }}
                          title="إظهار أو إخفاء كارت نتيجة البحث (الملف مفتوح تحت)"
                        >
                          {showResultsCardBody ? 'إخفاء البطاقة' : 'عرض البطاقة'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={handleExportCurrentSearchResults}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 8,
                          fontSize: 12,
                          fontWeight: 800,
                          padding: '7px 16px',
                          borderRadius: 10,
                          background: 'var(--primary)',
                          color: 'var(--white)',
                          border: '1px solid var(--primary)',
                          boxShadow: '0 1px 2px var(--ink-wash-6)',
                          cursor: 'pointer',
                        }}
                        title="تصدير نتائج البحث الحالية المعروضة فقط إلى ملف Excel"
                      >
                        <Download style={{ width: 14, height: 14 }} />
                        <span>تصدير النتائج ({candidates.length}) إلى Excel</span>
                      </button>
                      <span className="badge-brand font-mono-pro" style={{ fontSize: 13, padding: '6px 16px', borderRadius: 10, fontWeight: 800 }}>
                        {candidates.length} نتيجة مطابقة
                      </span>
                      {details && (
                        <button
                          type="button"
                          onClick={handleClearSearch}
                          className="glass-card-hover"
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 6,
                            fontSize: 12,
                            fontWeight: 700,
                            padding: '6px 14px',
                            borderRadius: 8,
                            background: 'var(--ink-wash-4)',
                            color: 'var(--ink-2)',
                            border: '1px solid var(--ink-wash-7)',
                            cursor: 'pointer',
                          }}
                        >
                          <X style={{ width: 14, height: 14 }} />
                          إغلاق النتائج والعودة للملف المفتوح
                        </button>
                      )}
                    </div>
                  </div>

                  {/* ─── Results: responsive label+value cards (no wide table, no horizontal scroll) ─── */}
                  <div style={{ display: (compactSearch && details && !showResultsCardBody) ? 'none' : 'flex', flexDirection: 'column', gap: 14, padding: 16 }}>
                    {candidates.map((c, idx) => {
                      const hasJoint = c.first_both_month && !c.first_both_month.includes('لم يظهر') && !c.first_both_month.includes('غير متوفر');
                      const isTargetMode = searchTargetPeriod !== 'auto' && c.target_month_status;
                      const targetMonthLabel = searchTargetPeriod !== 'auto'
                        ? `حالة شهر (${searchTargetPeriod.split('-')[1]}/${searchTargetPeriod.split('-')[0]})`
                        : '';
                      const s1Ov = s1OverrideFor(c);
                      // س1: the date the resolver decided, shown plain. No status label and
                      // no sentence: the ✓/✗ line below already says whether the form is in
                      // أرقام وارد التأمين (Hassan, 2026-12-09: data only, no commentary).
                      const s1Info = c.s1_info;
                      const s1Date = dmy(s1Ov?.date || s1Info?.calculatedDate || '');
                      // Which case this date is: a س1 the توريد sheet carries, or his formula.
                      // The picked month at the top of the page always computes, so it is
                      // «محسوب» even when the sheet has a date (Hassan's rule, 2026-12-09).
                      const s1Supplied = !s1Ov && s1Info?.basis === 'supplied';
                      // No resignation record means no س6 date. The slot says that as a fact,
                      // never «مستمر».
                      const s6Date = c.s6_info?.calculatedDate ? dmy(c.s6_info.calculatedDate) : '--';
                      const isRowSelected = selectedCandidate && (
                        selectedCandidate.id === c.id ||
                        ((selectedCandidate.account_id ?? null) === (c.account_id ?? null) && (
                          (selectedCandidate.national_id && selectedCandidate.national_id === c.national_id) ||
                          (selectedCandidate.employee_code && selectedCandidate.employee_code === c.employee_code)
                        ))
                      );
                      const isEmpPicked = s1EmpSel === c.id || (!s1EmpSel && candidates.length === 1);
                      // One verdict for the whole card: «استقالة» or «Not active»
                      // paints it red end to end (Hassan, 2026-12-17).
                      const cardActivity = (c.activity_state === 'active' || c.activity_state === 'not_active' || c.activity_state === 'resigned') ? c.activity_state : activityFromText(c.status);
                      const dangerCard = isDangerCard({ resigned: c.has_resignation, activity: cardActivity });

                      return (
                        <div
                          key={`res_${c.id}_${idx}`}
                          onClick={() => { logPickedToHistory(c); loadEmployeeDetails(c); }}
                          role="button"
                          tabIndex={0}
                          aria-label={`فتح الملف الكامل للموظف ${c.employee_name || 'بدون اسم'}، الشركة: ${c.account_name || c.company_account || 'غير محدد'}`}
                          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); logPickedToHistory(c); loadEmployeeDetails(c); } }}
                          className={`glass-card-hover${dangerCard ? ` ${DANGER_CARD_CLASS}` : ''}`}
                          style={{
                            background: dangerCard ? undefined : (isRowSelected ? 'var(--brand-wash-1)' : 'var(--white-a03)'),
                            border: dangerCard ? undefined : (isEmpPicked ? '1.5px solid var(--primary-soft-a7)' : '1px solid var(--white-a12)'),
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 10,
                            cursor: 'pointer',
                            transition: 'all 0.2s ease',
                            borderRadius: 16,
                            padding: '14px 16px',
                            boxShadow: dangerCard ? undefined : (isRowSelected ? 'inset 3px 0 0 var(--primary)' : undefined),
                          }}
                          title="اضغط لفتح الملف الكامل لهذا الموظف"
                        >
                          {/* Card Header: # + Name + Company */}
                          <div className={dangerCard ? 'danger-header' : undefined} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8, flexWrap: 'wrap' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flex: 1, minWidth: 0 }}>
                              <button
                                type="button"
                                onClick={(e) => { e.stopPropagation(); setS1EmpSel(s1EmpSel === c.id ? null : c.id); }}
                                aria-label={`تحديد الموظف ${c.employee_name || ''} لـ الشركة شهر س١`}
                                title={isEmpPicked ? 'الموظف محدد — الشهر الذي تضغط عليه من الشهور أعلاه سيُحتسب له' : 'اضغط لتحديد الموظف لاختيار شهر س١ من الشهور بالأعلى'}
                                style={{
                                  width: 20,
                                  height: 20,
                                  borderRadius: '50%',
                                  flexShrink: 0,
                                  cursor: 'pointer',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  padding: 0,
                                  border: isEmpPicked ? '2px solid var(--primary)' : '2px solid var(--ink-a2)',
                                  background: isEmpPicked ? 'var(--primary-soft-a35)' : 'transparent',
                                  transition: 'all 0.15s ease',
                                }}
                              >
                                {isEmpPicked && <Check style={{ width: 11, height: 11, color: 'var(--ink-0)' }} />}
                              </button>
                              <span className="font-mono-pro" style={{ fontSize: 11, color: 'var(--ink-4)', background: 'var(--ink-wash-4)', padding: '2px 8px', borderRadius: 6, fontWeight: 800, flexShrink: 0 }}>
                                #{idx + 1}
                              </span>
                              <span style={{ fontSize: 15, fontWeight: 800, color: 'var(--ink-0)', lineHeight: 1.3, overflowWrap: 'anywhere' }}>
                                {c.employee_name || 'بدون اسم'}
                              </span>
                            </div>
                            {c.account_display?.status === 'conflict' ? (
                              <span style={{ fontSize: 10, padding: '3px 8px', borderRadius: 6, fontWeight: 800, background: 'var(--warn-wash)', border: '1px solid var(--warn-a5)', color: 'var(--warn)' }}>
                                غير محسوم: {c.account_display.masterCode || '--'} / {c.account_display.waradCode || '--'}
                              </span>
                            ) : c.company_account && c.company_account !== '—' ? (
                              <span className="badge-emerald" style={{ fontSize: 12, padding: '3px 8px', borderRadius: 6, fontWeight: 800, whiteSpace: 'nowrap' }}>
                                الشركة: {c.account_name || c.company_account}
                              </span>
                            ) : null}
                            {c.record_kind === 'unlinked_payroll' && (
                              <span style={{ fontSize: 11, padding: '3px 8px', borderRadius: 6, fontWeight: 800, background: 'var(--warn-wash)', border: '1px solid var(--warn-a5)', color: 'var(--warn)' }}>
                                غير مربوط بالرقم القومي
                              </span>
                            )}
                          </div>
                          {c.review_flags && c.review_flags.length > 0 && (
                            <div role="alert" style={{ padding: '8px 12px', borderRadius: 10, background: 'var(--danger-a14)', border: '1px solid var(--danger-a6)', color: 'var(--danger)', fontSize: 13, fontWeight: 800, lineHeight: 1.6, overflowWrap: 'anywhere' }}>
                              يحتاج مراجعة من المصدر: {c.review_flags.join('، ')}
                            </div>
                          )}

                          {/* Fields grid: every label+value is its own card; wraps responsively, never scrolls sideways */}
                          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8 }}>
                            <FieldCard label="كود الموظف">
                              {c.employee_code ? (
                                <>
                                  <CopyableCellNumber value={c.employee_code} label="كود الموظف" />
                                  {details?.identifiers?.employee_code_source ? (
                                    <div style={{ fontSize: 10, fontWeight: 700, color: 'var(--text-3)', marginTop: 2 }}>{details.identifiers.employee_code_source}</div>
                                  ) : null}
                                </>
                              ) : (
                                <span style={{ fontSize: 11, fontWeight: 800, color: 'var(--warn)' }}>--</span>
                              )}
                            </FieldCard>
                            <FieldCard label="الرقم القومي" span={2} nowrap>
                              {/* One number for the same person everywhere: the id the
                                  resolver adopted for this employee, never the failing
                                  original (ChatGPT/Hassan, 2026-12-15). */}
                              <CopyableCellNumber
                                value={(() => {
                                  const res = details?.national_id_resolution;
                                  if (!res || res.basis !== 'majority' || !res.chosen) return c.national_id;
                                  const replaced = (res.failing || []).map((f) => f.nationalId);
                                  const same = isEmpPicked || c.national_id === details?.identifiers?.national_id || replaced.includes(String(c.national_id || ''));
                                  return same ? res.chosen : c.national_id;
                                })()}
                                label="الرقم القومي"
                              />
                            </FieldCard>
                            <FieldCard label="رقم التأمين">
                              <InsJobEditField value={c.insurance_number} label="رقم التأمين" saving={insJobSaving} placeholder="اكتب رقم التأمين…" onSave={(v) => saveMasterField(c.id, c.national_id || '', 'insurance_number', v)} />
                            </FieldCard>
                            <FieldCard label="رقم الهاتف" accent="var(--success)">
                              <InsJobEditField value={c.phone_number} label="رقم الهاتف" saving={insJobSaving} placeholder="اكتب رقم الهاتف…" onSave={(v) => saveMasterField(c.id, c.national_id || '', 'phone_number', v)} />
                            </FieldCard>
                            {(() => {
                              const mb = monthStatusFor(c);
                              if (!mb) return null;
                              const tone = mb.src === 'both'
                                ? { bg: 'rgba(16,185,129,0.10)', bd: 'rgba(16,185,129,0.45)', fg: 'var(--success)' }
                                : mb.src === 'payroll'
                                  ? { bg: 'rgba(79,70,229,0.10)', bd: 'rgba(79,70,229,0.40)', fg: 'var(--primary)' }
                                  : { bg: 'rgba(245,158,11,0.12)', bd: 'rgba(245,158,11,0.45)', fg: 'var(--warn)' };
                              return (
                                <FieldCard label={`حالة الشهر ${mb.m}/${mb.y}`} accent={tone.fg}>
                                  <span style={{ fontSize: 11, padding: '3px 10px', borderRadius: 8, fontWeight: 800, background: tone.bg, border: `1px solid ${tone.bd}`, color: tone.fg }}>
                                    {mb.phrase}
                                  </span>
                                </FieldCard>
                              );
                            })()}

                            <FieldCard label="الوظيفة">
                              <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-0)', overflowWrap: 'anywhere' }}>{c.job_title || ''}</div>
                              {c.insurance_job_title && c.insurance_job_title !== c.job_title && (
                                <div style={{ fontSize: 10, color: 'var(--ink-2)', marginTop: 2 }}>تأمين: {c.insurance_job_title}</div>
                              )}
                            </FieldCard>
                            <FieldCard label="الوظيفة في التأمينات" accent="var(--warn)">
                              {(() => {
                                const nid0 = c.national_id || '';
                                if (nid0 && insJobEditing === nid0) {
                                  const commitEdit = () => { if (!insJobSaving) saveInsJobEdit(c.id, nid0, insJobDraft); };
                                  return (
                                    <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                                      <input
                                        value={insJobDraft}
                                        onChange={(e) => setInsJobDraft(e.target.value)}
                                        onKeyDown={(e) => {
                                          if (e.key === 'Enter') { e.preventDefault(); commitEdit(); }
                                          if (e.key === 'Escape') setInsJobEditing(null);
                                        }}
                                        onClick={(e) => e.stopPropagation()}
                                        autoFocus
                                        disabled={insJobSaving}
                                        placeholder="اكتب الوظيفة في التأمينات…"
                                        aria-label="الوظيفة في التأمينات"
                                        style={{ flex: 1, minWidth: 0, background: 'var(--ink-wash-4)', border: '1px solid var(--warn-a45)', borderRadius: 8, padding: '5px 8px', fontSize: 12, color: 'var(--ink-0)', outline: 'none' }}
                                      />
                                      <button
                                        onClick={(e) => { e.stopPropagation(); commitEdit(); }}
                                        disabled={insJobSaving}
                                        style={{ background: 'var(--success-a2)', border: '1px solid var(--success-a5-2)', color: 'var(--success)', borderRadius: 8, padding: '4px 10px', fontSize: 11, fontWeight: 800, cursor: insJobSaving ? 'wait' : 'pointer', whiteSpace: 'nowrap', opacity: insJobSaving ? 0.6 : 1 }}
                                       aria-label="حفظ الوظيفة في التأمينات">{insJobSaving ? 'جارٍ الحفظ…' : 'حفظ'}</button>
                                      <button
                                        onClick={(e) => { e.stopPropagation(); setInsJobEditing(null); }}
                                        style={{ background: 'none', border: '1px solid var(--ink-wash-8)', color: 'var(--ink-4)', borderRadius: 8, padding: '4px 8px', fontSize: 11, cursor: 'pointer' }}
                                      >✕</button>
                                    </div>
                                  );
                                }
                                return (
                                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                    <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-0)', overflowWrap: 'anywhere', flex: 1, minWidth: 0 }}>
                                      {c.insurance_job_title || ''}
                                    </div>
                                    {nid0 && (
                                      <button
                                        onClick={(e) => { e.stopPropagation(); setInsJobEditing(nid0); setInsJobDraft(c.insurance_job_title || ''); }}
                                        title="تعديل الوظيفة في التأمينات لهذا الموظف — تُحفظ في ملف الموظف الأساسي"
                                        aria-label="تعديل الوظيفة في التأمينات"
                                        style={{ background: 'none', border: '1px solid var(--warn-a35-2)', borderRadius: 8, cursor: 'pointer', fontSize: 11, padding: '3px 7px', color: 'var(--warn)', flexShrink: 0 }}
                                      >تعديل</button>
                                    )}
                                  </div>
                                );
                              })()}
                            </FieldCard>
                            <FieldCard label="الشركة">
                              {c.account_display?.status === 'conflict' ? (
                                <span style={{ display: 'inline-block', fontSize: 11, padding: '3px 8px', borderRadius: 8, fontWeight: 800, lineHeight: 1.5, whiteSpace: 'normal', wordBreak: 'break-word', textAlign: 'center', background: 'var(--warn-wash)', border: '1px solid var(--warn-a5)', color: 'var(--warn)' }}>
                                  غير محسوم: {c.account_display.masterCode || '--'}/{c.account_display.waradCode || '--'}
                                </span>
                              ) : c.company_account && c.company_account !== '—' ? (
                                <span className="badge-emerald font-mono-pro" style={{ fontSize: 12, padding: '3px 10px', borderRadius: 8, fontWeight: 800, color: 'var(--ink-0)' }}>
                                  {c.company_account}
                                </span>
                              ) : (
                                <span style={{ color: 'var(--ink-0)', opacity: 0.5 }}>--</span>
                              )}
                            </FieldCard>
                            <FieldCard label={isTargetMode ? 'حالة الشهر المستهدف' : 'أول ظهور (مرتبات + تأمينات)'}>
                              {isTargetMode ? (
                                c.target_month_status!.inBoth ? (
                                  <span className="badge-emerald font-mono-pro" style={{ fontSize: 12, padding: '4px 12px', borderRadius: 8, fontWeight: 800, display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--ink-0)' }}>
                                    <CheckCircle2 style={{ width: 13, height: 13, color: 'var(--success)' }} />
                                    {targetMonthLabel} ({c.target_month_status!.statusLabel})
                                  </span>
                                ) : c.target_month_status!.inPayroll ? (
                                  <span className="badge-brand font-mono-pro" style={{ fontSize: 12, padding: '4px 12px', borderRadius: 8, fontWeight: 800, display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--ink-0)' }}>
                                    {targetMonthLabel} ({c.target_month_status!.statusLabel})
                                  </span>
                                ) : c.target_month_status!.inInsurance ? (
                                  <span className="badge-amber font-mono-pro" style={{ fontSize: 12, padding: '4px 12px', borderRadius: 8, fontWeight: 800, display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--ink-0)' }}>
                                    {targetMonthLabel} ({c.target_month_status!.statusLabel})
                                  </span>
                                ) : (
                                  <span className="badge-rose" style={{ fontSize: 11, padding: '3px 10px', borderRadius: 8, fontWeight: 700, color: 'var(--ink-0)' }}>
                                    غير مسجل
                                  </span>
                                )
                              ) : hasJoint ? (
                                <span className="badge-brand font-mono-pro" style={{ fontSize: 12, padding: '4px 12px', borderRadius: 8, fontWeight: 800, display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--ink-0)' }}>
                                  <Sparkles style={{ width: 13, height: 13, color: 'var(--primary)' }} />
                                  شهر {c.first_both_month}
                                </span>
                              ) : (
                                <span className="badge-slate" style={{ fontSize: 11, padding: '3px 10px', borderRadius: 8, opacity: 0.7, color: 'var(--ink-0)' }}>
                                  {c.first_both_month && !c.first_both_month.includes('غير متوفر') && !c.first_both_month.includes('لم يظهر') ? c.first_both_month : '--'}
                                </span>
                              )}
                            </FieldCard>
                            <div className="s1s6-row">
<FieldCard label="أيام الحضور">
                              <span className="font-mono-pro" style={{ fontSize: 14, fontWeight: 900, color: 'var(--ink-0)' }}>
                                {isTargetMode
                                  ? (c.target_month_status!.attendance_days ? <CopyableCellNumber value={`${c.target_month_status!.attendance_days} يوم`} label="أيام الحضور" /> : null)
                                  : (c.attendance_days && c.attendance_days !== '—' ? <CopyableCellNumber value={`${c.attendance_days} يوم`} label="أيام الحضور" /> : null)}
                              </span>
                            </FieldCard>

                            {/* S1 card: the date only. A month picked at the top of the page
                                replaces it with that month's date. */}
                            <div style={{ background: 'var(--sky-a04)', border: '1px solid var(--sky-a18)', borderRadius: 12, padding: '8px 12px', minWidth: 0 }}>
                              <div style={{ fontSize: 10, color: 'var(--info)', marginBottom: 4, fontWeight: 700 }}>بداية الاشتراك (س١)</div>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                                <span className="font-mono-pro" style={{ fontSize: 13, fontWeight: 800, color: 'var(--ink-0)' }}>
                                  <CopyableCellNumber value={s1Date} label="تاريخ بداية الاشتراك (س١)" />
                                </span>
                                {s1Date ? (
                                  <span
                                    style={{
                                      fontSize: 10,
                                      fontWeight: 800,
                                      padding: '2px 8px',
                                      borderRadius: 7,
                                      background: s1Supplied ? 'var(--success-a08)' : 'var(--ink-wash-3)',
                                      border: `1px solid ${s1Supplied ? 'var(--success-a4)' : 'var(--ink-wash-5)'}`,
                                      color: s1Supplied ? 'var(--success)' : 'var(--ink-3)',
                                    }}
                                  >
                                    {/* The winning source, as the resolver named it
                                        (2026-12-26): the same words the file prints. */}
                                    {s1Supplied ? (s1Info?.source || 'من أرقام وارد التأمين') : 'محسوب'}
                                  </span>
                                ) : null}
                              </div>
                            </div>

                            <FieldCard label="نهاية الاشتراك (س٦)" accent="var(--danger)">
                              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                                <span className="font-mono-pro" style={{ fontSize: 13, fontWeight: 800, color: 'var(--ink-0)' }}>
                                  <CopyableCellNumber value={s6Date} label="تاريخ نهاية الاشتراك (س٦)" />
                                </span>
                                {c.s6_info?.calculatedDate ? (
                                  <span style={{ fontSize: 10, fontWeight: 800, padding: '2px 8px', borderRadius: 7, background: 'var(--ink-wash-3)', border: '1px solid var(--ink-wash-5)', color: 'var(--ink-3)' }}>محسوب</span>
                                ) : null}
                              </div>
                            </FieldCard>

                                                        <FieldCard label="الموقف">
                              <StatusChips chips={resolveChips({ resigned: c.has_resignation, resignationDate: c.resignation_date, insuranceStatus: c.insurance_status, insurance: c.insurance_state ? { state: c.insurance_state } : null, activityText: c.status, activity: (c.activity_state === 'active' || c.activity_state === 'not_active' || c.activity_state === 'resigned') ? c.activity_state : activityFromText(c.status) })} />
                            </FieldCard>
</div>

                            {/* بيانات أرقام وارد التأمين: كارت لكل عامود، كله على نتيجة البحث
                                نفسها من غير ما يفتح بروفايل الموظف. العمود الذي لا توجد فيه
                                قيمة مبيظهرش (Hassan, 2026-12-09). */}
                            <WaradCards
                              items={(() => {
                                const f = c.warad_fields;
                                const items: Array<{ label: string; value: string }> = [
                                  { label: 'س١', value: c.warad_s1_date ? `${dmy(c.warad_s1_date)}` : '--' },
                                  { label: 'س٦', value: c.warad_s6_date ? `${dmy(c.warad_s6_date)}` : '--' },
                                ];
                                const push = (label: string, raw?: string | null) => {
                                  const v = String(raw ?? '').trim();
                                  if (v && v !== '—') items.push({ label, value: v });
                                };
                                push('نوع الاستمارة', f?.formType);
                                push('الحالة التأمينية', f?.insuranceStatus);
                                push('تاريخ بداية الاشتراك', f?.startDate ? dmy(f.startDate) : null);
                                push('تاريخ نهاية الاشتراك', f?.endDate ? dmy(f.endDate) : null);
                                push('طريقة التوريد', f?.supplyMethod);
                                push('الرقم المرجعي', f?.crmNumber);
                                push('التاريخ', f?.recordDate ? dmy(f.recordDate) : null);
                                push('سبب الانتهاء', f?.terminationReason);
                                push('الوظيفة', f?.jobTitle);
                                return items;
                              })()}
                            />


                            {/* Purpose-based indicator */}
                            {searchPurpose === 's1' && (
                              <FieldCard label="جاهزية س١ " accent="var(--info)">
                                {(() => {
                                  const st = c.s1_info?.status;
                                  const dt = s1Ov?.date || c.s1_info?.calculatedDate || c.s1_info?.recordedDate;
                                  if (s1Ov || st === 'calculated' || c.s1_info?.recordedDate) return (
                                    <span style={{ fontSize: 11, padding: '3px 10px', borderRadius: 8, fontWeight: 700, background: 'rgba(56,189,248,0.15)', border: '1px solid rgba(56,189,248,0.4)', color: 'var(--info)' }}>
                                      جاهز ({dt ? dmy(dt) : ''})
                                    </span>
                                  );
                                  return (
                                    <span style={{ fontSize: 11, padding: '3px 10px', borderRadius: 8, fontWeight: 700, background: 'var(--warn-a15)', border: '1px solid var(--warn-a4-4)', color: 'var(--warn)' }}>
                                      يراجع
                                    </span>
                                  );
                                })()}
                              </FieldCard>
                            )}
                            {searchPurpose === 's6' && (
                              <FieldCard label="جاهزية س٦ " accent="var(--danger)">
                                {(() => {
                                  const st = c.s6_info?.status;
                                  const dt = c.s6_info?.calculatedDate;
                                  if (st === 'active') return (
                                    <span style={{ fontSize: 11, padding: '3px 10px', borderRadius: 8, fontWeight: 700, background: 'var(--ink-wash-3)', border: '1px solid var(--ink-wash-5)', color: 'var(--ink-3)' }}>
                                      لا توجد استقالة مسجلة
                                    </span>
                                  );
                                  if (st === 'calculated') return (
                                    <span style={{ fontSize: 11, padding: '3px 10px', borderRadius: 8, fontWeight: 700, background: 'rgba(253,164,175,0.15)', border: '1px solid rgba(253,164,175,0.4)', color: 'var(--danger)' }}>
                                      جاهز ({dt ? dmy(dt) : ''})
                                    </span>
                                  );
                                  return (
                                    <span style={{ fontSize: 11, padding: '3px 10px', borderRadius: 8, fontWeight: 700, background: 'var(--warn-a15)', border: '1px solid var(--warn-a4-4)', color: 'var(--warn)' }}>
                                      يراجع
                                    </span>
                                  );
                                })()}
                              </FieldCard>
                            )}
                            {searchPurpose === 'discrepancy' && (
                              <FieldCard label="موقف المناقضة " accent="var(--warn)">
                                <span style={{ fontSize: 11, padding: '3px 10px', borderRadius: 8, fontWeight: 700, background: 'var(--warn-wash)', border: '1px solid var(--warn-a4-3)', color: 'var(--warn)' }}>
                                  {c.insurance_status === 'مناقضة' ? 'مناقضة مسجلة' : 'فحص مناقضة'}
                                </span>
                              </FieldCard>
                            )}
                            {searchPurpose === 'supplied' && (
                              <FieldCard label="موقف التوريد 📤" accent="var(--primary)">
                                <span style={{ fontSize: 11, padding: '3px 10px', borderRadius: 8, fontWeight: 700, background: 'var(--primary-soft-a15-2)', border: '1px solid var(--primary-soft-a4-3)', color: 'var(--primary)' }}>
                                  {c.insurance_status === 'تم التوريد' ? 'تم التوريد' : 'جاهز للتوريد'}
                                </span>
                              </FieldCard>
                            )}
                            {searchPurpose === 'archives' && (
                              <FieldCard label="الأرشيف والمستندات " accent="var(--success)">
                                <span style={{ fontSize: 11, padding: '3px 10px', borderRadius: 8, fontWeight: 700, background: 'var(--success-a15-2)', border: '1px solid var(--success-a4-3)', color: 'var(--success)' }}>
                                  فحص الأرشيف
                                </span>
                              </FieldCard>
                            )}

                          </div>

                          {/* Action footer */}
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: 8, borderTop: '1px solid var(--ink-wash-4)', fontSize: 11 }}>
                            <span style={{ color: 'var(--ink-4)' }}>اضغط لعرض الملف الشهري الكامل</span>
                            <span style={{ color: 'var(--primary)', fontWeight: 800, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                              عرض الملف <ChevronLeft style={{ width: 14, height: 14 }} />
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {/* ═══ DETAILS ═══ */}
            <AnimatePresence>
              {!loadingDetails && details && (
                <motion.div initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.4 }}>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>

                    {/* ═══ STICKY QUICK-ID BANNER ═══ */}
                    <div
                      className={`quick-id-banner${detailsDanger ? ` ${DANGER_CARD_CLASS}` : ''}`}
                      style={{
                        position: 'static',
                        borderRadius: 18,
                        overflow: 'hidden',
                        border: detailsDanger ? '2px solid #7f1d1d' : '2px solid var(--primary-a3)',
                        background: detailsDanger ? '#b91c1c' : 'var(--surface)',
                        boxShadow: 'none',
                      }}
                    >
                      {/* Top row: name + RES badge */}
                      <div className={detailsDanger ? 'danger-header' : undefined} style={{
                        padding: '12px 18px',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 12,
                        flexWrap: 'wrap',
                        borderBottom: '1px solid var(--ink-wash-4)',
                      }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                          <div style={{ width: 42, height: 42, borderRadius: 14, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--brand-wash-2)', border: '1px solid var(--brand-wash-5)', flexShrink: 0 }}>
                            <User style={{ width: 22, height: 22, color: 'var(--primary)' }} />
                          </div>
                          <div>
                            <div style={{ fontSize: 17, fontWeight: 900, color: 'var(--ink-0)', lineHeight: 1.2, marginBottom: 4 }}>
                              {details.identifiers.employee_name || 'موظف غير مسمى'}
                            </div>
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                              <span className="badge-brand font-mono-pro" style={{ fontSize: 11, padding: '2px 9px', borderRadius: 7, fontWeight: 800 }}>
                                كود: {details.identifiers.employee_code || '--'}
                                {details.identifiers.employee_code_source ? ` · ${details.identifiers.employee_code_source}` : ''}
                              </span>
                              <span className="badge-slate font-mono-pro" style={{ fontSize: 11, padding: '2px 9px', borderRadius: 7, fontWeight: 800, whiteSpace: 'nowrap' }}>
                                ق.ق: {details.identifiers.national_id || '--'}
                              </span>
                              {!!details.possible_duplicates?.length && (
                                <span style={{ fontSize: 11, padding: '2px 9px', borderRadius: 7, fontWeight: 800, background: 'rgba(251,191,36,0.15)', border: '1px solid rgba(251,191,36,0.5)', color: 'var(--warn)' }}>
                                  {details.possible_duplicates.map((d) => d.relation === 'variant'
                                    ? `رقم قومي مكرر لنفس الشخص (فرق ${d.digit_distance} ${d.digit_distance === 1 ? 'رقم' : 'رقمين'}): ${d.national_id} — الرقم المعتمد: ${d.has_data ? d.national_id : details.identifiers.national_id}`
                                    : `احتمال تكرار: ${d.national_id} — لا بيانات على أي من الرقمين`).join(' · ')} — للمراجعة، لم يُحذف صف ولم يُدمج
                                </span>
                              )}
                              {details.code_disagreement?.status === 'disagree' && (
                                <span style={{ fontSize: 11, padding: '2px 9px', borderRadius: 7, fontWeight: 800, background: 'rgba(251,191,36,0.15)', border: '1px solid rgba(251,191,36,0.5)', color: 'var(--warn)' }}>
                                  تعارض في الكود: {details.code_disagreement.values.map((v) => `${v.code} (${v.sources.join(' / ')})`).join(' مقابل ')} — للمراجعة، لم يُختر واحد
                                </span>
                              )}
                              {details.accountDisplay?.status === 'conflict' ? (
                                <span style={{ fontSize: 11, padding: '2px 9px', borderRadius: 7, fontWeight: 800, background: 'var(--warn-wash)', border: '1px solid var(--warn-a5)', color: 'var(--warn)' }}>
                                  الشركة: غير محسوم — دليل: {details.accountDisplay.masterCode || '--'} / وارد: {details.accountDisplay.waradCode || '--'}
                                </span>
                              ) : details.accountDisplay?.status === 'resolved' && details.accountDisplay.code ? (
                                <span className="badge-emerald font-mono-pro" style={{ fontSize: 11, padding: '2px 9px', borderRadius: 7, fontWeight: 800 }}>
                                  الشركة: {details.accountDisplay.code}
                                </span>
                              ) : details.incomingInsurance.company_account ? (
                                <span className="badge-slate font-mono-pro" style={{ fontSize: 11, padding: '2px 9px', borderRadius: 7, fontWeight: 800 }}>
                                  الشركة: غير مؤكد ({details.incomingInsurance.company_account})
                                </span>
                              ) : null}
                            </div>
                          </div>
                        </div>
                        {/* status chips */}
                        <div style={{ display: 'flex', alignItems: 'center', flexShrink: 0, gap: 8, flexWrap: 'wrap' }}>
                          {(() => {
                            const cardCand = selectedCandidate ?? candidates[0];
                            const mb = cardCand ? monthStatusFor(cardCand) : null;
                            if (!mb) return null;
                            const tone = mb.src === 'both'
                              ? { bg: 'rgba(16,185,129,0.12)', bd: 'rgba(16,185,129,0.5)', fg: 'var(--success)' }
                              : mb.src === 'payroll'
                                ? { bg: 'rgba(79,70,229,0.12)', bd: 'rgba(79,70,229,0.45)', fg: 'var(--primary)' }
                                : { bg: 'rgba(245,158,11,0.14)', bd: 'rgba(245,158,11,0.5)', fg: 'var(--warn)' };
                            return (
                              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '3px 10px', borderRadius: 9, background: tone.bg, border: `1px solid ${tone.bd}`, whiteSpace: 'nowrap' }}>
                                <span style={{ fontSize: 11, fontWeight: 800, color: 'var(--ink-2)' }}>حالة الشهر {mb.m}/{mb.y}</span>
                                <span style={{ fontSize: 12, fontWeight: 900, color: tone.fg }}>{mb.phrase}</span>
                              </span>
                            );
                          })()}
                          <StatusChips chips={headerStateOf(details)} size={14} />
                          {details.resolved?.statusLine ? (
                            <span style={{ fontSize: 12, color: 'var(--ink-3)', marginInlineStart: 8 }}>{details.resolved.statusLine}</span>
                          ) : null}
                        </div>
                      </div>

                      {/* No narration strip: Hassan wants data only on screen, never a sentence
                          about what the app checked (2026-12-09). The facts are the tiles below. */}

                      {/* Bottom row: key fields grid */}
                      <div style={{ padding: '10px 18px', display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: 8 }}>
                        {[
                          { icon: '💼', label: 'الوظيفة', value: details.incomingInsurance.record?.job_title },
                          {
                            icon: '🔢',
                            label: 'الرقم التأميني',
                            value: details.incomingInsurance.record?.insurance_number,
                            mono: true,
                            copy: !!details.incomingInsurance.record?.insurance_number
                          },
                          {
                            icon: '📅',
                            label: 'بداية الاشتراك (س١)',
                            // The same answer the card shows: supplied in أرقام وارد التأمين,
                            // or computed from attendance, with the word that says which.
                            value: (() => {
                              const s1 = details.resolved?.s1;
                              if (!s1) return null;
                              // The date only; a missing date stays missing.
                              return s1.date ? dmy(s1.date) : '--';
                            })(),
                            // One word, so the tile never shows a date without saying where it came from.
                            // The winning source, named by the resolver (2026-12-26):
                            // the search card and the file print the same words.
                            note: details.resolved?.s1?.basis === 'supplied' ? (details.resolved?.s1?.source || 'من أرقام وارد التأمين') : details.resolved?.s1?.basis === 'computed' ? 'محسوب' : undefined,
                            mono: true,
                            colorFn: (_v?: string) => 'var(--info)',
                            copy: !!details.resolved?.s1?.date
                          },
                          {
                            icon: '📅',
                            label: 'نهاية الاشتراك (س٦)',
                            value: details.resolved?.s6?.date
                              ? dmy(details.resolved.s6.date)
                              : (details.s6_calculation?.calculatedDate
                                ? dmy(details.s6_calculation.calculatedDate)
                                : (details.s6_calculation?.message || '--')),
                            mono: true,
                            note: details.resolved?.s6?.date || details.s6_calculation?.calculatedDate ? 'محسوب' : undefined,
                            colorFn: (_v?: string) => details.resignation?.found || details.s6_calculation?.calculatedDate ? 'var(--danger)' : 'var(--ink-3)',
                            copy: !!details.s6_calculation?.calculatedDate
                          },
                          {
                            icon: '🧾',
                            label: 'آخر دليل مرتبات (شهر فعلي)',
                            value: details.latest_evidence?.withheld
                              ? 'محجوب — الشركة غير محسوم'
                              : details.latest_evidence?.payroll
                                ? `${details.latest_evidence.payroll.month}/${details.latest_evidence.payroll.year} (${details.latest_evidence.payroll.accountCode || '--'})`
                                : null,
                            mono: true,
                            colorFn: (_v?: string) => details.latest_evidence?.withheld ? 'var(--warn)' : 'var(--ink-1)',
                          },
                          {
                            icon: '🧾',
                            label: 'آخر دليل تأمينات (شهر فعلي)',
                            value: details.latest_evidence?.withheld
                              ? 'محجوب — الشركة غير محسوم'
                              : details.latest_evidence?.insurance
                                ? `${details.latest_evidence.insurance.month}/${details.latest_evidence.insurance.year} (${details.latest_evidence.insurance.accountCode || '--'})`
                                : null,
                            mono: true,
                            colorFn: (_v?: string) => details.latest_evidence?.withheld ? 'var(--warn)' : 'var(--ink-1)',
                          },
                        ].map((f, i) => (
                          <div className="field-box" key={i} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 7, padding: '6px 10px', borderRadius: 10, background: 'var(--ink-wash-2)' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
                              <span style={{ fontSize: 13 }}>{f.icon}</span>
                              <div style={{ minWidth: 0 }}>
                                <div style={{ fontSize: 9, color: 'var(--ink-3)', fontWeight: 700, marginBottom: 1 }}>{f.label}</div>
                                <div className={f.mono ? 'font-mono-pro' : ''} style={{ fontSize: 11, fontWeight: 800, color: f.colorFn ? f.colorFn(String(f.value)) : 'var(--ink-1)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                  {String(f.value || '--')}
                                </div>
                                {'note' in f && f.note ? (
                                  <div style={{ fontSize: 9, fontWeight: 800, color: 'var(--ink-3)', marginTop: 1 }}>{f.note}</div>
                                ) : null}
                              </div>
                            </div>
                            {f.copy && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  navigator.clipboard.writeText(String(f.value));
                                  toast.success(`تم نسخ ${f.label}: ${f.value}`);
                                }}
                                style={{ background: 'transparent', border: 'none', cursor: 'pointer', padding: 2, color: 'var(--primary)', flexShrink: 0 }}
                                title={`نسخ ${f.label}`}
                              >
                                <Copy style={{ width: 11, height: 11 }} />
                              </button>
                            )}
                          </div>
                        ))}
                        {/* Insurance profession, editable straight on the card and saved in employees_master */}
                        <div style={{ display: 'flex', alignItems: 'center', gap: 7, padding: '6px 10px', borderRadius: 10, background: 'var(--warn-a07)', border: '1px solid var(--warn-a35-2)', gridColumn: 'span 2' }} title="الوظيفة في التأمينات — تُحفظ في السجل الأساسي للموظف (ملف الموظف)">
                          <span style={{ fontSize: 13 }}>✏️</span>
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div style={{ fontSize: 9, color: 'var(--warn)', fontWeight: 700, marginBottom: 1 }}>الوظيفة في التأمينات (تعديل مباشر)</div>
                            <InsJobEditField
                              label="الوظيفة في التأمينات"
                              value={selectedCandidate?.insurance_job_title || (details.incomingInsurance.record?.insurance_job_title as string | null | undefined) || (details.incomingInsurance.record?.job_title as string | null | undefined)}
                              saving={insJobSaving}
                              onSave={(v) => saveInsJobEdit(selectedCandidate?.id || '', selectedCandidate?.national_id || details.identifiers.national_id || '', v)}
                            />
                          </div>
                        </div>
                      </div>
                    </div>


                    {/* ═══ MASTER PROFILE TABS SWITCHER ═══ */}
                    <div style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      gap: 8,
                      padding: '6px',
                      borderRadius: 16,
                      background: 'var(--ink-wash-2)',
                      border: '1px solid var(--ink-wash-5)',
                      boxShadow: '0 8px 24px var(--shadow-wash)',
                    }}>
                      <button
                        type="button"
                        onClick={() => setActiveProfileTab('unified')}
                        style={{
                          flex: '1 1 200px',
                          minWidth: 0,
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          gap: 8,
                          padding: '12px 20px',
                          borderRadius: 12,
                          fontSize: 14,
                          fontWeight: 800,
                          cursor: 'pointer',
                          border: 'none',
                          transition: 'all 0.2s ease',
                          background: activeProfileTab === 'unified'
                            ? 'var(--primary-2)'
                            : 'transparent',
                          color: activeProfileTab === 'unified' ? 'var(--white)' : 'var(--ink-3)',
                          boxShadow: 'none',
                        }}
                      >
                        <Sparkles style={{ width: 18, height: 18, color: activeProfileTab === 'unified' ? 'var(--white)' : 'var(--primary)' }} />
                        <span>الملف الموحد الشامل</span>
                        <span style={{ fontSize: 11, padding: '2px 8px', borderRadius: 9999, background: activeProfileTab === 'unified' ? 'var(--white-a22)' : 'var(--ink-wash-4)', fontWeight: 800 }}>
                          بيانات الـ 13 ورقة
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setActiveProfileTab('timeline')}
                        style={{
                          flex: '1 1 200px',
                          minWidth: 0,
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          gap: 8,
                          padding: '12px 20px',
                          borderRadius: 12,
                          fontSize: 14,
                          fontWeight: 800,
                          cursor: 'pointer',
                          border: 'none',
                          transition: 'all 0.2s ease',
                          background: activeProfileTab === 'timeline'
                            ? 'var(--info)'
                            : 'transparent',
                          color: activeProfileTab === 'timeline' ? 'var(--white)' : 'var(--ink-3)',
                          boxShadow: 'none',
                        }}
                      >
                        <Clock style={{ width: 18, height: 18, color: activeProfileTab === 'timeline' ? 'var(--white)' : 'var(--info)' }} />
                        <span>`مراجعة الشهور والجدول الزمني`</span>
                        <span style={{ fontSize: 11, padding: '2px 8px', borderRadius: 9999, background: activeProfileTab === 'timeline' ? 'var(--white-a22)' : 'var(--ink-wash-4)', fontWeight: 800 }}>
                          المرتبات والتأمينات
                        </span>
                      </button>
                    </div>

                    {/* ═══ TAB 1: UNIFIED 360° PROFILE ═══ */}
                    {activeProfileTab === 'unified' && (
                      <UnifiedEmployeeCard
                        details={details}
                        onSwitchToTimeline={() => setActiveProfileTab('timeline')}
                      />
                    )}

                    {/* ═══ قائمة التأشيرات (Checklist Panel) ═══ */}
                    {activeProfileTab === 'unified' && (
                      <EmployeeChecklistPanel details={details} />
                    )}

                    {/* ═══ TAB 2: MONTHLY TIMELINE ═══ */}
                    {activeProfileTab === 'timeline' && (
                      <>
                        {/* Quick Timeline Selector & Month Switcher */}
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 14, padding: '14px 18px', borderRadius: 18, background: 'var(--ink-wash-1)', border: '1px solid var(--slate-wash-2)' }}>
                          {/* Quick Pills for All Imported Months */}
                          {availablePeriods.length > 0 && (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                                <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-1)', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                                  <Clock style={{ width: 14, height: 14, color: 'var(--primary)' }} />
                                  الانتقال المباشر بين الشهور المستوردة:
                                </span>
                                <div style={{ display: 'flex', gap: 10, fontSize: 11, color: 'var(--ink-4)' }}>
                                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                                    <span style={{ width: 8, height: 8, borderRadius: '50%', background: 'var(--success)' }} /> في المرتبات والتأمينات
                                  </span>
                                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                                    <span style={{ width: 8, height: 8, borderRadius: '50%', background: 'var(--primary)' }} /> في المرتبات
                                  </span>
                                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                                    <span style={{ width: 8, height: 8, borderRadius: '50%', background: 'var(--warn)' }} /> في التأمينات
                                  </span>
                                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                                    <span style={{ width: 8, height: 8, borderRadius: '50%', background: 'var(--ink-3)' }} /> غير مسجل
                                  </span>
                                </div>
                              </div>
                              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                                {availablePeriods.map((p) => {
                                  const isCurrent = p.year === selectedYear && p.month === selectedMonth;
                                  const hist = details.allMonthsHistory.find((h) => h.year === p.year && h.month === p.month);
                                  const hasPayroll = hist?.payrollRecord != null;
                                  const hasInsurance = hist?.insuranceRecord != null;
                                  const both = hasPayroll && hasInsurance;
                                  const anyRec = hasPayroll || hasInsurance;

                                  let dotColor = 'var(--ink-3)';
                                  if (both) dotColor = 'var(--success)';
                                  else if (hasPayroll) dotColor = 'var(--primary)';
                                  else if (hasInsurance) dotColor = 'var(--warn)';

                                  return (
                                    <button
                                      key={`quick_pill_${p.year}_${p.month}`}
                                      type="button"
                                      onClick={() => handlePeriodChange(p.year, p.month)}
                                      aria-pressed={isCurrent}
                                      style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: 6,
                                        padding: '6px 14px',
                                        borderRadius: 12,
                                        fontSize: 12,
                                        fontWeight: isCurrent ? 800 : 600,
                                        background: isCurrent
                                          ? 'var(--primary-a24)'
                                          : 'var(--ink-wash-3)',
                                        border: isCurrent ? '1.5px solid var(--primary)' : '1px solid var(--ink-wash-5)',
                                        color: isCurrent ? 'var(--ink-0)' : 'var(--ink-2)',
                                        cursor: 'pointer',
                                        transition: 'all 0.15s ease',
                                        boxShadow: isCurrent ? '0 0 12px var(--brand-wash-4)' : 'none',
                                      }}
                                    >
                                      <span style={{ width: 8, height: 8, borderRadius: '50%', background: dotColor }} />
                                      <span className="font-mono-pro">{p.month} / {p.year}</span>
                                      {anyRec && <span style={{ fontSize: 10, color: 'var(--success)', fontWeight: 900 }}></span>}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          )}

                          {/* Manual Dropdowns Switcher */}
                          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingTop: 10, borderTop: availablePeriods.length > 0 ? '1px solid var(--ink-wash-4)' : 'none' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                              <Calendar style={{ width: 17, height: 17, color: 'var(--primary)' }} />
                              <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--ink-0)' }}>تدقيق شهر مخصص:</span>
                            </div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                              {[
                                { label: 'الشهر', val: selectedMonth, onChange: (v: number) => handlePeriodChange(selectedYear, v), opts: Array.from({ length: 12 }, (_, i) => ({ v: i + 1, l: `${i + 1} · ${new Date(2026, i).toLocaleString('ar-EG', { month: 'long' })}` })) },
                                { label: 'السنة', val: selectedYear, onChange: (v: number) => handlePeriodChange(v, selectedMonth), opts: Array.from({ length: 5 }, (_, i) => new Date().getFullYear() - 3 + i).map(y => ({ v: y, l: String(y) })) },
                              ].map((sel) => (
                                <div key={sel.label} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 12px', borderRadius: 10, background: 'var(--ink-wash-3)', border: '1px solid var(--slate-wash-2)' }}>
                                  <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--ink-4)' }}>{sel.label}:</label>
                                  <select
                                    value={sel.val}
                                    onChange={(e) => sel.onChange(parseInt(e.target.value, 10))}
                                    style={{ background: 'transparent', border: 'none', color: 'var(--ink-0)', fontSize: 12, fontWeight: 700, cursor: 'pointer', outline: 'none' }}
                                  >
                                    {sel.opts.map((o) => (
                                      <option key={o.v} value={o.v} style={{ background: 'var(--surface)' }}>{o.l}</option>
                                    ))}
                                  </select>
                                </div>
                              ))}
                            </div>
                          </div>
                        </div>

                        {/* Selected Month Status */}
                        {details.selectedMonthStatus && (() => {
                          const { cardCls, badgeCls, Icon: SIcon, iconColor } = getStatusCfg(details.selectedMonthStatus.status);
                          const isBoth = details.selectedMonthStatus.inBoth;
                          const inPay = details.selectedMonthStatus.inPayroll;
                          const inIns = details.selectedMonthStatus.inInsurance;
                          return (
                            <div className={cardCls} style={{ borderRadius: 22, padding: '1.5rem' }}>
                              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 12 }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                                  <SIcon style={{ width: 24, height: 24, color: iconColor }} />
                                  <span style={{ fontWeight: 800, fontSize: 16, color: 'var(--ink-0)' }}>
                                    شهر {details.selectedMonthStatus.month}/{details.selectedMonthStatus.year}:
                                  </span>
                                  <span className={badgeCls} style={{ fontSize: 12, padding: '4px 12px', borderRadius: 10, fontWeight: 700 }}>
                                    {details.selectedMonthStatus.status}
                                  </span>
                                  {details.lastSalary && (
                                    <span className="font-mono-pro" style={{ fontSize: 12, fontWeight: 800, color: 'var(--ink-0)' }}>
                                      آخر مرتب: {details.lastSalary.amount.toLocaleString('en-US', { maximumFractionDigits: 2 })} ({details.lastSalary.month}/{details.lastSalary.year})
                                    </span>
                                  )}
                                </div>
                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                                  {/* Payroll status */}
                                  <span
                                    className={inPay ? 'badge-emerald font-mono-pro' : details.selectedMonthStatus.payrollImported ? 'badge-rose font-mono-pro' : 'badge-slate font-mono-pro'}
                                    style={{ fontSize: 11, padding: '4px 10px', borderRadius: 8, fontWeight: 700 }}
                                  >
                                    مرتبات: {inPay ? 'موجود' : details.selectedMonthStatus.payrollImported ? 'غير موجود' : 'ملف غير مستورد'}
                                  </span>

                                  {/* Insurance status */}
                                  <span
                                    className={inIns ? 'badge-emerald font-mono-pro' : details.selectedMonthStatus.insuranceImported ? 'badge-rose font-mono-pro' : 'badge-slate font-mono-pro'}
                                    style={{ fontSize: 11, padding: '4px 10px', borderRadius: 8, fontWeight: 700 }}
                                  >
                                    تأمينات: {inIns ? 'موجود' : details.selectedMonthStatus.insuranceImported ? 'غير موجود' : 'ملف غير مستورد'}
                                  </span>

                                  </div>
                              </div>
                              
                              {(details.selectedMonthStatus.payrollRecord || details.selectedMonthStatus.insuranceRecord) && (
                                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 12, paddingTop: 16, borderTop: '1px solid var(--ink-wash-4)' }}>
                                  {details.selectedMonthStatus.payrollRecord && (
                                    <div className="field-box" style={{ padding: '1rem', borderRadius: 14, background: 'var(--black-a25)' }}>
                                      <p style={{ fontSize: 11, fontWeight: 700, color: 'var(--primary)', marginBottom: 10 }}>بيانات المرتبات</p>
                                      <div className="font-mono-pro" style={{ fontSize: 12, color: 'var(--ink-4)', display: 'flex', flexDirection: 'column', gap: 6 }}>
                                        <span>أيام الحضور: <strong style={{ color: 'var(--ink-0)' }}>{String(details.selectedMonthStatus.payrollRecord.attendance_days || '--')}</strong></span>
                                        <span>الوظيفة: <strong style={{ color: 'var(--ink-0)' }}>{String(details.selectedMonthStatus.payrollRecord.job_title || '--')}</strong></span>
                                        <span>الإدارة: <strong style={{ color: 'var(--ink-0)' }}>{String(details.selectedMonthStatus.payrollRecord.department || '--')}</strong></span>
                                      </div>
                                    </div>
                                  )}
                                  {details.selectedMonthStatus.insuranceRecord && (
                                    <div className="field-box" style={{ padding: '1rem', borderRadius: 14, background: 'var(--black-a25)' }}>
                                      <p style={{ fontSize: 11, fontWeight: 700, color: 'var(--success)', marginBottom: 10 }}>بيانات التأمينات</p>
                                      <div className="font-mono-pro" style={{ fontSize: 12, color: 'var(--ink-4)', display: 'flex', flexDirection: 'column', gap: 6 }}>
                                        <span>الرقم التأميني: <strong style={{ color: 'var(--ink-0)' }}>{String(details.selectedMonthStatus.insuranceRecord.insurance_number || '--')}</strong></span>
                                        <span>الوظيفة: <strong style={{ color: 'var(--ink-0)' }}>{String(details.selectedMonthStatus.insuranceRecord.job_title || '--')}</strong></span>
                                        <span>المنطقة: <strong style={{ color: 'var(--ink-0)' }}>{String(details.selectedMonthStatus.insuranceRecord.region || '--')}</strong></span>
                                      </div>
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        })()}

                        {/* Employee Profile */}
                        <div
                          className={`glass-card${detailsDanger ? ` ${DANGER_CARD_CLASS}` : ''}`}
                          style={{ borderRadius: 24, overflow: 'hidden' }}
                        >
                          {/* Header */}
                          <div className={detailsDanger ? 'danger-header' : undefined} style={{ padding: '1.5rem 2rem', background: 'var(--bg)', borderBottom: '1px solid var(--brand-wash-2)', display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 16 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
                              <div style={{ width: 56, height: 56, borderRadius: 18, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--brand-wash-3)', border: '1px solid var(--brand-wash-5)' }}>
                                <User style={{ width: 28, height: 28, color: 'var(--primary)' }} />
                              </div>
                              <div>
                                <h3 style={{ fontSize: 20, fontWeight: 900, color: 'var(--ink-0)', margin: '0 0 6px', letterSpacing: '-0.2px' }}>
                                  {details.identifiers.employee_name || 'موظف غير مسمى'}
                                </h3>
                                <div style={{ display: 'flex', gap: 8 }}>
                                  <span className="badge-brand font-mono-pro" style={{ fontSize: 11, padding: '3px 10px', borderRadius: 8, fontWeight: 700 }}>
                                    كود: {details.identifiers.employee_code || '--'}
                                  </span>
                                  <span className="badge-slate font-mono-pro" style={{ fontSize: 11, padding: '3px 10px', borderRadius: 8, fontWeight: 700 }}>
                                    ق.ق: {details.identifiers.national_id || '--'}
                                  </span>
                                </div>
                              </div>
                            </div>
                            {details.incomingInsurance.company_account && (
                              <div style={{ textAlign: 'right' }}>
                                <p style={{ fontSize: 10, color: 'var(--success)', opacity: 0.7, textTransform: 'uppercase', letterSpacing: '0.08em', marginBottom: 4 }}>Account</p>
                                <span className="font-mono-pro" style={{ fontSize: 26, fontWeight: 900, color: 'var(--success)' }}>{details.incomingInsurance.company_account}</span>
                              </div>
                            )}
                          </div>

                          {/* status chips */}
                          <div style={{ margin: '0 2rem 1.25rem' }}>
                            <StatusChips chips={headerStateOf(details)} size={14} />
                          </div>

                          {/* Fields */}
                          <div style={{ padding: '1.5rem 2rem' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 16 }}>
                              <ShieldCheck style={{ width: 15, height: 15, color: 'var(--primary)' }} />
                              <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--ink-3)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>بيانات التأمينات — من طبقة المصدر</span>
                            </div>
                            {(() => {
                              // The same layer the card reads (Hassan, 2026-12-26): a block that read the
                              // warad row directly showed a second, different value for the same field.
                              const fs = (f: string) => (details.field_sources?.[f]?.effective_value as string | undefined) || undefined;
                              const fsSrc = (f: string) => details.field_sources?.[f]?.source_sheet || undefined;
                              return (
                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 10 }}>
                              {[
                                { label: 'الاسم الكامل', value: details.incomingInsurance.record?.employee_name || details.identifiers.employee_name },
                                { label: 'كود الموظف', value: details.incomingInsurance.record?.employee_code || details.identifiers.employee_code || '--', mono: true },
                                { label: 'الرقم القومي', value: details.incomingInsurance.record?.national_id || details.identifiers.national_id, mono: true },
                                { label: 'الشركة', value: details.incomingInsurance.company_account, accent: 'var(--success)' },
                                { label: 'الوظيفة', value: fs('current_job_title'), hint: fsSrc('current_job_title') },
                                { label: 'الرقم التأميني', value: fs('insurance_number'), hint: fsSrc('insurance_number'), mono: true, accent: 'var(--primary)' },
                                { label: 'الحالة التأمينية', value: fs('insurance_status'), hint: fsSrc('insurance_status') },
                                { label: 'الحالة في الشركة', value: fs('company_status'), hint: fsSrc('company_status') },
                                { label: 'التأمين في الدليل', value: details.masterStatus?.insuranceValue },
                                { label: 'بداية الاشتراك', value: fs('insurance_start_date') ? dmy(fs('insurance_start_date')) : undefined, hint: fsSrc('insurance_start_date'), mono: true },
                                { label: 'نهاية الاشتراك', value: fs('subscription_end_date') ? dmy(fs('subscription_end_date')) : undefined, hint: fsSrc('subscription_end_date'), mono: true },
                                { label: 'نوع الاستمارة', value: fs('form_type'), hint: fsSrc('form_type') },
                                { label: 'تاريخ العملية', value: fs('record_date') ? dmy(fs('record_date')) : undefined, hint: fsSrc('record_date'), mono: true },
                                // وارد التأمينات نفسه: هل فيه س1؟ هل فيه س6 بتاريخه؟ (Hassan, 2026-12-07)
                                { label: 'س١ في وارد التأمينات', value: details.resolved?.warad.s1Date ? `متورد — ${dmy(details.resolved.warad.s1Date)}` : 'غير موردة', mono: true },
                                { label: 'س٦ في وارد التأمينات', value: details.resolved?.warad.s6Date ? `متورد — ${dmy(details.resolved.warad.s6Date)}` : 'غير موردة', mono: true },
                                { label: 'سبب الانتهاء', value: fs('termination_reason'), hint: fsSrc('termination_reason') },
                              ].map((item, i) => <DataRow key={i} {...item} />)}
                            </div>
                            );
                            })()}
                          </div>
                        </div>

                        {/* First Appearance & Resignation Grid */}
                        <div className="detail-2col">

                          {/* First Appearance */}
                          <div className="glass-card" style={{ borderRadius: 24, padding: '1.5rem' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 20, paddingBottom: 16, borderBottom: '1px solid var(--slate-wash)' }}>
                              <div style={{ width: 40, height: 40, borderRadius: 12, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--brand-wash-1)', border: '1px solid var(--brand-wash-3)' }}>
                                <Clock style={{ width: 18, height: 18, color: 'var(--primary)' }} />
                              </div>
                              <div>
                                <h4 style={{ fontSize: 14, fontWeight: 700, color: 'var(--ink-0)', margin: 0 }}>أول ظهور تاريخي</h4>
                                <p style={{ fontSize: 11, color: 'var(--ink-3)', margin: 0 }}>أول شهر ظهر فيه الموظف في جميع المصادر</p>
                              </div>
                            </div>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                              {[
                                { label: 'في المرتبات', data: details.firstAppearances.payroll, color: 'var(--primary)', bg: 'var(--primary-a05)', border: 'var(--brand-wash-2)' },
                                { label: 'في التأمينات', data: details.firstAppearances.insurance, color: 'var(--success)', bg: 'var(--success-a08)', border: 'var(--success-wash-2)' },
                                { label: 'في المصدرين معاً', data: details.firstAppearances.both, color: 'var(--violet)', bg: 'var(--violet-a08)', border: 'var(--primary-a07)' },
                              ].map(({ label, data, color, bg, border }) => (
                                <div key={label} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 16px', borderRadius: 14, background: bg, border: `1px solid ${border}` }}>
                                  <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--ink-4)' }}>{label}:</span>
                                  <strong className="font-mono-pro" style={{ fontSize: 13, color: data ? color : 'var(--ink-4)', fontWeight: data ? 800 : 400 }}>
                                    {data ? `${data.month} / ${data.year}` : 'لم يظهر بعد'}
                                  </strong>
                                </div>
                              ))}
                            </div>
                            <p style={{ fontSize: 12, color: 'var(--ink-3)', marginTop: 14, padding: '12px 14px', borderRadius: 12, background: 'var(--ink-wash-1)', border: '1px solid var(--slate-wash)', lineHeight: 1.7 }}>
                              📌 {details.firstAppearances.notes}
                            </p>
                          </div>

                          {/* Resignation */}
                          <div className="glass-card" style={{ borderRadius: 24, padding: '1.5rem' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 20, paddingBottom: 16, borderBottom: '1px solid var(--slate-wash)' }}>
                              <div style={{ width: 40, height: 40, borderRadius: 12, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--pink-a1-2)', border: '1px solid var(--pink-a2-2)' }}>
                                <Briefcase style={{ width: 18, height: 18, color: 'var(--danger)' }} />
                              </div>
                              <div>
                                <h4 style={{ fontSize: 14, fontWeight: 700, color: 'var(--ink-0)', margin: 0 }}>سجل الاستقالات</h4>
                                <p style={{ fontSize: 11, color: 'var(--ink-3)', margin: 0 }}>التحقق من وجود قيد استقالة</p>
                              </div>
                            </div>
                            {details.resignation.found ? (
                              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                                {details.resignation.records.map((r, i) => (
                                  <div key={i} style={{ padding: '1rem', borderRadius: 14, background: 'var(--pink-a08)', border: '1px solid var(--pink-a2-2)', display: 'flex', flexDirection: 'column', gap: 8 }}>
                                    {[
                                      { k: 'تاريخ الاستقالة', v: r.resignation_date },
                                      { k: 'آخر يوم عمل', v: r.last_working_day },
                                      { k: 'نوع الاستقالة', v: r.resignation_type },
                                      { k: 'نوع توريد التأمينات', v: r.insurance_supply_type },
                                      { k: 'تاريخ التوريد', v: r.supply_date },
                                    ].map(({ k, v }) => (
                                      <div key={k} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12 }}>
                                        <span style={{ color: 'var(--ink-4)' }}>{k}:</span>
                                        <strong className="font-mono-pro" style={{ color: 'var(--ink-0)' }}>{String(v || '--')}</strong>
                                      </div>
                                    ))}
                                  </div>
                                ))}
                              </div>
                            ) : (
                              <div style={{ padding: '1.5rem', display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center', gap: 12 }}>
                                <div style={{ width: 64, height: 64, borderRadius: 18, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--success-a12)', border: '2px solid var(--success-a35)', marginBottom: 4 }}>
                                  <span style={{ fontSize: 30 }}></span>
                                </div>
                                <div>
                                  <p style={{ fontSize: 14, fontWeight: 900, color: 'var(--success)', marginBottom: 6 }}>تم الفحص — لا توجد استقالة مسجلة</p>
                                </div>
                                <div style={{ padding: '8px 16px', borderRadius: 10, background: 'var(--success-a08)', border: '1px solid var(--success-wash-2)', fontSize: 11, color: 'var(--success)', fontWeight: 700 }}>
                                  تم البحث في سجل الاستقالات ولم يُعثر على سجل
                                </div>
                              </div>
                            )}
                          </div>
                        </div>

                        {/* Historical Table */}
                        <div className="glass-card" style={{ borderRadius: 24, overflow: 'hidden' }}>
                          <div style={{ padding: '1rem 1.5rem', display: 'flex', alignItems: 'center', gap: 12, borderBottom: '1px solid var(--slate-wash)', background: 'var(--ink-wash-1)' }}>
                            <div style={{ width: 36, height: 36, borderRadius: 10, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--brand-wash-1)', border: '1px solid var(--brand-wash-3)' }}>
                              <History style={{ width: 17, height: 17, color: 'var(--primary)' }} />
                            </div>
                            <div>
                              <p style={{ fontSize: 14, fontWeight: 700, color: 'var(--ink-0)', margin: 0 }}>السجل التاريخي الشهري</p>
                              <p style={{ fontSize: 11, color: 'var(--ink-3)', margin: 0 }}>{details.allMonthsHistory.length} شهر مستورد</p>
                            </div>
                          </div>
                          {details.allMonthsHistory.length === 0 ? (
                            <div style={{ padding: '3rem', textAlign: 'center', color: 'var(--ink-4)' }}>
                              <Layers style={{ width: 36, height: 36, margin: '0 auto 10px', opacity: 0.3 }} />
                              <p style={{ margin: 0 }}>لم يتم استيراد أي ملفات شهرية بعد.</p>
                            </div>
                          ) : (
                            <>
                              {/* Desktop History Table (>= 768px) */}
                              <div className="table-scroll hide-mobile">
                                <table className="table-dark">
                                  <thead>
                                    <tr>
                                      <th>الفترة</th>
                                      <th>ملف المرتبات</th>
                                      <th>ملف التأمينات</th>
                                      <th>النتيجة</th>
                                      <th>أيام الحضور</th>
                                      <th>الوظيفة</th>
                                      <th>الإدارة</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {details.allMonthsHistory.map((h, i) => {
                                      const isSelected = h.year === selectedYear && h.month === selectedMonth;
                                      const { badgeCls } = getStatusCfg(h.statusSummary);
                                      const hasPayroll = h.payrollRecord != null;
                                      const hasInsurance = h.insuranceRecord != null;
                                      return (
                                        <tr
                                          key={i}
                                          onClick={() => handlePeriodChange(h.year, h.month)}
                                          style={{
                                            cursor: 'pointer',
                                            background: isSelected ? 'var(--brand-wash-1)' : undefined,
                                            transition: 'background 0.15s ease',
                                          }}
                                          title="اضغط لتدقيق ومقارنة بيانات هذا الشهر"
                                        >
                                          <td className="font-mono-pro" style={{ fontWeight: 800, color: isSelected ? 'var(--primary)' : 'var(--ink-0)', whiteSpace: 'nowrap' }}>
                                            {isSelected && <span style={{ display: 'inline-block', width: 6, height: 6, borderRadius: '50%', background: 'var(--primary)', marginLeft: 8, verticalAlign: 'middle', animation: 'orb-pulse 2s ease-in-out infinite' }} />}
                                            {h.month}/{h.year}
                                          </td>
                                          <td>
                                            {hasPayroll ? (
                                              <span className="badge-emerald" style={{ fontSize: 11, padding: '3px 10px', borderRadius: 8, fontWeight: 700, color: 'var(--ink-0)' }}>مسجل</span>
                                            ) : h.payrollImported ? (
                                              <span className="badge-rose" style={{ fontSize: 11, padding: '3px 10px', borderRadius: 8, opacity: 0.85, color: 'var(--ink-0)' }}>غير مسجل</span>
                                            ) : (
                                              <span className="badge-slate" style={{ fontSize: 11, padding: '3px 10px', borderRadius: 8, opacity: 0.55, color: 'var(--ink-0)' }}>غير مستورد</span>
                                            )}
                                          </td>
                                          <td>
                                            {hasInsurance ? (
                                              <span className="badge-emerald" style={{ fontSize: 11, padding: '3px 10px', borderRadius: 8, fontWeight: 700, color: 'var(--ink-0)' }}>مسجل</span>
                                            ) : h.insuranceImported ? (
                                              <span className="badge-rose" style={{ fontSize: 11, padding: '3px 10px', borderRadius: 8, opacity: 0.85, color: 'var(--ink-0)' }}>غير مسجل</span>
                                            ) : (
                                              <span className="badge-slate" style={{ fontSize: 11, padding: '3px 10px', borderRadius: 8, opacity: 0.55, color: 'var(--ink-0)' }}>غير مستورد</span>
                                            )}
                                          </td>
                                          <td>
                                            <span className={badgeCls} style={{ fontSize: 11, padding: '3px 10px', borderRadius: 8, fontWeight: 700, color: 'var(--ink-0)' }}>{h.statusSummary}</span>
                                          </td>
                                          <td className="font-mono-pro" style={{ fontWeight: 700, color: 'var(--ink-0)' }}>
                                            {h.payrollRecord?.attendance_days != null ? String(h.payrollRecord.attendance_days) : '--'}
                                          </td>
                                          <td style={{ color: 'var(--ink-0)', fontWeight: 600 }}>{String(h.payrollRecord?.job_title || h.insuranceRecord?.job_title || '--')}</td>
                                          <td style={{ color: 'var(--ink-0)', fontWeight: 600 }}>{String(h.payrollRecord?.department || h.insuranceRecord?.department || '--')}</td>
                                        </tr>
                                      );
                                    })}
                                  </tbody>
                                </table>
                              </div>

                              {/* Mobile History Cards (< 768px - No Horizontal Scroll!) */}
                              <div className="show-mobile-flex" style={{ flexDirection: 'column', gap: 10, padding: 12 }}>
                                {details.allMonthsHistory.map((h, i) => {
                                  const isSelected = h.year === selectedYear && h.month === selectedMonth;
                                  const { badgeCls } = getStatusCfg(h.statusSummary);
                                  const hasPayroll = h.payrollRecord != null;
                                  const hasInsurance = h.insuranceRecord != null;
                                  return (
                                    <div
                                      key={`hist_card_${i}`}
                                      role="button"
                                      tabIndex={0}
                                      aria-pressed={isSelected}
                                      aria-label={`عرض بيانات شهر ${h.month}/${h.year}`}
                                      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); handlePeriodChange(h.year, h.month); } }}
                                      onClick={() => handlePeriodChange(h.year, h.month)}
                                      style={{
                                        background: isSelected ? 'var(--primary-a05)' : 'var(--ink-wash-1)',
                                        border: `1px solid ${isSelected ? 'var(--primary-a24)' : 'var(--ink-wash-4)'}`,
                                        borderRadius: 14,
                                        padding: 14,
                                        display: 'flex',
                                        flexDirection: 'column',
                                        gap: 10,
                                        cursor: 'pointer',
                                      }}
                                    >
                                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                        <span className="font-mono-pro" style={{ fontSize: 14, fontWeight: 800, color: isSelected ? 'var(--primary)' : 'var(--ink-0)' }}>
                                          فترة {h.month} / {h.year} {isSelected && '(قيد العرض)'}
                                        </span>
                                        <span className={badgeCls} style={{ fontSize: 11, padding: '3px 8px', borderRadius: 6, fontWeight: 700, color: 'var(--ink-0)' }}>
                                          {h.statusSummary}
                                        </span>
                                      </div>
                                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                                        <div style={{ background: 'var(--ink-wash-1)', borderRadius: 8, padding: '6px 8px', fontSize: 11 }}>
                                          <span style={{ color: 'var(--ink-4)' }}>المرتبات: </span>
                                          <strong style={{ color: hasPayroll ? 'var(--success)' : h.payrollImported ? 'var(--danger)' : 'var(--ink-3)' }}>
                                            {hasPayroll ? 'مسجل' : h.payrollImported ? 'غير مسجل' : 'غير مستورد'}
                                          </strong>
                                        </div>
                                        <div style={{ background: 'var(--ink-wash-1)', borderRadius: 8, padding: '6px 8px', fontSize: 11 }}>
                                          <span style={{ color: 'var(--ink-4)' }}>التأمينات: </span>
                                          <strong style={{ color: hasInsurance ? 'var(--success)' : h.insuranceImported ? 'var(--danger)' : 'var(--ink-3)' }}>
                                            {hasInsurance ? 'مسجل' : h.insuranceImported ? 'غير مسجل' : 'غير مستورد'}
                                          </strong>
                                        </div>
                                      </div>
                                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12, paddingTop: 6, borderTop: '1px solid var(--ink-wash-3)' }}>
                                        <span style={{ color: 'var(--ink-4)' }}>أيام الحضور:</span>
                                        <span className="font-mono-pro" style={{ color: 'var(--success)', fontWeight: 800 }}>
                                          {h.payrollRecord?.attendance_days != null ? `${h.payrollRecord.attendance_days} يوم` : '--'}
                                        </span>
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            </>
                          )}
                        </div>
                      </>
                    )}

                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {/* ═══ EMPTY STATE ═══ */}
            <AnimatePresence>
              {!loadingDetails && !details && candidates.length === 0 && (
                <motion.div
                  initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
                  className="glass-card"
                  style={{ borderRadius: 28, padding: '5rem 2rem', textAlign: 'center' }}
                >
                  <div style={{ position: 'relative', width: 80, height: 80, margin: '0 auto 24px' }}>
                    <div style={{ position: 'absolute', inset: -10, borderRadius: '50%', background: 'transparent', animation: 'orb-pulse 3s ease-in-out infinite' }} />
                    <div style={{ position: 'relative', width: 80, height: 80, borderRadius: 22, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--brand-wash-1)', border: '1px solid var(--brand-wash-4)' }}>
                      <Layers style={{ width: 40, height: 40, color: 'var(--primary)' }} />
                    </div>
                  </div>
                  <h3 style={{ fontSize: 22, fontWeight: 900, color: 'var(--ink-0)', margin: '0 0 12px' }}>البحث بالرقم القومي للموظف</h3>
                  <p style={{ fontSize: 13, color: 'var(--ink-4)', maxWidth: 460, margin: '0 auto 28px', lineHeight: 1.8 }}>
                    أدخل الرقم القومي للموظف (14 رقماً) في شريط البحث أعلاه لاستدعاء بطاقة البيانات الشاملة وفحص الحالة التأمينية والمالي بدقة
                  </p>
                  <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 16 }}>
                    {[
                      { icon: Building2, label: 'فحص أرقام وارد التأمين' },
                      { icon: FileSpreadsheet, label: 'مقارنة ملفات المرتبات' },
                      { icon: History, label: 'سجل تاريخي شهري' },
                    ].map(({ icon: Icon, label }) => (
                      <div key={label} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: 'var(--ink-3)' }}>
                        <Icon style={{ width: 15, height: 15 }} />
                        {label}
                      </div>
                    ))}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </>
        )}

      </main>
    </div>
  );
    }
