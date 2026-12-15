'use client';

import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import * as XLSX from 'xlsx';
import { Search, Printer, FileSpreadsheet, Plus, Trash2, Landmark, Download } from 'lucide-react';
import { buildLetterPdf } from '@/lib/hrLetterPdf';

const qTh: React.CSSProperties = { padding: '8px 10px', textAlign: 'right', fontWeight: 800, color: 'var(--ink-1)' };
const qTd: React.CSSProperties = { padding: '8px 10px', textAlign: 'right', color: 'var(--ink-1)' };

type QOption = { key: string; year: number; quarter: number; label: string; months: number[]; monthNames: string[] };

type MonthDetail = {
  month: number; name: string; net: number;
  /** the salary column of that month: «الراتب» in July, «اجمالي المستحق» in August and September */
  salary: number;
  transferNet: number;
  /** null when the file has no attendance column for that month */
  days: number | null;
  /** false when the quarter has no payroll row for that month */
  present: boolean;
};
type Preview = {
  employee: {
    code: string; name: string; nid: string; job: string; insJob: string; insWage: number;
    hireDate: string; region: string; department: string; address: string; account: string;
  };
  quarter: string; sector: string; entity: string;
  months: MonthDetail[]; quarterAverages: { months: number; salary: number; transferNet: number };
  workedMonths: number; average: number; words: string; amount: number; startIso: string;
  warning?: string;
  letter: {
    entity: string; bodyText: string; printDate: string;
    governorate: string; region: string; department: string; accountName: string;
  };
};

const SECTORS = [
  { id: 'bank', label: 'بنوك' },
  { id: 'consumer', label: 'تمويل استهلاكي' },
  { id: 'installment', label: 'تقسيط' },
  { id: 'gov', label: 'جهة حكومية' },
];

const DEFAULT_ENTITIES: Record<string, string[]> = {
  bank: ['البنك الاهلى', 'البنك الأهلي المصري', 'بنك مصر', 'بنك القاهرة', 'البنك التجاري الدولي (CIB)', 'بنك الإسكندرية', 'البنك العربي الأفريقي الدولي', 'QNB الأهلي', 'بنك SAIB', 'بنك أبوظبي الإسلامي', 'بنك الإمارات دبي الوطني', 'بنك فيصل الإسلامي', 'بنك التعمير والإسكان', 'بنك قناة السويس', 'البنك العقاري المصري العربي', 'بنك HSBC مصر', 'بنك كريدي أجريكول مصر', 'بنك عوده', 'البنك الأهلي الكويتي', 'بنك البركة مصر'],
  consumer: ['فاليو', 'كونتكت', 'سهولة', 'هالان', 'بريميوم كارد', 'بلينك', 'شهري', 'بدايتي', 'أمان', 'فوري', 'درايف', 'جلو سكورب', 'ميد تقسيط', 'رواج'],
  installment: ['فاليو', 'كونتكت', 'سهولة', 'هالان', 'أمان', 'سيمبل', 'بدايتي', 'شهري'],
  gov: ['صندوق الإسكان الاجتماعي ودعم التمويل العقاري', 'بنك ناصر الاجتماعي', 'الإدارة العامة للمرور'],
};

const QUARTERS = [
  { id: 'Q1', label: 'Q1 — يناير إلى مارس' },
  { id: 'Q2', label: 'Q2 — أبريل إلى يونيو' },
  { id: 'Q3', label: 'Q3 — يوليو إلى سبتمبر' },
  { id: 'Q4', label: 'Q4 — أكتوبر إلى ديسمبر' },
];

type PrintedRow = { code: string; name: string; nid: string; entity: string; quarter: string; amount: number; date: string };

const REQUESTS_HEADERS = ['الكود', 'الاسم', 'الرقم القومى ', 'الطلب', 'الحاله', 'التاريخ ', 'المستلم ', 'ملاحضات '];

