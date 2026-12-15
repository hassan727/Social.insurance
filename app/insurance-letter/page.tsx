import { supabaseService } from '@/lib/supabaseServer';
import { DRIVERS_SECTOR_5 } from '@/lib/driversSector5';
import { PrintButton } from './print-button';

/**
 * خطاب إغلاق قطاع تأميني — صفحة لكل موظف.
 * نفس شكل ورقة مفردات المرتب: نفس اللوجو ونفس فوتر الشركة (public/letters/*).
 * البيانات كلها من الماستر: الاسم، الرقم القومي، الوظيفة، تاريخ بداية التأمين (س١).
 * مفيش أي اختراع: اللي غير موجود في السجل الأساسي للموظف يفضل فاضي على الورقة.
 */

export const dynamic = 'force-dynamic';

const PAGE_W = 612;
const PAGE_H = 792;

const COMPANY_LINE = 'المؤسسة العربية للتوريدات والمقاولات العمومية';
const ESTABLISHMENT_NO = '2952197';
const SECTOR_NO = '5';

interface MasterRow {
  employee_code: string | null;
  employee_name: string | null;
  national_id: string | null;
  current_job_title: string | null;
  insurance_start_date: string | null;
  company_account: string | null;
}

function egDate(v: string | null | undefined): string {
  const m = String(v || '').trim().match(/(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return '';
  return `${m[3]}\u00A0/\u00A0${m[2]}\u00A0/\u00A0${m[1]}`;
}

function cairoToday(): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Cairo', day: '2-digit', month: '2-digit', year: 'numeric',
  }).formatToParts(new Date());
  const get = (t: string) => parts.find((p) => p.type === t)?.value || '';
  return `${get('day')}\u00A0/\u00A0${get('month')}\u00A0/\u00A0${get('year')}`;
}

export default async function InsuranceLetterPage({
  searchParams,
}: {
  searchParams: Promise<{ codes?: string }>;
}) {
  const sp = await searchParams;
  const wanted = (sp.codes || '').split(',').map((s) => s.trim()).filter(Boolean);
  const list = wanted.length
    ? DRIVERS_SECTOR_5.filter((d) => wanted.includes(d.code))
    : DRIVERS_SECTOR_5;

  const codes = list.map((d) => d.code);
  const { data } = await supabaseService
    .from('employees_master')
    .select('employee_code, employee_name, national_id, current_job_title, insurance_start_date, company_account')
    .in('employee_code', codes);

  const byCode = new Map<string, MasterRow>();
  for (const row of (data || []) as MasterRow[]) {
    const k = String(row.employee_code || '').trim();
    if (k && !byCode.has(k)) byCode.set(k, row);
  }

  const today = cairoToday();

  return (
    <div style={{ padding: 20, direction: 'rtl' }}>
      <style>{`
        @media print {
          html, body { background: var(--surface) !important; }
          body * { visibility: hidden !important; }
          #ins-letter-preview, #ins-letter-preview * { visibility: visible !important; }
          #ins-letter-preview, #ins-letter-preview * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
          #ins-letter-preview { position: absolute; left: 0; top: 0; width: ${PAGE_W}px; zoom: 1.3333; }
          #ins-letter-preview .ins-page { box-shadow: none !important; margin: 0 !important; page-break-after: always; break-after: page; }
          #ins-letter-preview .ins-page:last-of-type { page-break-after: auto; break-after: auto; }
          @page { size: letter; margin: 0; }
        }
      `}</style>

      <div style={{ maxWidth: 980, margin: '0 auto 14px', display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
        <h1 style={{ margin: 0, fontSize: '1.2rem' }}>خطاب إغلاق قطاع تأميني</h1>
        <span style={{ fontSize: 13, color: 'var(--ink-3)' }}>
          {list.length} موظف — قطاع {SECTOR_NO} — صفحة لكل موظف
        </span>
        <PrintButton />
      </div>

      <div id="ins-letter-preview">
        {list.map((d) => {
          const m = byCode.get(d.code);
          const name = (m?.employee_name || d.name || '').trim();
          const nid = String(m?.national_id || d.nid || '').trim();
          const job = (m?.current_job_title || '').trim();
          const s1 = egDate(m?.insurance_start_date);
          const page: React.CSSProperties = {
            position: 'relative', width: PAGE_W, height: PAGE_H, background: 'var(--white)', color: 'var(--black-tone-1)',
            boxShadow: '0 2px 12px var(--black-a5)', margin: '0 auto 16px', overflow: 'hidden', direction: 'rtl',
            fontFamily: 'Arial, sans-serif', boxSizing: 'border-box',
          };
          const line: React.CSSProperties = { fontSize: 14, fontWeight: 700, lineHeight: 1.95, margin: '0 0 6px' };
          return (
            <div className="ins-page" style={page} key={d.code}>
              <div style={{ position: 'absolute', inset: 24, border: '4px double var(--black-tone-1)', pointerEvents: 'none' }} />
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img alt="" src="/letters/logo.png" style={{ position: 'absolute', top: 45, right: 72, width: 207 }} />
              <div style={{ position: 'absolute', top: 130, right: 72, left: 40 }}>
                <p style={line}>مقدمة من / شركة {COMPANY_LINE}</p>
                <p style={line}>رقم منشأة&nbsp;{ESTABLISHMENT_NO}</p>
                <p style={line}>السادة / هيئة التأمينات الاجتماعية ،،، وبعد طيبة تحية</p>
                <p style={line}>
                  بأن السيد / {name || 'لا توجد قيمة مسجلة'} — حامل بطاقة رقم قومي {nid || 'لا توجد قيمة مسجلة'} — وظيفة {job || 'لا توجد قيمة مسجلة'} في {COMPANY_LINE}،
                  سيؤمن عليه لدى شركة المؤسسة العربية للتوريدات والمقاولات العمومية اعتبارًا من {s1 || '[بداية اشتراك س١]'} .
                </p>
                <p style={line}>
                  ونرجو من سيادتكم التكرم باتخاذ اللازم نحو إغلاق قطاع رقم ({SECTOR_NO}) الخاص بالموظف، حتى يتسنى لنا
                  استكمال إجراءات التأمين عليه لدى الشركة.
                </p>
                <p style={line}>
                  وتفيد الشركة بتحملها كافة الاشتراكات التأمينية الخاصة للموظف ابتداءً من {s1 || '[بداية اشتراك س١]'} .
                </p>
                <p style={{ ...line, textAlign: 'center' }}>وتفضلوا بقبول فائق الاحترام والتقدير ،،،</p>
                <p style={line}>تحريرا في :  {today}</p>
                <p style={line}>المدير المسؤول / ……………………  (توقيع)</p>
                <p style={{ fontSize: 10, color: 'var(--ink-4)', marginTop: 10 }}>
                  الرقم الوظيفي {d.code}{m ? '' : ' — غير موجود في السجل الأساسي للموظف'} · س١ {s1 ? 'من السجل الأساسي للموظف' : 'غير موجود في السجل الأساسي للموظف، تُرك فارغًا'}
                </p>
              </div>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img alt="" src="/letters/footer.png" style={{ position: 'absolute', bottom: 34, left: 46, width: 520 }} />
            </div>
          );
        })}
      </div>
    </div>
  );
}