const card: CSSProperties = {
  background: 'var(--ink-wash-2)',
  border: '1px solid var(--ink-wash-6)',
  borderRadius: 18,
  padding: 20,
  marginBottom: 16,
};
const h2style: CSSProperties = { fontSize: 15, fontWeight: 800, color: 'var(--ink-0)', margin: '0 0 12px', display: 'flex', alignItems: 'center', gap: 8 };
const labelStyle: CSSProperties = { display: 'block', fontSize: 12, fontWeight: 700, color: 'var(--ink-3)', marginBottom: 6 };
const inputStyle: CSSProperties = {
  width: '100%', padding: '11px 14px', borderRadius: 12,
  background: 'var(--ink-wash-3)', border: '1px solid var(--ink-wash-6)',
  color: 'var(--ink-0)', fontSize: 13, fontFamily: 'inherit', outline: 'none', boxSizing: 'border-box',
};
const selectStyle: CSSProperties = { ...inputStyle, padding: '10px 12px' };
const optionStyle: CSSProperties = { background: 'var(--surface)' };
const primaryBtn = (disabled: boolean): CSSProperties => ({
  display: 'inline-flex', alignItems: 'center', gap: 6,
  padding: '11px 18px', borderRadius: 12, border: '1px solid var(--primary)',
  background: disabled ? 'var(--primary-a4)' : 'var(--primary)',
  color: 'var(--white)', fontSize: 13, fontWeight: 700, fontFamily: 'inherit',
  cursor: disabled ? 'not-allowed' : 'pointer',
});
const secondaryBtn = (disabled: boolean): CSSProperties => ({
  display: 'inline-flex', alignItems: 'center', gap: 6,
  padding: '11px 16px', borderRadius: 12,
  background: 'var(--ink-wash-3)', border: '1px solid var(--ink-wash-6)',
  color: disabled ? 'var(--ink-3)' : 'var(--ink-2)', fontSize: 13, fontWeight: 700, fontFamily: 'inherit',
  cursor: disabled ? 'not-allowed' : 'pointer',
});


// Two-page on-screen preview (front = letter, back = blank + very faint line). Text comes from the same
// function that builds the Word file, so what shows here is what goes into the file.
const PAGE_W = 612, PAGE_H = 792;
const faint: CSSProperties = { color: 'var(--slate-tone-2)', fontSize: 9, textAlign: 'center', padding: '2px 0', whiteSpace: 'nowrap' };

function LetterPreview({ letter, assets }: { letter: Preview['letter']; assets: { logo: string; footer: string } | null }) {
  const page: CSSProperties = {
    position: 'relative', width: PAGE_W, height: PAGE_H, background: 'var(--white)', color: 'var(--black-tone-1)',
    boxShadow: '0 2px 12px var(--black-a5)', margin: '0 auto 16px', overflow: 'hidden', direction: 'rtl',
    fontFamily: 'Arial, sans-serif', boxSizing: 'border-box',
  };
  const line: CSSProperties = { fontSize: 14, fontWeight: 700, lineHeight: 1.9, margin: '0 0 6px' };
  const labels = ['المحافظة', 'المنطقة', 'الإدارة', 'تاريخ الطباعة', 'الشركة'];
  const values = [letter.governorate, letter.region, letter.department, letter.printDate, letter.accountName];
  return (
    <div id="hr-letter-preview">
      <style>{`
        @media print {
          html, body { background: var(--surface) !important; }
          body * { visibility: hidden !important; }
          #hr-letter-preview, #hr-letter-preview * { visibility: visible !important; }
          #hr-letter-preview .hr-cap { display: none !important; }
          #hr-letter-preview, #hr-letter-preview * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
          #hr-letter-preview { position: absolute; left: 0; top: 0; width: ${PAGE_W}px; zoom: 1.3333; }
          #hr-letter-preview .hr-page { box-shadow: none !important; margin: 0 !important; page-break-after: always; break-after: page; }
          #hr-letter-preview .hr-page:last-of-type { page-break-after: auto; break-after: auto; }
          @page { size: letter; margin: 0; }
        }
      `}</style>
      <div className="hr-cap" style={{ textAlign: 'center', fontSize: 12, color: 'var(--ink-3)', marginBottom: 8 }}>الصفحة الأولى (الوش)</div>
      <div className="hr-page" style={page}>
        <div style={{ position: 'absolute', inset: 24, border: '4px double var(--black-tone-1)', pointerEvents: 'none' }} />
        {assets && <img alt="" src={assets.logo} style={{ position: 'absolute', top: 45, right: 72, width: 207 }} />}
        <div style={{ position: 'absolute', top: 124, right: 72, left: 40 }}>
          <p style={line}>مقدمة من / شركة المؤسسة العربية للتوريدات والمقاولات العمومية</p>
          <p style={line}>السادة/ {letter.entity}</p>
          <p style={{ ...line, textAlign: 'center' }}>`تحية طيبة وبعد،`</p>
          <p style={line}>{letter.bodyText}</p>
          <p style={line}>وقد أعطي له هذا الخطاب لتقديمه لسيادتكم وذلك بناء علي طلبه وبدون أدني مسئولية علي الشركة</p>
          <p style={{ ...line, textAlign: 'center' }}>وتفضلوا بقبول فائق الاحترام والتقدير ،،،</p>
          <p style={line}>تحريرا في :  {letter.printDate}</p>
          <p style={line}>مسئول الموارد البشرية</p>
        </div>
        {assets && <img alt="" src={assets.footer} style={{ position: 'absolute', bottom: 34, left: 46, width: 520 }} />}
      </div>
      <div className="hr-cap" style={{ textAlign: 'center', fontSize: 12, color: 'var(--ink-3)', marginBottom: 8 }}>الصفحة الثانية (الضهر): أبيض وفيه سطر خفيف جداً تحت</div>
      <div className="hr-page" style={page}>
        <div style={{ position: 'absolute', bottom: 40, right: 40, left: 40 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)' }}>
            {labels.map((l) => <div key={l} style={{ ...faint, fontWeight: 700 }}>{l}</div>)}
            {values.map((v, i) => <div key={i} style={faint}>{v || 'لا توجد قيمة مسجلة'}</div>)}
          </div>
        </div>
      </div>
    </div>
  );
}

export default function HrLetterPage() {
  const [nid, setNid] = useState('');
  const [sector, setSector] = useState('bank');
  const [entity, setEntity] = useState(DEFAULT_ENTITIES.bank[0]);
  const [customEntity, setCustomEntity] = useState('');
  // The quarters come from the data itself (Hassan, 2026-12-15): only a quarter that
  // has at least one month with payroll rows is offered, newest first.
  const [quarterOptions, setQuarterOptions] = useState<QOption[]>([]);
  const [quarterKey, setQuarterKey] = useState('');
  const [account, setAccount] = useState('all');
  const [accounts, setAccounts] = useState<Array<{ code: string; name: string }>>([]);
  const [quartersLoading, setQuartersLoading] = useState(true);
  const selectedQuarter = quarterOptions.find((q) => q.key === quarterKey) || null;
  const quarter = selectedQuarter ? `Q${selectedQuarter.quarter}` : '';
  const quarterYear = selectedQuarter ? selectedQuarter.year : null;
  const [preview, setPreview] = useState<Preview | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [printed, setPrinted] = useState<PrintedRow[]>([]);
  const [customLists, setCustomLists] = useState<Record<string, string[]>>({});
  const [assets, setAssets] = useState<{ logo: string; footer: string } | null>(null);
  const [pdfBusy, setPdfBusy] = useState(false);

  useEffect(() => {
    try {
      setPrinted(JSON.parse(localStorage.getItem('hr-letter-printed') || '[]'));
      setCustomLists(JSON.parse(localStorage.getItem('hr-letter-entities') || '{}'));
    } catch { /* ignore */ }
  }, []);

  // One read builds the list; a new import shows up on the next open, no code change.
  useEffect(() => {
    let alive = true;
    setQuartersLoading(true);
    fetch(`/api/hr-letter?quarters=1&account=${encodeURIComponent(account)}`)
      .then((r) => r.json())
      .then((d) => {
        if (!alive) return;
        const list: QOption[] = d.quarters || [];
        setQuarterOptions(list);
        setAccounts(d.accounts || []);
        setQuarterKey((prev) => (list.some((q) => q.key === prev) ? prev : list[0]?.key || ''));
      })
      .catch(() => { if (alive) setQuarterOptions([]); })
      .finally(() => { if (alive) setQuartersLoading(false); });
    return () => { alive = false; };
  }, [account]);

  useEffect(() => {
    if (preview && !assets) {
      fetch('/api/hr-letter?assets=1').then((r) => r.json()).then(setAssets).catch(() => { /* preview still works without pictures */ });
    }
  }, [preview, assets]);

  const entities = useMemo(
    () => [...(DEFAULT_ENTITIES[sector] || []), ...(customLists[sector] || [])],
    [sector, customLists],
  );

  const effectiveEntity = entity === '__custom__' ? customEntity.trim() : entity;

  async function load(n: string, s: string, e: string, q: string) {
    setLoading(true);
    setError('');
    try {
      const res = await fetch(`/api/hr-letter?nid=${encodeURIComponent(n)}&sector=${s}&entity=${encodeURIComponent(e)}&quarter=${q}${quarterYear ? `&year=${quarterYear}` : ''}&account=${encodeURIComponent(account)}`);
      const data = await res.json();
      if (!res.ok) { setPreview(null); setError(data.error || 'حصل خطأ'); return; }
      setPreview(data);
    } catch {
      setError('تعذر الاتصال');
    } finally {
      setLoading(false);
    }
  }

  function search() { if (nid.trim() && quarter) load(nid.trim(), sector, effectiveEntity, quarter); }
  function reselect(nextSector: string, nextEntity: string) {
    setSector(nextSector); setEntity(nextEntity);
    if (preview && quarter) load(nid.trim(), nextSector, nextEntity === '__custom__' ? customEntity.trim() : nextEntity, quarter);
  }

  function printWord() {
    if (!preview || !effectiveEntity) return;
    const url = `/api/hr-letter?nid=${encodeURIComponent(nid.trim())}&sector=${sector}&entity=${encodeURIComponent(effectiveEntity)}&quarter=${quarter}${quarterYear ? `&year=${quarterYear}` : ''}&account=${encodeURIComponent(account)}&download=docx`;
    window.location.href = url;
  }

  // الورقتين بيتعملوا ملف PDF من السيستم نفسه، عشان المتصفح ميطبعش وقت الطباعة واللينك ورقم الصفحة.
  async function printPdf() {
    if (!preview || pdfBusy) return;
    const pages = Array.from(document.querySelectorAll<HTMLElement>('#hr-letter-preview .hr-page'));
    if (!pages.length) return;
    setPdfBusy(true);
    try {
      const safeName = (preview.employee.name || 'letter').replace(/[\\/:*?"<>|]/g, ' ').trim();
      await buildLetterPdf(pages, `مفردات مرتب - ${safeName}.pdf`);
    } catch {
      setError('تعذر تجهيز ملف PDF، أعد المحاولة');
    } finally {
      setPdfBusy(false);
    }
  }

  function addToExcel() {
    if (!preview || !effectiveEntity) return;
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });
    const row: PrintedRow = {
      code: preview.employee.code, name: preview.employee.name, nid: preview.employee.nid,
      entity: effectiveEntity, quarter, amount: preview.amount, date: today,
    };
    const next = [...printed.filter((r) => !(r.nid === row.nid && r.entity === row.entity)), row];
    setPrinted(next);
    localStorage.setItem('hr-letter-printed', JSON.stringify(next));
  }

  function removeRow(i: number) {
    const next = printed.filter((_, idx) => idx !== i);
    setPrinted(next);
    localStorage.setItem('hr-letter-printed', JSON.stringify(next));
  }

  function exportExcel() {
    const rows = printed.map((r) => ({
      [REQUESTS_HEADERS[0]]: r.code, [REQUESTS_HEADERS[1]]: r.name, [REQUESTS_HEADERS[2]]: r.nid,
      [REQUESTS_HEADERS[3]]: 'مفردات مرتب', [REQUESTS_HEADERS[4]]: '', [REQUESTS_HEADERS[5]]: r.date,
      [REQUESTS_HEADERS[6]]: '', [REQUESTS_HEADERS[7]]: `${r.entity} — ${r.quarter} — ${r.amount.toLocaleString('en-US')}`,
    }));
    const ws = XLSX.utils.json_to_sheet(rows, { header: REQUESTS_HEADERS });
    ws['!cols'] = [{ wch: 10 }, { wch: 34 }, { wch: 18 }, { wch: 14 }, { wch: 12 }, { wch: 14 }, { wch: 12 }, { wch: 46 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'مفردات مرتب');
    XLSX.writeFile(wb, 'hr-letters.xlsx');
  }

  function saveCustomEntity() {
    const v = customEntity.trim();
    if (!v) return;
    const next = { ...customLists, [sector]: [...(customLists[sector] || []), v] };
    setCustomLists(next);
    localStorage.setItem('hr-letter-entities', JSON.stringify(next));
    setEntity(v);
    setCustomEntity('');
  }

  return (
    <div dir="rtl" style={{ maxWidth: 860, margin: '0 auto', padding: '28px 20px 60px' }}>

      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 6 }}>
        <h1 style={{ fontSize: 22, fontWeight: 900, color: 'var(--ink-0)', margin: 0 }}>مفردات مرتب</h1>
        <span style={{ padding: '3px 10px', borderRadius: 9999, fontSize: 12, fontWeight: 700, background: 'var(--brand-wash-3)', color: 'var(--primary)', border: '1px solid var(--brand-wash-4)' }}>
          خطاب رسمي بصيغة وورد
        </span>
      </div>
      <p style={{ fontSize: 12, color: 'var(--ink-4)', margin: '0 0 20px' }}>
        خطاب مفردات المرتب لموظف بالرقم القومي: بنوك، تمويل استهلاكي، تقسيط، أو جهة حكومية — مع تصدير Excel بنفس أعمدة ورقة الطلبات.
      </p>

      {/* 1) Employee */}
      <div style={card}>
        <h2 style={h2style}><Search style={{ width: 15, height: 15, color: 'var(--primary)' }} /> 1) الموظف</h2>
        <div style={{ display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <div style={{ flex: 1, minWidth: 240 }}>
            <label style={labelStyle}>الرقم القومي</label>
            <input style={inputStyle} value={nid} maxLength={14} inputMode="numeric"
              onChange={(e) => setNid(e.target.value.replace(/\D/g, ''))}
              onKeyDown={(e) => e.key === 'Enter' && search()} placeholder="14 رقم" />
          </div>
          <button onClick={search} disabled={loading || nid.length !== 14} style={primaryBtn(loading || nid.length !== 14)}>
            <Search style={{ width: 14, height: 14 }} />
            {loading ? 'جاري البحث…' : 'بحث'}
          </button>
        </div>
        {/* The company and the quarter are picked before the search: the quarter
            list comes from the payroll data itself (Hassan, 2026-12-15). */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12, marginTop: 12 }}>
            <div>
              <label style={labelStyle}>الشركة</label>
              <select style={selectStyle} value={account} onChange={(e) => { setAccount(e.target.value); setPreview(null); }}>
                <option value="all" style={optionStyle}>كل الشركات</option>
                {accounts.map((a) => <option key={a.code} value={a.code} style={optionStyle}>{a.name}</option>)}
              </select>
            </div>
            <div>
              <label style={labelStyle}>الربع</label>
              <select
                style={selectStyle}
                value={quarterKey}
                disabled={quartersLoading || quarterOptions.length === 0}
                onChange={(e) => { setQuarterKey(e.target.value); setPreview(null); }}
              >
                {quarterOptions.map((q) => (
                  <option key={q.key} value={q.key} style={optionStyle}>
                    {q.label} — {q.monthNames.join(' · ')}
                  </option>
                ))}
              </select>
              {!quartersLoading && quarterOptions.length === 0 && (
                <div style={{ marginTop: 6, fontSize: 12, color: 'var(--warn)' }}>لا توجد مرتبات مرفوعة</div>
              )}
            </div>
        </div>
        {error && (
          <div style={{ marginTop: 12, borderRadius: 12, border: '1px solid var(--danger-a28)', background: 'var(--danger-a07)', padding: '10px 14px', fontSize: 13, color: 'var(--danger)' }}>
            {error}
          </div>
        )}
        {preview && (
          <div style={{ marginTop: 12, borderRadius: 12, border: '1px dashed var(--ink-wash-8)', background: 'var(--ink-wash-2)', padding: '12px 14px', fontSize: 13, lineHeight: 2, color: 'var(--ink-2)' }}>
            <b style={{ color: 'var(--ink-0)' }}>{preview.employee.name}</b>
            <span style={{ color: 'var(--ink-3)' }}> — كود: {preview.employee.code}</span>
            {preview.employee.account && (
              <span style={{ marginRight: 8, borderRadius: 9999, padding: '2px 10px', fontSize: 11, fontWeight: 700, background: 'var(--success-a15-2)', color: 'var(--success)', border: '1px solid var(--success-line)' }}>
                {preview.employee.account}
              </span>
            )}
            <br />
            الوظيفة (المرتبات): <b style={{ color: 'var(--ink-0)' }}>{preview.employee.job || 'لا توجد قيمة مسجلة'}</b>
            {preview.employee.insJob && <> &nbsp;|&nbsp; الوظيفة في التأمينات: <b style={{ color: 'var(--ink-0)' }}>{preview.employee.insJob}</b></>}
            <br />
            <span style={{ color: 'var(--ink-3)' }}>تاريخ التعيين:</span> {preview.employee.hireDate || 'لا توجد قيمة مسجلة'}
            <span style={{ color: 'var(--ink-3)' }}> &nbsp;|&nbsp; المنطقة:</span> {preview.employee.region || 'لا توجد قيمة مسجلة'}
            <span style={{ color: 'var(--ink-3)' }}> &nbsp;|&nbsp; الإدارة:</span> {preview.employee.department || 'لا توجد قيمة مسجلة'}
          </div>
        )}
      </div>

      {/* 2) Entity & period */}
      {preview && (
        <div style={card}>
          <h2 style={h2style}><Landmark style={{ width: 15, height: 15, color: 'var(--primary)' }} /> 2) الجهة والفترة</h2>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
            <div>
              <label style={labelStyle}>القطاع</label>
              <select style={selectStyle} value={sector}
                onChange={(e) => { const s = e.target.value; setEntity((DEFAULT_ENTITIES[s] || [])[0] || ''); reselect(s, (DEFAULT_ENTITIES[s] || [])[0] || ''); }}>
                {SECTORS.map((s) => <option key={s.id} value={s.id} style={optionStyle}>{s.label}</option>)}
              </select>
            </div>
            <div>
              <label style={labelStyle}>الجهة</label>
              <select style={selectStyle} value={entity} onChange={(e) => reselect(sector, e.target.value)}>
                {entities.map((en) => <option key={en} value={en} style={optionStyle}>{en}</option>)}
                <option value="__custom__" style={optionStyle}>أخرى… (كتابة يدوية)</option>
              </select>
            </div>
          </div>
          {entity === '__custom__' && (
            <div style={{ display: 'flex', gap: 10, alignItems: 'flex-end', marginTop: 12, flexWrap: 'wrap' }}>
              <div style={{ flex: 1, minWidth: 240 }}>
                <label style={labelStyle}>اسم الجهة</label>
                <input style={inputStyle} value={customEntity} onChange={(e) => setCustomEntity(e.target.value)} />
              </div>
              <button onClick={saveCustomEntity} style={secondaryBtn(false)}>
                <Plus style={{ width: 14, height: 14 }} />
                حفظ في القايمة
              </button>
            </div>
          )}
          {sector === 'gov' && (
            <p style={{ marginTop: 10, fontSize: 12, color: 'var(--ink-4)', margin: '10px 0 0' }}>
              جهة حكومية: الوظيفة والمبلغ بيتسحبوا من بيانات التأمينات الرسمية.
            </p>
          )}
        </div>
      )}

      {/* 3) Result */}
      {preview && (
        <div style={card}>
          <h2 style={h2style}><FileSpreadsheet style={{ width: 15, height: 15, color: 'var(--primary)' }} /> 3) النتيجة</h2>
          <div style={{ borderRadius: 12, border: '1px solid var(--danger-a25-2)', background: 'var(--warn-a07)', padding: '12px 14px', fontSize: 14, lineHeight: 2.1, color: 'var(--ink-1)' }}>
            {sector === 'gov' ? (
              <>الأجر التأميني: <span style={{ fontSize: 19, fontWeight: 900, color: 'var(--warn)' }}>{preview.amount.toLocaleString('en-US')} جنيه</span></>
            ) : (
              <>
                صافي التحويل: {preview.months.filter((m) => m.net > 0).map((m) => `${m.name} ${m.net.toLocaleString('en-US')}`).join(' + ')}
                {' إلى '}المتوسط ({preview.workedMonths === 3 ? '3 شهور' : preview.workedMonths === 2 ? 'شهرين' : 'شهر واحد'} عمل):
                <span style={{ fontSize: 19, fontWeight: 900, color: 'var(--warn)' }}> {preview.amount.toLocaleString('en-US')} جنيه</span>
              </>
            )}
            <br />التفقيط: <b style={{ color: 'var(--ink-0)' }}>فقط {preview.words} جنيها مصري لا غير</b>
          </div>
          {/* The quarter itself: its three months, then the average over the months
              that exist. A missing month is named, never shown as a zero. */}
          <div style={{ marginTop: 14, borderRadius: 12, border: '1px solid var(--ink-wash-7)', overflow: 'hidden' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead>
                <tr style={{ background: 'var(--ink-wash-4)' }}>
                  <th style={qTh}>الشهر</th>
                  <th style={qTh}>الصافي</th>
                  <th style={qTh}>صافي التحويل</th>
                  <th style={qTh}>أيام الحضور</th>
                </tr>
              </thead>
              <tbody>
                {preview.months.map((m) => (
                  <tr key={m.month} style={{ borderTop: '1px solid var(--ink-wash-5)' }}>
                    <td style={{ ...qTd, fontWeight: 800 }}>{m.name}</td>
                    {m.present ? (
                      <>
                        <td style={qTd}>{m.salary ? m.salary.toLocaleString('en-US') : 'لا توجد قيمة مسجلة'}</td>
                        <td style={qTd}>{m.transferNet ? m.transferNet.toLocaleString('en-US') : 'لا توجد قيمة مسجلة'}</td>
                        <td style={qTd}>{m.days === null ? 'لا توجد قيمة مسجلة' : m.days}</td>
                      </>
                    ) : (
                      <td style={{ ...qTd, color: 'var(--warn)' }} colSpan={3}>
                        لا توجد بيانات لهذا الشهر في مفردات المرتب
                      </td>
                    )}
                  </tr>
                ))}
                <tr style={{ borderTop: '2px solid var(--ink-wash-9)', background: 'var(--ink-wash-3)' }}>
                  <td style={{ ...qTd, fontWeight: 900 }}>
                    متوسط الربع ({preview.quarterAverages.months === 3 ? '3 شهور' : preview.quarterAverages.months === 2 ? 'شهرين' : 'شهر واحد'})
                  </td>
                  <td style={{ ...qTd, fontWeight: 900 }}>{preview.quarterAverages.salary.toLocaleString('en-US')}</td>
                  <td style={{ ...qTd, fontWeight: 900 }}>{preview.quarterAverages.transferNet.toLocaleString('en-US')}</td>
                  <td style={qTd}>—</td>
                </tr>
              </tbody>
            </table>
            {preview.quarterAverages.months < 3 && (
              <div style={{ padding: '8px 12px', fontSize: 12, color: 'var(--warn)', background: 'var(--warn-a07)' }}>
                الربع ناقص: المتوسط محسوب على {preview.quarterAverages.months} شهر من 3.
              </div>
            )}
          </div>

          {preview.warning && (
            <div style={{ marginTop: 10, borderRadius: 12, border: '1px solid var(--danger-a28)', background: 'var(--danger-a07)', padding: '10px 14px', fontSize: 13, color: 'var(--danger)' }}>
              {preview.warning}
            </div>
          )}
          <div style={{ marginTop: 14 }}>
            <LetterPreview letter={preview.letter} assets={assets} />
          </div>
          <div style={{ marginTop: 14, display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <button onClick={printPdf} disabled={!effectiveEntity || pdfBusy} style={primaryBtn(!effectiveEntity || pdfBusy)}>
              <Download style={{ width: 14, height: 14 }} />
              {pdfBusy ? 'جاري تجهيز الملف…' : 'تحميل PDF (ورقتين)'}
            </button>
            <button onClick={printWord} disabled={!effectiveEntity} style={secondaryBtn(!effectiveEntity)}>
              <Printer style={{ width: 14, height: 14 }} />
              طباعة وورد
            </button>
            <button onClick={addToExcel} disabled={!effectiveEntity} style={secondaryBtn(!effectiveEntity)}>
              <Plus style={{ width: 14, height: 14 }} />
              إضافة لملف Excel
            </button>
            <button onClick={exportExcel} disabled={!printed.length} style={secondaryBtn(!printed.length)}>
              <FileSpreadsheet style={{ width: 14, height: 14 }} />
              تصدير Excel{printed.length ? ` (${printed.length})` : ''}
            </button>
          </div>
          <p style={{ fontSize: 12, color: 'var(--ink-4)', margin: '10px 0 0' }}>
            تعرض المعاينة الورقتين بالشكل النهائي. يُنزّل خيار «تحميل PDF» ملفًا جاهزًا من النظام دون عناصر الطباعة الخاصة بالمتصفح، مثل وقت الطباعة والروابط وأرقام الصفحات. ويُنزّل خيار «طباعة وورد» ملف Word يتضمن الخطاب في الوجه الأول، ووجهًا خلفيًا أبيض يحتوي على المحافظة والمنطقة والإدارة وتاريخ الطباعة والشركة. ويصدر ملف Excel بالأعمدة نفسها الموجودة في ورقة الطلبات.</p>
        </div>
      )}

      {/* Printed list */}
      {printed.length > 0 && (
        <div style={card}>
          <h2 style={h2style}><FileSpreadsheet style={{ width: 15, height: 15, color: 'var(--success)' }} /> قايمة المطبوع ({printed.length})</h2>
          <table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse', color: 'var(--ink-2)' }}>
            <thead>
              <tr style={{ color: 'var(--ink-4)', fontSize: 12 }}>
                <th style={{ textAlign: 'right', padding: '6px 4px', borderBottom: '1px solid var(--ink-wash-6)' }}>الاسم</th>
                <th style={{ textAlign: 'right', padding: '6px 4px', borderBottom: '1px solid var(--ink-wash-6)' }}>الجهة</th>
                <th style={{ textAlign: 'right', padding: '6px 4px', borderBottom: '1px solid var(--ink-wash-6)' }}>الربع</th>
                <th style={{ borderBottom: '1px solid var(--ink-wash-6)' }}></th>
              </tr>
            </thead>
            <tbody>
              {printed.map((r, i) => (
                <tr key={r.nid + r.entity}>
                  <td style={{ padding: '8px 4px', borderBottom: '1px solid var(--ink-wash-4)', color: 'var(--ink-0)' }}>{r.name}</td>
                  <td style={{ padding: '8px 4px', borderBottom: '1px solid var(--ink-wash-4)' }}>{r.entity}</td>
                  <td style={{ padding: '8px 4px', borderBottom: '1px solid var(--ink-wash-4)' }}>{r.quarter}</td>
                  <td style={{ padding: '8px 4px', borderBottom: '1px solid var(--ink-wash-4)' }}>
                    <button onClick={() => removeRow(i)}
                      style={{ background: 'none', border: 'none', color: 'var(--danger)', fontSize: 12, fontWeight: 700, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 4, fontFamily: 'inherit' }}>
                      <Trash2 style={{ width: 12, height: 12 }} />
                      حذف
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
