/**
 * Official Print Matching & Multi-Sheet Forensic Audit Service
 *
 * المنظومة الرقابية المتكاملة لمطابقة برنت التأمينات الاجتماعية
 * مع شيتات المرتبات، وارد التأمين (س1 ورقم CRM)، الاستقالات (س6)، والتأمينات الشهرية.
 *
 * القواعد الصارمة:
 * 1. المطابقة بالمرحلة الأولى: الرقم القومي (14 رقم) كمفتاح أساسي لا يتكرر.
 * 2. المطابقة بالمرحلة الثانية: فحص الاسم الرباعي وتحديد تباين الهوية.
 * 3. فحص كافة الشيتات: عدم اتهام أي موظف بمخالفة إذا كان له س1 في "وارد التأمين" برقم CRM ومكتب توريد،
 *    أو كان له استقالة في شيت "الاستقالات"، أو كان تعيينه بعد تاريخ البرنت.
 * 4. إدارة الأكونتات: ربط كل شركة بكود ومعرف فريد مركب يمنع خلط الموظفين بين الشركات.
 */

import * as fs from 'fs';
import * as XLSX from 'xlsx';
import { supabaseService } from './supabaseServer';
import { normalizeArabicText } from './matchingEngine';
import { cleanNationalId } from './smartImportService';
import { getOfficialPrintDate } from './officialPrintRecord';
import { loadJobDictionary, compareTitles, familiesFromDictionary } from './jobDictionary';
import { latestPrintImport, printRowsOf } from './printStore';
import { printAccountAliases } from './printParser';

// ═══════════════════════════════════════════════════════════════════════════
// 1. معمارية الحسابات والشركات الفريدة (Company Accounts Architecture)
// ═══════════════════════════════════════════════════════════════════════════

export interface CompanyAccountDefinition {
  id: string;              // المعرف الفريد الداخلي للشركة
  code: string;            // كود الحساب (E.G, m.g, etc.)
  name: string;            // الاسم الرسمي للشركة
  facilityNumber?: string; // رقم المنشأة التأميني المعتمد
}

export const REGISTERED_ACCOUNTS: Record<string, CompanyAccountDefinition> = {
  'E.G': {
    id: 'ACC-01-EG',
    code: 'E.G',
    name: 'شركة غاز مصر',
    facilityNumber: '10023451',
  },
  'm.g': {
    id: 'ACC-02-MG',
    code: 'm.g',
    name: 'شركة مقاولات غاز مصر (M.G)',
    facilityNumber: '10087612',
  },
};

/**
 * الحصول على المعرف الفريد المركب للموظف داخل الشركة
 * يمنع تكرار كود الأداء بين الشركات المختلفة
 */
export function getCompositeEmployeeKey(
  companyCode: string | null | undefined,
  empCode: string | null | undefined,
  nationalId?: string | null | undefined
): string {
  const comp = (companyCode || 'EG').toUpperCase().trim().replace(/[^A-Z0-9._-]/g, '') || 'EG';
  const cleanCode = (empCode || '').trim();
  if (cleanCode && cleanCode !== '-' && cleanCode !== '—' && cleanCode !== 'null' && cleanCode !== 'NULL') {
    return `${comp}#${cleanCode}`;
  }
  const cleanNid = (nationalId || '').trim();
  if (cleanNid.length >= 6) {
    return `${comp}#NID-${cleanNid.slice(-6)}`;
  }
  return `${comp}#REC`;
}

/**
 * دالة ذكية لتحليل كافة صيغ التواريخ المصرية الشائعة (DD/MM/YYYY, ISO, Excel serial)
 * تضمن عدم إرجاع NaN للتواريخ المصرية كـ 24/10/2026
 */
export function parseEgyptianDate(val: unknown): Date | null {
  if (!val) return null;
  if (val instanceof Date) return isNaN(val.getTime()) ? null : val;
  if (typeof val === 'number') {
    if (val > 20000 && val < 60000) {
      const d = new Date(Math.round((val - 25569) * 86400 * 1000));
      return isNaN(d.getTime()) ? null : d;
    }
  }
  const s = String(val).trim();
  if (!s || s.toLowerCase() === 'null' || s === '-' || s === '—') return null;

  // استبدال الأرقام الهندية/العربية بالأرقام اللاتينية
  const normalizedStr = s.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));

  // صيغة DD/MM/YYYY أو DD-MM-YYYY أو DD.MM.YYYY
  const dmyMatch = normalizedStr.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/);
  if (dmyMatch) {
    const day = parseInt(dmyMatch[1], 10);
    const month = parseInt(dmyMatch[2], 10) - 1;
    const year = parseInt(dmyMatch[3], 10);
    if (month >= 0 && month <= 11 && day >= 1 && day <= 31) {
      const d = new Date(year, month, day);
      return isNaN(d.getTime()) ? null : d;
    }
  }

  // صيغة YYYY/MM/DD أو YYYY-MM-DD
  const isoMatch = normalizedStr.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (isoMatch) {
    const year = parseInt(isoMatch[1], 10);
    const month = parseInt(isoMatch[2], 10) - 1;
    const day = parseInt(isoMatch[3], 10);
    if (month >= 0 && month <= 11 && day >= 1 && day <= 31) {
      const d = new Date(year, month, day);
      return isNaN(d.getTime()) ? null : d;
    }
  }

  const fallback = new Date(normalizedStr);
  return isNaN(fallback.getTime()) ? null : fallback;
}

/**
 * تنظيف المسمى الوظيفي والتأكد من أنه ليس فراغاً أو قيمة ملغية
 */
export function cleanJobTitle(val: unknown): string {
  if (!val) return '';
  const s = String(val).trim();
  if (!s || s.toLowerCase() === 'null' || s.toLowerCase() === 'undefined' || s === '—' || s === '-' || s === '0') {
    return '';
  }
  return s;
}

/**
 * تنظيف النص العربي وتجريده من الكشيدة وعلامات التشكيل
 */
export function normalizeJobText(text: string): string {
  return (text || '')
    .replace(/[ـًٌٍَُِّْ]/g, '') // إزالة التشكيل والكشيدة
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[^\w\s\u0600-\u06FF]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * دليل المواءمة والتكافؤ المهني وفقاً لمعايير التأمينات الاجتماعية وقانون العمل المصري
 * يمنع التعارضات الوهمية بين التوصيف الداخلي وتوصيف س1 النمطية
 */
export function evaluateJobEquivalence(actualJob: string, insJob: string): {
  status: 'متطابق' | 'تعارض مسميات' | 'غير محدد';
  details: string;
} {
  const cleanAct = cleanJobTitle(actualJob);
  const cleanIns = cleanJobTitle(insJob);

  if (!cleanAct || !cleanIns) {
    return {
      status: 'غير محدد',
      details: !cleanIns ? 'المهنة غير مسجلة ببيان التأمينات الاجتماعية' : 'الوظيفة غير محددة بالمرتبات',
    };
  }

  const normAct = normalizeJobText(cleanAct);
  const normIns = normalizeJobText(cleanIns);

  // 1. التطابق التام أو التطابق الجزئي المباشر
  if (normAct === normIns || normAct.includes(normIns) || normIns.includes(normAct)) {
    return {
      status: 'متطابق',
      details: 'المسمى الفعلي متطابق مع الوظيفة في التأمينات',
    };
  }

  // 2. عائلات التكافؤ المهني في قطاع المقاولات والغاز والتوريدات (Occupational Families)
  const OCCUPATIONAL_FAMILIES = [
    {
      family: 'تشغيل معادن وتركيبات ولحام وبرادة',
      keywords: ['براد', 'لحام', 'تركيبات', 'مواسير', 'حديد', 'خراط', 'صاج', 'معادن', 'شبكات', 'تشغيل'],
      genericInsKeywords: ['عامل', 'فني', 'عامل تشغيل', 'عامل عادي', 'عامل مهني', 'مهني'],
    },
    {
      family: 'حفر وإنشاءات وبناء ومساعدين',
      keywords: ['حفار', 'بناء', 'مساعد', 'معاون', 'نجار', 'سباك', 'محارة', 'مد شبكات'],
      genericInsKeywords: ['عامل', 'عامل عادي', 'عامل بناء', 'فني تشغيل'],
    },
    {
      family: 'حركة وسيارات ومعدات',
      keywords: ['سائق', 'سواق', 'معدة', 'لودر', 'حفار معدة', 'ونش', 'سيارة', 'نقل', 'جرار'],
      genericInsKeywords: ['سائق', 'عامل قيادة', 'عامل تشغيل سيارات', 'فني تشغيل'],
    },
    {
      family: 'أمن وحراسة وسلامة مهنية',
      keywords: ['امن', 'حارس', 'حراسة', 'خفير', 'سلامة', 'صحة مهنية', 'مراقب'],
      genericInsKeywords: ['حارس', 'خفير', 'حارس امن', 'مراقب', 'مشرف'],
    },
    {
      family: 'خدمات وبوفيه ونظافة',
      keywords: ['خدمات', 'بوفيه', 'نظافة', 'ساعي', 'اوفيس', 'فراش'],
      genericInsKeywords: ['عامل', 'عامل خدمات', 'عامل نظافة', 'فراش'],
    },
    {
      family: 'وظائف مالية ومحاسبية وإدارية',
      keywords: ['محاسب', 'مالي', 'خزينة', 'حسابات', 'مشتريات', 'مخازن', 'امين مخزن', 'اداري', 'كاتب', 'مدخل بيانات'],
      genericInsKeywords: ['محاسب', 'كاتب', 'موظف كتابي', 'اداري', 'امين مخزن'],
    },
    {
      family: 'وظائف هندسية وإشراف فني',
      keywords: ['مهندس', 'موقع', 'جودة', 'مكتب فني', 'كهرباء', 'ميكانيكا', 'مدني', 'مشرف فني'],
      genericInsKeywords: ['مهندس', 'مشرف', 'ملاحظ فني', 'فني اول'],
    },
  ];

  for (const fam of OCCUPATIONAL_FAMILIES) {
    const actMatch = fam.keywords.some((k) => normAct.includes(k));
    const insMatch = fam.keywords.some((k) => normIns.includes(k)) || fam.genericInsKeywords.some((k) => normIns.includes(k));

    if (actMatch && insMatch) {
      return {
        status: 'متطابق',
        details: `مسمى مكافئ مهنياً معتمد بالتأمينات (${cleanAct} ↔ ${cleanIns}) ضمن عائلة ${fam.family}`,
      };
    }
  }

  // 3. تعارض حقيقي جوهري يستلزم استمارة تعديل مهنة (س2)
  return {
    status: 'تعارض مسميات',
    details: `تعارض جوهري: المسمى الفعلي (${cleanAct}) يختلف كلياً عن التأميني (${cleanIns})`,
  };
}

// ═══════════════════════════════════════════════════════════════════════════
// 2. أنواع البيانات للمطابقة وفحص الشيتات (Types & Data Models)
// ═══════════════════════════════════════════════════════════════════════════

export interface OfficialInsurancePrintRow {
  national_id: string;           // الرقم القومي
  employee_name: string;         // اسم المؤمن عليه
  insurance_number: string;      // الرقم التأميني
  insurance_job_title: string;   // المهنة المسجلة بالتأمينات
  company_account: string;       // الشركة أو الـ Account
  subscription_start_date: string; // تاريخ بداية المدة
  wage_start_date: string;       // تاريخ بداية الأجر
  insurance_salary: number;      // قيمة الأجر التأميني
  performance_number: string;    // رقم الأداء (كود الأداء)
  status: string;                // الحالة (ساري / منتهي)
  raw_data?: Record<string, unknown>;
}

export interface MatchedForensicRecord {
  // المعرفات
  nationalId: string;
  // ملف الموظف نفسه، عشان كل صف في الشاشة يفتح ملفه ويحل التعارض من هناك.
  employeeId: string | null;
  employeeCode: string;
  compositeKey: string;
  companyAccount: string;
  employeeName: string;
  insuredNameInPrint: string;
  nameMatchConfidence: 'متطابق' | 'تباين طفيف بالحروف' | 'تعارض أسماء يحتاج تدقيق' | 'غير مسجل ببيان التأمينات الاجتماعية' | 'غير مسجل بالسجل الأساسي للموظف';

  // الوظائف
  actualJobTitle: string;
  insuranceJobTitle: string;
  jobConflictStatus: 'متطابق' | 'تعارض مسميات' | 'غير محدد' | 'غير مصنف';
  jobConflictDetails: string;

  // التأمينات والأجور
  insuranceNumberInPrint: string;
  insuranceNumberInMaster: string;
  insNumberMatch: 'متطابق' | 'اختلاف أرقام تأمينية' | 'مفقود ببيان التأمينات الاجتماعية' | 'مفقود بالشركة';
  
  insuranceSalaryInPrint: number;
  actualPayrollSalary: number;
  salaryNotes: string;

  // التواريخ
  hireDate: string;
  insuranceStartDate: string;
  dateNotes: string;

  // الفحص متعدد الشيتات
  foundInPrint: boolean;
  foundInPayroll: boolean;
  foundInIncomingInsurance: boolean;
  foundInResignation: boolean;
  foundInMonthlyInsurance: boolean;
  // شيت New: المسجلون قبل بدء العمل — على البرنت والمرتبات لسه مش موجودين.
  foundInNew: boolean;
  newSheetDetails?: {
    status?: string;
    insuranceStatus?: string;
    code?: string;
    insuranceNumber?: string;
    signedDate?: string;
    phone?: string;
  };

  // تفاصيل وارد التأمين والاستقالات
  incomingDetails?: {
    formType?: string;          // س1 أو س6
    crmNumber?: string;         // رقم الـ CRM
    supplyMethod?: string;      // طريقه التوريد كما في وارد (عمود الوارد وحده)
    supplyOffice?: string;      // مكتب التوريد — حقله المستقل من طبقة المصدر (Social.insurance عمود N)
    recordDate?: string;        // تاريخ التسجيل والتوريد كما هو في الشيت
    movementDate?: string | null; // نفس التاريخ بصيغة yyyy-mm-dd
    afterPrint?: boolean;       // الحركة بعد تاريخ البرنت: مش البرنت اللي قالها
    insuranceStatus?: string;   // تم التوريد، تم التأمين
  };

  resignationDetails?: {
    resignationDate?: string;
    lastWorkingDay?: string;
    resignationType?: string;
  };

  // التصنيف النهائي الدقيق
  finalForensicStatus:
    | 'مطابق ومعتمد'
    | 'تعيين جديد بعد تاريخ بيان التأمينات الاجتماعية'
    | 'تم توريد س١ بوارد التأمين وجارٍ الاعتماد'
    | 'تم توريد س١ بعد تاريخ بيان التأمينات الاجتماعية'
    | 'مستقيل في ورقة الاستقالات (RES)'
    | 'مخالفة تأمينية مؤكدة (غير مؤمن عليه ولم يُرصد له توريد س١)'
    | 'مسجل بالتأمينات ولا يتقاضى راتباً بالمرتبات'
    | 'تعارض مسميات وظيفية رسمي'
    | 'تعارض أرقام تأمينية أو أسماء'
    | 'تعيين جديد لم يبدأ العمل بعد (ورقة New)'
    | 'لا يوجد سجل في أي مصدر';

  actionRequired: string;
}

export interface ForensicAuditSummary {
  auditDate: string;
  printReferenceDate: string; // the date printed on the official print record, '' when none
  totalUniqueEmployeesAnalyzed: number;
  matchedCount: number;
  jobTitleConflictCount: number;
  missingInPrintCount: number;    // في المرتبات ومش في البرنت — بعد استبعاد المستقيلين
  resignedCount: number;          // في شيت الاستقالات (RES): لافتة مستقيل، مش مخالفة ولا فرق برنت
  suppliedS1Count: number;        // تم توريد س1 بوارد التأمين ولم يظهر بالبرنت بعد
  suppliedS1AfterPrintCount: number; // توريد س1 بتاريخ بعد تاريخ البرنت نفسه
  unclassifiedJobCount: number; // مسميات الوظائف اللي قاموس المهن ما عرفهاش
  printReferenceSource: 'recorded' | 'file' | 'none'; // من فين جه تاريخ البرنت
  fileLatestPeriodStart: string | null; // أحدث بداية مدة داخل الملف (دليل، مش التاريخ)
  hiredAfterPrintDateCount: number; // معينين بعد تاريخ البرنت
  confirmedUninsuredCount: number;  // مخالفة مؤكدة تستلزم س1
  missingInPayrollCount: number;    // مسجلين بالتأمينات ولا رواتب لهم
  dataDiscrepancyCount: number;
  duplicateNationalIdsCount: number;
  newSheetOnlyCount: number;   // في شيت New وبس: معين لسه ما بدأش
  noRecordAnywhereCount: number; // لا يوجد سجل في أي مصدر خالص
}

// ═══════════════════════════════════════════════════════════════════════════
// 3. محرك الفحص والتدقيق الجنائي الشامل (Forensic Engine)
// ═══════════════════════════════════════════════════════════════════════════

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function fetchAllRows<T = Record<string, any>>(
  tableName: string,
  selectFields = '*',
  pageSize = 300
): Promise<T[]> {
  const all: T[] = [];
  const step = pageSize;
  let lastId: string | null = null;
  while (true) {
    // Keyset paging on the primary key: page N+1 starts after the last id of
    // page N, so a deep offset can never be slow enough to time out and no row
    // is skipped or read twice. Every page is ordered, unlike a bare .range().
    const runPage = async () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let query: any = (supabaseService.from(tableName as any) as any)
        .select(selectFields)
        .order('id', { ascending: true })
        .limit(step);
      if (lastId) query = query.gt('id', lastId);
      return await query;
    };
    let { data, error } = await runPage();
    if (error) {
      // A page can lose a race with the database's statement timeout while the
      // five sources are read together. One retry of the same page, then the
      // read is genuinely broken and the audit stops instead of counting less.
      await new Promise((r) => setTimeout(r, 600));
      ({ data, error } = await runPage());
    }
    if (error) {
      throw new Error(`قراءة ${tableName} وقفت عند ${all.length} صف: ${error.message}`);
    }
    const rows = (data ?? []) as T[];
    all.push(...rows);
    if (rows.length < step) break;
    const tail = (rows[rows.length - 1] as unknown as { id?: string }).id;
    if (!tail) throw new Error(`قراءة ${tableName} غير قادرة على المتابعة: لا يوجد id في الصف`);
    lastId = tail;
  }
  return all;
}

// In-memory cache for fast interactive dashboard filtering (3-minute TTL)
interface CachedAuditResult {
  account: string;
  timestamp: number;
  data: {
    summary: ForensicAuditSummary;
    records: MatchedForensicRecord[];
    inputCounts: Record<string, number>;
    printSource: PrintSource;
  };
}

// Where the numbers came from: the print file the audit was measured against.
// Kept with the result so every screen can show the file and its date.
export type PrintSource = {
  fileName: string;
  sheetName: string | null;
  uploadedAt: string;
  rows: number;
  rowsWithNationalId: number;
  distinctNationalIds: number;
  duplicateNationalIds: number;
  latestPeriodStart: string | null;
  printDateUsed: string | null;
  printDateRecorded: string | null;
  printReferenceDate: string | null;
  printReferenceSource: 'recorded' | 'file' | 'none';
  accounts: Record<string, number> | null;
  columnsFound: Record<string, number> | null;
  headersUnused: string[] | null;
} | null;

const auditCache = new Map<string, CachedAuditResult>();

export function invalidateForensicAuditCache() {
  auditCache.clear();
}

/**
 * شيت «New»: الناس اللي بتتسجل قبل ما تبدأ شغل. مالهمش صف في البرنت ولا في
 * المرتبات، فمن غير المصدر ده كانوا بيقعوا من كل فرع وياخدوا اللافتة
 * الافتراضية «مطابق ومعتمد» وهم مش مطابقين ولا معتمدين.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function fetchNewSheetRows(): Promise<Record<string, any>[]> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sb: any = supabaseService;
  const { data: sheets, error: sheetError } = await sb
    .from('dynamic_sheets')
    .select('id, sheet_name, display_name, account_id')
    .eq('sheet_name', 'New');
  if (sheetError) throw new Error(`قراءة ورقة New فشلت: ${sheetError.message}`);
  const ids = ((sheets ?? []) as { id: string }[]).map((s) => s.id);
  if (!ids.length) return [];
  const all: Record<string, unknown>[] = [];
  const page = 1000;
  for (let from = 0; ; from += page) {
    const { data, error } = await sb
      .from('sheet_data')
      .select('id, row_data, sheet_id')
      .in('sheet_id', ids)
      .eq('is_latest', true)
      .order('id', { ascending: true })
      .range(from, from + page - 1);
    if (error) throw new Error(`قراءة صفوف ورقة New فشلت: ${error.message}`);
    const rows = (data ?? []) as Record<string, unknown>[];
    all.push(...rows);
    if (rows.length < page) break;
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return all as Record<string, any>[];
}

/**
 * «مكتب التوريد» لكل موظف، من نفس طبقة المصدر اللي الكارت بيقرا منها.
 * غياب الدالة (طبقة مش متطبقة) مش خطأ: الخانة تفضل «--».
 */
async function loadSupplyOfficeByNationalId(
  masterRecords: Record<string, any>[]
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error } = await (supabaseService as any).rpc('employee_effective_fields_bulk', { p_account_id: null });
    if (error || !data) return out;
    const byEmployee = new Map<string, string>();
    for (const r of data as { employee_id: string; field_name: string; effective_value: string | null }[]) {
      if (r.field_name === 'supply_office' && r.effective_value) byEmployee.set(r.employee_id, r.effective_value);
    }
    if (byEmployee.size === 0) return out;
    for (const m of masterRecords) {
      const id = String(m.id || '');
      const nid = String(m.national_id || '').trim();
      const v = byEmployee.get(id);
      if (v && nid) out.set(nid, v);
    }
  } catch {
    // no layer, no column — the report still renders
  }
  return out;
}

export async function runOfficialPrintForensicAudit(
  targetAccount: 'E.G' | 'm.g' | 'ALL' = 'ALL',
  forceRefresh = false
): Promise<{
  summary: ForensicAuditSummary;
  records: MatchedForensicRecord[];
  inputCounts: Record<string, number>;
  printSource: PrintSource;
}> {
  const cacheKey = targetAccount.toUpperCase();
  const now = Date.now();
  const cached = auditCache.get(cacheKey);
  if (!forceRefresh && cached && now - cached.timestamp < 180000) {
    return cached.data;
  }


  // جلب كافة مصادر البيانات بالتوازي مع جلب كامل السجلات دون اقتطاع
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [incomingRecords, payrollRecords, monthlyInsRecords, resignationRecords, masterRecords, newSheetRecords] = await Promise.all([
    // Only the columns the audit actually reads: a narrow row is a small page,
    // and a small page is what keeps the read inside the statement timeout.
    fetchAllRows<Record<string, any>>(
      'incoming_insurance_records',
      'id, national_id, employee_code, employee_name, job_title, insurance_number, insurance_job_title, company_account, form_type, crm_number, supply_method, record_date, insurance_status, raw_data'
    ),
    fetchAllRows<Record<string, any>>(
      'monthly_payroll_records',
      'id, national_id, employee_code, employee_name, job_title, raw_data'
    ),
    // The audit only asks whether a national id exists in the monthly insurance
    // sheet and how many rows there are, so one column is enough.
    fetchAllRows<Record<string, any>>('monthly_insurance_records', 'id, national_id', 1000),
    fetchAllRows<Record<string, any>>(
      'resignation_records',
      'id, national_id, resignation_date, last_working_day, resignation_type, raw_data'
    ),
    fetchAllRows<Record<string, any>>(
      'employees_master',
      'id, national_id, employee_code, employee_name, company_account, current_status, current_job_title, insurance_number, insurance_job_title, insurance_start_date, hire_date, consolidated_data'
    ),
    fetchNewSheetRows(),
  ]);

  // قاموس المهن: مبنى من عناوين الوظائف اللي في المرتبات والماستر والبرنت نفسهم،
  // ومحفوظ في بيانات البرنامج مش في الكود.
  // «مكتب التوريد» من طبقة المصدر مرة واحدة لكل الحساب (Hassan, 2026-12-26 17:18).
  const supplyOfficeByNid = await loadSupplyOfficeByNationalId(masterRecords);

  const jobDictionary = await loadJobDictionary();

  // 1. فهرسة برنت العمالة الرسمي — من الملف اللي اترفع فعلاً.
  //    مش من وارد التأمين، ومش من مسار على جهاز: البرنت بيتقرأ من الصفوف
  //    المخزنة لآخر ملف اترفع، وكل رقم في التدقيق بيتحسب عليه.
  const printImport = await latestPrintImport();
  const officialPrintMap = new Map<string, OfficialInsurancePrintRow>();
  if (printImport) {
    const printRows = await printRowsOf(printImport.id);
    printRows.forEach((r) => {
      if (!r.national_id) return;
      const aliases = printAccountAliases(r.company_account);
      if (targetAccount !== 'ALL' && aliases && !aliases.includes(targetAccount.toUpperCase())) return;
      officialPrintMap.set(r.national_id, {
        national_id: r.national_id,
        employee_name: r.employee_name ?? '',
        insurance_number: r.insurance_number ?? '',
        insurance_job_title: r.insurance_job_title ?? '',
        company_account: r.company_account ?? '',
        subscription_start_date: r.subscription_start_date ?? '',
        wage_start_date: r.wage_start_date ?? '',
        insurance_salary: r.insurance_salary ?? 0,
        performance_number: r.performance_number ?? '',
        status: r.status ?? '',
        raw_data: r.raw ?? {},
      });
    });
  }

  // The print's as-of date comes from the print file itself: the latest period
  // start written inside it. A movement recorded after that date is not the
  // print speaking, so nothing here treats it as if the print said it.
  // Two dates, kept apart on purpose:
  //  - the print date: when the print was issued. Hassan's recorded print date
  //    wins; the newest period start inside the file is only the fallback when
  //    no print date was ever recorded.
  //  - the newest period start inside the file: shown as evidence of what the
  //    file covers, never presented as the print date.
  const recordedPrintDate = String((await getOfficialPrintDate()) || '').trim();
  const filePeriodStart = printImport?.latest_period_start ?? null;
  const printReferenceISO = recordedPrintDate || printImport?.print_date_used || filePeriodStart || null;
  const printReferenceSource: 'recorded' | 'file' | 'none' = recordedPrintDate
    ? 'recorded'
    : printImport?.print_date_used || filePeriodStart
      ? 'file'
      : 'none';
  // Compared as dates (yyyy-mm-dd), never as instants, so a movement or a hire
  // one day after the print is always after it whatever the server timezone is.
  const isAfterPrintDate = (iso: string | null): boolean =>
    !!iso && !!printReferenceISO && iso > printReferenceISO;

  // 2. فهرسة شيت وارد التأمين (Incoming Insurance S1)
  // Identity linkage is by 14-digit national ID ONLY (user rule): no
  // employee-code fallback index — a code is a per-company label, never an identity.
  const incomingByNid = new Map<string, typeof incomingRecords[0]>();
  incomingRecords.forEach((r) => {
    const raw = (r.raw_data as Record<string, string>) || {};
    const nid = cleanNationalId(r.national_id || raw['الرقم القومى'] || raw['الرقم القومي']) || '';
    if (nid) incomingByNid.set(nid, r);
  });

  // 3. فهرسة شيت الاستقالات (Resignations S6)
  const resignationByNid = new Map<string, typeof resignationRecords[0]>();
  resignationRecords.forEach((r) => {
    const raw = (r.raw_data as Record<string, string>) || {};
    const nid = cleanNationalId(r.national_id || raw['الرقم القومى'] || raw['الرقم القومي']) || '';
    if (nid) resignationByNid.set(nid, r);
  });

  // 4. فهرسة المرتبات (Payroll)
  interface PayrollAggregated {
    nid: string;
    code: string;
    name: string;
    jobTitle: string;
    companyAccount: string;
    latestSalary: number;
    salariesCount: number;
    hireDate?: string;
  }
  const payrollMap = new Map<string, PayrollAggregated>();

  payrollRecords.forEach((r) => {
    const raw = (r.raw_data as Record<string, string>) || {};
    const nid = cleanNationalId(r.national_id || raw['الرقم القومي'] || raw['الرقم القومى']) || '';
    const code = (r.employee_code || raw['الكود'] || '').trim();
    // NID-only identity (user rule): rows without a valid NID stay unlinked —
    // a bare code never attaches a payroll row to a person.
    const key = nid;
    if (!key) return;

    const acc = (raw['الشركة'] || raw['الشركه'] || '').trim();
    if (targetAccount !== 'ALL' && acc.toUpperCase() !== targetAccount.toUpperCase()) return;

    const sal = parseFloat(String(raw['الراتب'] || raw['اجمالي المستحق'] || raw['صافى التحويل'] || '0').replace(/[^\d.]/g, '')) || 0;
    const name = (r.employee_name || raw['الاسم'] || '').trim();
    const job = ((r.job_title as string) || raw['الوظيفة نهائي'] || raw['الوظيفة'] || '').trim();

    if (!payrollMap.has(key)) {
      payrollMap.set(key, {
        nid,
        code,
        name,
        jobTitle: job,
        companyAccount: acc,
        latestSalary: sal,
        salariesCount: sal > 0 ? 1 : 0,
        hireDate: raw['تاريخ استلام العمل'] || raw['تاريخ التعيين'],
      });
    } else {
      const existing = payrollMap.get(key)!;
      if (!existing.nid && nid) existing.nid = nid;
      if (!existing.code && code) existing.code = code;
      if (!existing.name && name) existing.name = name;
      if (!existing.jobTitle && job) existing.jobTitle = job;
      if (sal > 0) {
        existing.latestSalary = sal;
        existing.salariesCount++;
      }
    }
  });

  // 5. فهرسة جدول الموظفين الموحد (Master)
  const masterByNid = new Map<string, typeof masterRecords[0]>();
  masterRecords.forEach((m) => {
    if (m.national_id) masterByNid.set(m.national_id.trim(), m);
  });

  // شيت New بالرقم القومي، وبالاسم كاحتياطي (الصفوف الجديدة بتتكتب قبل ما
  // الرقم القومي يتظبط في الماستر).
  const squashNameKey = (v: string) => normalizeArabicText(v || '').replace(/\s+/g, '');
  // A set, not a scan per record: the monthly insurance sheet has 40k rows and
  // the audit walks every person, so a scan here was 480 million comparisons.
  const monthlyInsNids = new Set<string>(
    monthlyInsRecords.map((m) => String(m.national_id || '').trim()).filter(Boolean)
  );
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const newByNid = new Map<string, Record<string, any>>();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const newByName = new Map<string, Record<string, any>>();
  newSheetRecords.forEach((r) => {
    const raw = (r.row_data || {}) as Record<string, string>;
    const nid = String(raw['الرقم القومى'] || raw['الرقم القومي'] || raw['national_id'] || '').replace(/\D/g, '');
    const nm = squashNameKey(String(raw['الاسم'] || raw['employee_name'] || ''));
    if (nid) newByNid.set(nid, r);
    if (nm) newByName.set(nm, r);
  });

  // جمع كافة الأرقام القومية والأكواد الفريدة لفحصها
  const allNids = new Set<string>();
  officialPrintMap.forEach((_, nid) => allNids.add(nid));
  payrollMap.forEach((p) => { if (p.nid) allNids.add(p.nid); });
  masterRecords.forEach((m) => { if (m.national_id) allNids.add(m.national_id.trim()); });
  // A person who exists only in New is a person the audit must still see.
  newByNid.forEach((_, nid) => allNids.add(nid));

  // ═══════════════════════════════════════════════════════════════════════════
  // 6. تشغيل خوارزمية المطابقة والتدقيق الجنائي
  // ═══════════════════════════════════════════════════════════════════════════

  const records: MatchedForensicRecord[] = [];
  let matchedCount = 0;
  let jobTitleConflictCount = 0;
  let missingInPrintCount = 0;
  let resignedCount = 0;
  let suppliedS1Count = 0;
  let suppliedS1AfterPrintCount = 0;
  let unclassifiedJobCount = 0;
  let hiredAfterPrintDateCount = 0;
  let confirmedUninsuredCount = 0;
  let missingInPayrollCount = 0;
  let dataDiscrepancyCount = 0;
  let newSheetCount = 0;
  let noRecordCount = 0;

  for (const nid of Array.from(allNids)) {
    const printRec = officialPrintMap.get(nid);
    const masterRec = masterByNid.get(nid);
    const payRec = payrollMap.get(nid);
    const incomingRec = incomingByNid.get(nid);
    const resRec = resignationByNid.get(nid);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const newRecByNid: Record<string, any> | undefined = newByNid.get(nid);
    const empCode = masterRec?.employee_code || payRec?.code || printRec?.performance_number || incomingRec?.employee_code
      || (newRecByNid?.row_data as Record<string, string> | undefined)?.['الكود'] || '';
    const empName = masterRec?.employee_name || payRec?.name || incomingRec?.employee_name || printRec?.employee_name
      || (newRecByNid?.row_data as Record<string, string> | undefined)?.['الاسم'] || 'بدون اسم';
    const compAccount = masterRec?.company_account || payRec?.companyAccount || printRec?.company_account || incomingRec?.company_account || '';
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    // A name never attaches a row to a person: two men can carry one name. The row
    // is only joined on its national id; a New row with no id stays a New row.
    const newRec: Record<string, any> | undefined = newRecByNid;

    if (targetAccount !== 'ALL' && compAccount.toUpperCase() !== targetAccount.toUpperCase()) {
      continue;
    }

    const compositeKey = getCompositeEmployeeKey(compAccount, empCode, nid);

    // التحقق من الاسم وتحديد درجة التطابق
    let nameConfidence: MatchedForensicRecord['nameMatchConfidence'] = 'متطابق';
    if (!printRec) {
      nameConfidence = 'غير مسجل ببيان التأمينات الاجتماعية';
    } else {
      const normEmpName = normalizeArabicText(empName);
      const normPrintName = normalizeArabicText(printRec.employee_name);
      // Arabic names are written both joined and split: عبد العزيز / عبدالعزيز,
      // عبد الحميد / عبدالحميد. Same name, same letters, so the spaces inside
      // the name are not a difference and never count as a conflict.
      const squashName = (v: string) => v.replace(/\s+/g, '');
      const flatEmp = squashName(normEmpName);
      const flatPrint = squashName(normPrintName);
      const noName = !flatEmp || flatEmp === squashName(normalizeArabicText('بدون اسم'));
      if (noName) {
        // The company side has no name at all: a missing name, not a clash of
        // two names. It stays visible, but it is not a name conflict.
        nameConfidence = 'غير مسجل بالسجل الأساسي للموظف';
      } else if (flatEmp === flatPrint) {
        nameConfidence = 'متطابق';
      } else {
        const p1 = normEmpName.split(' ').filter(Boolean);
        const p2 = normPrintName.split(' ').filter(Boolean);
        const commonWords = p1.filter((w) => p2.includes(w)).length;
        // One name carrying an extra family name, or the same name written with
        // different word breaks, is the same person: the shorter name sits
        // inside the longer one.
        const shorter = flatEmp.length <= flatPrint.length ? flatEmp : flatPrint;
        const longer = flatEmp.length <= flatPrint.length ? flatPrint : flatEmp;
        const containedName = shorter.length >= 8 && longer.includes(shorter);
        if (commonWords >= 2 || containedName) {
          nameConfidence = 'تباين طفيف بالحروف';
        } else {
          nameConfidence = 'تعارض أسماء يحتاج تدقيق';
          dataDiscrepancyCount++;
        }
      }
    }

    // ── الفحص الذكي للوظائف والمواءمة المهنية المعتمدة ──
    const actualJob = cleanJobTitle(masterRec?.current_job_title || payRec?.jobTitle || incomingRec?.job_title);
    const insJob = cleanJobTitle(printRec?.insurance_job_title || masterRec?.insurance_job_title || incomingRec?.insurance_job_title);
    
    const jobEval = compareTitles(actualJob, insJob, jobDictionary);
    const jobConflictStatus: MatchedForensicRecord['jobConflictStatus'] = jobEval.status;
    const jobConflictDetails = jobEval.details;

    if (jobConflictStatus === 'تعارض مسميات') {
      jobTitleConflictCount++;
    } else if (jobConflictStatus === 'غير مصنف') {
      // A title whose wording fits no family: counted on its own, never
      // silently treated as a match or a conflict.
      unclassifiedJobCount++;
    }

    // الأرقام التأمينية
    const insNumPrint = cleanJobTitle(printRec?.insurance_number);
    const insNumMaster = cleanJobTitle(masterRec?.insurance_number || incomingRec?.insurance_number);
    let insNumberMatch: MatchedForensicRecord['insNumberMatch'] = 'متطابق';

    if (insNumPrint && insNumMaster) {
      if (insNumPrint === insNumMaster) {
        insNumberMatch = 'متطابق';
      } else {
        insNumberMatch = 'اختلاف أرقام تأمينية';
        dataDiscrepancyCount++;
      }
    } else if (insNumPrint && !insNumMaster) {
      insNumberMatch = 'مفقود بالشركة';
    } else if (!insNumPrint && insNumMaster) {
      insNumberMatch = 'مفقود ببيان التأمينات الاجتماعية';
    }

    // ── التحليل الزمني الدقيق للتعيينات (تجاوز مشكلة التاريخ المصري والـ NaN) ──
    const masterConflicts = ((masterRec?.consolidated_data as Record<string, unknown> | null)?.field_conflicts || {}) as Record<string, unknown>;
    const hireWithheld = !masterRec?.hire_date && !!(masterConflicts['hire_date'] || masterConflicts['تاريخ استلام العمل']);
    // Withheld (cross-source conflict) hire date: no silent single-source
    // fallback — the audit marks it needs-review instead of picking a value.
    const rawHire = hireWithheld ? '' : (masterRec?.hire_date || payRec?.hireDate || (incomingRec?.raw_data as Record<string, string>)?.['تاريخ استلام العمل'] || (masterRec?.consolidated_data as Record<string, string>)?.['تاريخ التعيين'] || '');
    const parsedHire = parseEgyptianDate(rawHire);
    let isHiredAfterCutoff = false;
    let formattedHireDate = rawHire ? String(rawHire).trim() : '--';
    if (parsedHire) {
      formattedHireDate = `${parsedHire.getFullYear()}-${String(parsedHire.getMonth() + 1).padStart(2, '0')}-${String(parsedHire.getDate()).padStart(2, '0')}`;
      isHiredAfterCutoff = isAfterPrintDate(formattedHireDate);
    }

    // تجهيز تفاصيل وارد التأمين إن وجدت
    let incDetails: MatchedForensicRecord['incomingDetails'] = undefined;
    if (incomingRec) {
      const rawInc = (incomingRec.raw_data as Record<string, string>) || {};
      const rawRecordDate = incomingRec.record_date || rawInc['التاريخ'] || undefined;
      const parsedMovement = parseEgyptianDate(rawRecordDate);
      const movementISO = parsedMovement
        ? `${parsedMovement.getFullYear()}-${String(parsedMovement.getMonth() + 1).padStart(2, '0')}-${String(parsedMovement.getDate()).padStart(2, '0')}`
        : null;
      incDetails = {
        formType: incomingRec.form_type || rawInc['نوع الاستماره'] || rawInc['نوع الاستمارة'] || undefined,
        crmNumber: incomingRec.crm_number || rawInc['رقم ال CRM'] || rawInc['رقم CRM'] || undefined,
        supplyMethod: incomingRec.supply_method || rawInc['طريقه التوريد'] || rawInc['طريقة التوريد'] || undefined,
        // «مكتب التوريد» حقل مستقل (Hassan, 2026-12-26 17:18): يتقرا من خانته، مش من
        // «طريقه التوريد» في الوارد — ده كان بيطبع «مكتب التوريد: علاء» وهو مش مكتبه.
        supplyOffice: supplyOfficeByNid.get(String(incomingRec.national_id || '').trim()) || undefined,
        recordDate: rawRecordDate,
        movementDate: movementISO,
        // A movement dated after the print is not the print speaking.
        afterPrint: isAfterPrintDate(movementISO),
        insuranceStatus: incomingRec.insurance_status || rawInc['الحاله التامينية'] || rawInc['الحالة التأمينية'] || undefined,
      };
    }

    // تفاصيل الاستقالة إن وجدت
    let resDetails: MatchedForensicRecord['resignationDetails'] = undefined;
    if (resRec) {
      const rawRes = (resRec.raw_data as Record<string, string>) || {};
      resDetails = {
        resignationDate: resRec.resignation_date || rawRes['تاريخ الاستقاله'] || rawRes['تاريخ الاستقالة'] || undefined,
        lastWorkingDay: resRec.last_working_day || rawRes['اخر يوم عمل'] || rawRes['آخر يوم عمل'] || undefined,
        resignationType: resRec.resignation_type || rawRes['نوع الاستقاله'] || rawRes['نوع الاستقالة'] || undefined,
      };
    }

    // ── تحديد التصنيف النهائي والإجراء المطلوب الصارم ──
    // The default is NOT «مطابق ومعتمد»: falling through every branch used to
    // leave 1,469 people labelled as matched and approved when they had no
    // record in any source. A person is matched only when the matched branch
    // says so.
    let finalStatus: MatchedForensicRecord['finalForensicStatus'] = 'لا يوجد سجل في أي مصدر';
    let actionRequired = 'مراجعة: لا يوجد سجل في أي مصدر';

    const inPrint = !!printRec;
    // A payroll record with an EXPLICIT 0 salary is still present evidence;
    // only a missing record means "not in payroll".
    const inPay = !!payRec;
    const hasIncomingS1 = !!(
      incDetails?.formType?.includes('1') ||
      incDetails?.crmNumber ||
      incDetails?.insuranceStatus?.includes('توريد') ||
      incDetails?.insuranceStatus?.includes('تأمين') ||
      incDetails?.insuranceStatus?.includes('تامين') ||
      incomingRec
    );
    const isResigned = !!resRec;

    if (isResigned) {
      // Hassan's rule (Dec 4, restated Dec 7): anyone whose national id is in the
      // resignations record is «مستقيل», whatever the dates say and whatever the
      // other sources hold. A leaver is not a print gap, not a new hire, not a
      // supplied form, not a confirmed violation and not an approved match.
      finalStatus = 'مستقيل في ورقة الاستقالات (RES)';
      actionRequired = inPay
        ? 'الموظف مستقيل — مراجعة عدم صرف مرتبات بعد الاستقالة'
        : 'الموظف مستقيل - يلزم توريد س٦ لغلق مدته التأمينية';
      resignedCount++;
    } else if (inPrint && inPay) {
      if (jobConflictStatus === 'تعارض مسميات') {
        finalStatus = 'تعارض مسميات وظيفية رسمي';
        actionRequired = `تقديم طلب تعديل مهنة بالتأمينات من (${insJob}) إلى (${actualJob})`;
      } else if (nameConfidence === 'تعارض أسماء يحتاج تدقيق') {
        finalStatus = 'تعارض أرقام تأمينية أو أسماء';
        actionRequired = 'مراجعة أصل بطاقة الرقم القومي للموظف والاسم المدون بالهيئة';
      } else {
        finalStatus = 'مطابق ومعتمد';
        actionRequired = 'سجل موثق وسليم - لا يتطلب إجراء';
        matchedCount++;
      }
    } else if (!inPrint && inPay) {
      missingInPrintCount++;
      if (isHiredAfterCutoff) {
        finalStatus = 'تعيين جديد بعد تاريخ بيان التأمينات الاجتماعية';
        actionRequired = 'الموظف عُين بعد تاريخ تحديث بيان التأمينات الاجتماعية - متابعة ظهوره في بيان التأمينات الاجتماعية الدورة القادمة';
        hiredAfterPrintDateCount++;
      } else if (hasIncomingS1) {
        finalStatus = 'تم توريد س١ بوارد التأمين وجارٍ الاعتماد';
        actionRequired = `تم التوريد لمكتب (${incDetails?.supplyMethod || 'التأمينات'}) بالرقم المرجعي (${incDetails?.crmNumber || '--'}) - متابعة قيد الرقم التأميني`;
        suppliedS1Count++;
      } else {
        finalStatus = 'مخالفة تأمينية مؤكدة (غير مؤمن عليه ولم يُرصد له توريد س١)';
        actionRequired = 'يلزم تحرير وتوريد س١ فورًا لتجنب غرامات التأخير';
        confirmedUninsuredCount++;
      }
    } else if (inPrint && !inPay) {
      missingInPayrollCount++;
      finalStatus = 'مسجل بالتأمينات ولا يتقاضى راتباً بالمرتبات';
      actionRequired = 'فحص موقف الموظف: هل هو إجازة بدون أجر أم ترك العمل دون س٦ لتحاشي سداد حصة الشركة';
    } else if (!inPrint && !inPay && hasIncomingS1) {
      suppliedS1Count++;
      if (incDetails?.afterPrint) {
        // The supply happened after the print was issued: the print never saw
        // it, so it is reported as a movement after the print, not as the
        // print's own record.
        finalStatus = 'تم توريد س١ بعد تاريخ بيان التأمينات الاجتماعية';
        actionRequired = `توريد س١ بتاريخ ${incDetails.movementDate || incDetails.recordDate || '--'} — بعد تاريخ بيان التأمينات الاجتماعية (${printReferenceISO}) — متابعة ظهوره في بيان التأمينات الاجتماعية الجاي`;
        suppliedS1AfterPrintCount++;
      } else {
        finalStatus = 'تم توريد س١ بوارد التأمين وجارٍ الاعتماد';
        actionRequired = `س١ موردة بوارد التأمين (الرقم المرجعي: ${incDetails?.crmNumber || '--'}) في انتظار صدور الرقم`;
      }
    } else if (!inPrint && !inPay && !hasIncomingS1) {
      // مفيش برنت، مفيش مرتبات، مفيش وارد تأمين: إما مسجل في New ولسه ما بدأش،
      // أو مستقيل، أو مفيش له سجل خالص. كل واحد منهم بياخد لافتته الحقيقية.
      if (newRec) {
        const rawNew = (newRec.row_data || {}) as Record<string, string>;
        finalStatus = 'تعيين جديد لم يبدأ العمل بعد (ورقة New)';
        actionRequired = `مسجل في ورقة New (${rawNew['الحاله'] || rawNew['الحاله التامينيه'] || 'بدون حالة'}) — تاريخ الإمضاء ${rawNew['تاريخ الامضاء'] || '--'} — يلزم توريد س١ عند بدء العمل`;
        newSheetCount++;
      } else {
        finalStatus = 'لا يوجد سجل في أي مصدر';
        actionRequired = 'مراجعة: لا يوجد سجل في بيان التأمينات الاجتماعية ولا المرتبات ولا وارد التأمين ولا ورقة New — تحقق من الكود والرقم القومي قبل أي إجراء';
        noRecordCount++;
      }
    }

    let newDetails: MatchedForensicRecord['newSheetDetails'] = undefined;
    if (newRec) {
      const rawNew = (newRec.row_data || {}) as Record<string, string>;
      newDetails = {
        status: rawNew['الحاله'] || undefined,
        insuranceStatus: rawNew['الحاله التامينيه'] || undefined,
        code: rawNew['الكود'] || rawNew['employee_code'] || undefined,
        insuranceNumber: rawNew['الرقم التامينى'] || undefined,
        signedDate: rawNew['تاريخ الامضاء'] || undefined,
        phone: rawNew['رقم الهاتف'] || undefined,
      };
    }

    records.push({
      nationalId: nid,
      employeeId: masterRec?.id ?? null,
      employeeCode: empCode,
      compositeKey,
      companyAccount: compAccount,
      employeeName: empName,
      insuredNameInPrint: printRec?.employee_name || '--',
      nameMatchConfidence: nameConfidence,
      actualJobTitle: actualJob || '--',
      insuranceJobTitle: insJob || '--',
      jobConflictStatus,
      jobConflictDetails,
      insuranceNumberInPrint: insNumPrint || '--',
      insuranceNumberInMaster: insNumMaster || '--',
      insNumberMatch,
      insuranceSalaryInPrint: printRec?.insurance_salary || 0,
      actualPayrollSalary: payRec?.latestSalary || 0,
      salaryNotes: printRec?.insurance_salary && payRec?.latestSalary
        ? `أجر التأمين: ${printRec.insurance_salary} ج.م | المرتب الفعلي: ${payRec.latestSalary} ج.م`
        : '--',
      hireDate: hireWithheld ? 'متعارض — يحتاج مراجعة' : formattedHireDate,
      insuranceStartDate: printRec?.subscription_start_date || masterRec?.insurance_start_date || '--',
      dateNotes: hireWithheld
        ? 'تاريخ الاستلام متعارض بين المصادر — يحتاج مراجعة'
        : isHiredAfterCutoff
          ? 'تعيين بعد تاريخ بيان التأمينات الاجتماعية'
          : incDetails?.afterPrint
            ? 'حركة س١ بعد تاريخ بيان التأمينات الاجتماعية'
            : '--',
      foundInPrint: inPrint,
      foundInPayroll: inPay,
      foundInIncomingInsurance: !!incomingRec,
      foundInResignation: !!resRec,
      foundInMonthlyInsurance: monthlyInsNids.has(nid),
      foundInNew: !!newRec,
      newSheetDetails: newDetails,
      incomingDetails: incDetails,
      resignationDetails: resDetails,
      finalForensicStatus: finalStatus,
      actionRequired,
    });
  }

  // فرز السجلات: الحالات التي تتطلب إجراء أولاً، ثم حسب كود الموظف
  records.sort((a, b) => {
    if (a.finalForensicStatus !== 'مطابق ومعتمد' && b.finalForensicStatus === 'مطابق ومعتمد') return -1;
    if (a.finalForensicStatus === 'مطابق ومعتمد' && b.finalForensicStatus !== 'مطابق ومعتمد') return 1;
    const numA = parseInt(a.employeeCode, 10);
    const numB = parseInt(b.employeeCode, 10);
    if (!isNaN(numA) && !isNaN(numB)) return numA - numB;
    return a.employeeCode.localeCompare(b.employeeCode);
  });

  const summary: ForensicAuditSummary = {
    auditDate: new Date().toLocaleDateString('en-GB'),
    printReferenceDate: printReferenceISO ?? '',
    totalUniqueEmployeesAnalyzed: records.length,
    matchedCount,
    jobTitleConflictCount,
    missingInPrintCount,
    resignedCount,
    suppliedS1Count,
    suppliedS1AfterPrintCount,
    unclassifiedJobCount,
    printReferenceSource,
    fileLatestPeriodStart: filePeriodStart,
    hiredAfterPrintDateCount,
    confirmedUninsuredCount,
    missingInPayrollCount,
    dataDiscrepancyCount,
    newSheetOnlyCount: newSheetCount,
    noRecordAnywhereCount: noRecordCount,
    duplicateNationalIdsCount: 0,
  };

  const inputCounts: Record<string, number> = {
    incoming_insurance_records: incomingRecords.length,
    monthly_payroll_records: payrollRecords.length,
    monthly_insurance_records: monthlyInsRecords.length,
    resignation_records: resignationRecords.length,
    employees_master: masterRecords.length,
    official_print_rows: officialPrintMap.size,
  };
  const printSource = printImport
    ? {
        fileName: printImport.file_name,
        sheetName: printImport.sheet_name,
        uploadedAt: printImport.uploaded_at,
        rows: printImport.row_count,
        rowsWithNationalId: printImport.rows_with_national_id,
        distinctNationalIds: printImport.distinct_national_ids,
        duplicateNationalIds: printImport.duplicate_national_ids,
        latestPeriodStart: printImport.latest_period_start,
        printDateUsed: printImport.print_date_used,
        printDateRecorded: recordedPrintDate || null,
        printReferenceDate: printReferenceISO,
        printReferenceSource,
        accounts: printImport.accounts,
        columnsFound: printImport.columns_found,
        headersUnused: printImport.headers_unused,
      }
    : null;
  const jobFamilies = familiesFromDictionary(jobDictionary).map((f) => ({
    key: f.key, label: f.label, klass: f.klass, titles: f.titles.length, count: f.count,
  }));
  const result = { summary, records, inputCounts, printSource, jobFamilies };
  auditCache.set(cacheKey, { account: targetAccount, timestamp: Date.now(), data: result });

  return result;
}

// ═══════════════════════════════════════════════════════════════════════════
// 4. مولد مصنف الإكسيل الجنائي الشامل ذي الـ 7 شيتات (Forensic Excel Workbook)
// ═══════════════════════════════════════════════════════════════════════════

export async function generateOfficialPrintForensicWorkbook(
  targetAccount: 'E.G' | 'm.g' | 'ALL' = 'ALL',
  subset: string = 'all'
): Promise<Buffer> {
  const { summary, records } = await runOfficialPrintForensicAudit(targetAccount);
  const wb = XLSX.utils.book_new();

  // ── Sheet 1: تقرير المطابقة التامة (Matched) ──
  const matchedRows = records
    .filter((r) => r.finalForensicStatus === 'مطابق ومعتمد')
    .map((r, i) => ({
      'م': i + 1,
      'المعرف المركب (Account#Code)': r.compositeKey,
      'الشركة': r.companyAccount,
      'الكود': r.employeeCode,
      'الرقم القومي': r.nationalId,
      'اسم الموظف بالشركة': r.employeeName,
      'اسم المؤمن عليه بالتأمينات': r.insuredNameInPrint,
      'الرقم التأميني': r.insuranceNumberInPrint,
      'الوظيفة الفعلية': r.actualJobTitle,
      'المهنة المسجلة بالتأمينات': r.insuranceJobTitle,
      'الأجر التأميني': r.insuranceSalaryInPrint,
      'تاريخ بداية الاشتراك': r.insuranceStartDate,
      'حالة المطابقة': r.finalForensicStatus,
      'الإجراء المطلوب': r.actionRequired,
    }));
  const ws1 = XLSX.utils.json_to_sheet(matchedRows.length > 0 ? matchedRows : [{ 'ملاحظة': 'لا توجد سجلات مطابقة تامة' }]);

  // ── Sheet 2: تقرير التعارض الوظيفي والمسميات (Job Titles) ──
  const jobConflictRows = records
    .filter((r) => r.jobConflictStatus === 'تعارض مسميات' || r.finalForensicStatus === 'تعارض مسميات وظيفية رسمي')
    .map((r, i) => ({
      'م': i + 1,
      'المعرف المركب': r.compositeKey,
      'الشركة': r.companyAccount,
      'الكود': r.employeeCode,
      'الرقم القومي': r.nationalId,
      'اسم الموظف': r.employeeName,
      'الوظيفة الفعلية (بالمرتبات)': r.actualJobTitle,
      'المهنة المسجلة (بالتأمينات)': r.insuranceJobTitle,
      'طبيعة التعارض': r.jobConflictDetails,
      'الرقم التأميني': r.insuranceNumberInPrint,
      'الأجر التأميني': r.insuranceSalaryInPrint,
      'الإجراء القانوني المقترح': r.actionRequired,
    }));
  const ws2 = XLSX.utils.json_to_sheet(jobConflictRows.length > 0 ? jobConflictRows : [{ 'ملاحظة': 'لا توجد تعارضات وظيفية' }]);

  // ── Sheet 3: تقرير تناقض واختلاف البيانات (Discrepancies) ──
  const discrepancyRows = records
    .filter((r) => r.insNumberMatch === 'اختلاف أرقام تأمينية' || r.nameMatchConfidence.includes('تعارض'))
    .map((r, i) => ({
      'م': i + 1,
      'المعرف المركب': r.compositeKey,
      'الشركة': r.companyAccount,
      'الكود': r.employeeCode,
      'الرقم القومي': r.nationalId,
      'الاسم بالشركة': r.employeeName,
      'الاسم ببيان التأمينات الاجتماعية التأمينات': r.insuredNameInPrint,
      'تطابق الأسماء': r.nameMatchConfidence,
      'الرقم التأميني ببيان التأمينات الاجتماعية التأمينات': r.insuranceNumberInPrint,
      'الرقم التأميني المسجل بالشركة': r.insuranceNumberInMaster,
      'حالة الرقم التأميني': r.insNumberMatch,
      'ملاحظات الرواتب': r.salaryNotes,
      'الإجراء المطلوب': r.actionRequired,
    }));
  const ws3 = XLSX.utils.json_to_sheet(discrepancyRows.length > 0 ? discrepancyRows : [{ 'ملاحظة': 'لا توجد تناقضات بيانات' }]);

  // ── Sheet 4: بالمرتبات وغير مسجل بالبرنت (مع بيان وارد التأمين) ──
  const missingInPrintRows = records
    // مستقيل لا يُحسب فرق برنت: هو خارج الخدمة، وحالته لها لافتة مستقيل وسطرها الخاص.
    .filter((r) => !r.foundInPrint && r.foundInPayroll && !r.foundInResignation)
    .map((r, i) => ({
      'م': i + 1,
      'المعرف المركب': r.compositeKey,
      'الشركة': r.companyAccount,
      'الكود': r.employeeCode,
      'الرقم القومي': r.nationalId,
      'اسم الموظف': r.employeeName,
      'الوظيفة الفعلية': r.actualJobTitle,
      'المرتب الفعلي بالمرتبات': r.actualPayrollSalary,
      'تاريخ استلام العمل': r.hireDate,
      'التصنيف الرقابي': r.finalForensicStatus,
      'هل تم توريد س1 بوارد التأمين؟': r.incomingDetails?.formType || (r.incomingDetails?.crmNumber ? 'نعم (س١)' : 'لا'),
      'الرقم المرجعي': r.incomingDetails?.crmNumber || '--',
      'طريقه التوريد': r.incomingDetails?.supplyMethod || '--',
      'مكتب التوريد': r.incomingDetails?.supplyOffice || '--',
      'تاريخ التوريد': r.incomingDetails?.recordDate || '--',
      'حالة التوريد بوارد التأمين': r.incomingDetails?.insuranceStatus || '--',
      'الإجراء التنفيذي المطلوب': r.actionRequired,
    }));
  const ws4 = XLSX.utils.json_to_sheet(missingInPrintRows.length > 0 ? missingInPrintRows : [{ 'ملاحظة': 'جميع الموظفين بالمرتبات مسجلون بالتأمينات' }]);

  // ── Sheet 5: بالبرنت وغير موجود بالمرتبات (Missing in Payroll) ──
  const missingInPayrollRows = records
    .filter((r) => r.foundInPrint && !r.foundInPayroll)
    .map((r, i) => ({
      'م': i + 1,
      'المعرف المركب': r.compositeKey,
      'الشركة': r.companyAccount,
      'رقم الأداء (الكود)': r.employeeCode,
      'الرقم القومي': r.nationalId,
      'اسم المؤمن عليه بالتأمينات': r.insuredNameInPrint,
      'الرقم التأميني': r.insuranceNumberInPrint,
      'المهنة المسجلة بالتأمينات': r.insuranceJobTitle,
      'الأجر التأميني': r.insuranceSalaryInPrint,
      'تاريخ بداية الاشتراك': r.insuranceStartDate,
      'هل مسجل بورقة الاستقالات (RES)؟': r.resignationDetails ? `مستقيل (${r.resignationDetails.resignationDate || '--'})` : 'لا توجد استقالة مسجلة',
      'نوع الاستقالة': r.resignationDetails?.resignationType || '--',
      'آخر يوم عمل': r.resignationDetails?.lastWorkingDay || '--',
      'التصنيف الرقابي': r.finalForensicStatus,
      'الإجراء المطلوب': r.actionRequired,
    }));
  const ws5 = XLSX.utils.json_to_sheet(missingInPayrollRows.length > 0 ? missingInPayrollRows : [{ 'ملاحظة': 'لا توجد سجلات تأمينية بلا مرتبات' }]);

  // ── Sheet 6: التكرار وتعارض الشركات والحسابات ──
  const duplicateMap = new Map<string, MatchedForensicRecord[]>();
  records.forEach((r) => {
    if (!duplicateMap.has(r.nationalId)) duplicateMap.set(r.nationalId, []);
    duplicateMap.get(r.nationalId)!.push(r);
  });
  const duplicateRows: Record<string, unknown>[] = [];
  let dupIndex = 1;
  duplicateMap.forEach((list, nid) => {
    if (list.length > 1) {
      list.forEach((r) => {
        duplicateRows.push({
          'م': dupIndex++,
          'الرقم القومي': nid,
          'المعرف المركب': r.compositeKey,
          'الشركة': r.companyAccount,
          'الكود': r.employeeCode,
          'اسم الموظف': r.employeeName,
          'الرقم التأميني': r.insuranceNumberInPrint,
          'الموقف': 'رقم قومي مكرر في أكثر من سجل أو الشركة',
          'الإجراء المقترح': 'التحقق من عدم تكرار قيد الموظف بين الشركات في المجموعة دون نقل تأميني',
        });
      });
    }
  });
  const ws6 = XLSX.utils.json_to_sheet(duplicateRows.length > 0 ? duplicateRows : [{ 'ملاحظة': 'لا توجد أرقام قومية مكررة عبر الشركات' }]);

  // ── Sheet 7: جدول التعديلات والإجراءات المقترحة (Action Plan) ──
  const actionPlanRows = records
    .filter((r) => r.finalForensicStatus !== 'مطابق ومعتمد')
    .map((r, i) => ({
      'م': i + 1,
      'المعرف المركب': r.compositeKey,
      'الشركة': r.companyAccount,
      'الكود': r.employeeCode,
      'الرقم القومي': r.nationalId,
      'اسم الموظف': r.employeeName,
      'الوظيفة الفعلية': r.actualJobTitle,
      'المهنة بالتأمينات': r.insuranceJobTitle,
      'الرقم التأميني': r.insuranceNumberInPrint,
      'الحالة الحالية': r.finalForensicStatus,
      'الإجراء المطلوب للتصحيح': r.actionRequired,
      'النموذج التأميني المطلوب': 
        r.finalForensicStatus.includes('س١') ? 'س١'
        : r.finalForensicStatus.includes('س٦') || r.finalForensicStatus.includes('مستقيل') ? 'س٦'
        : r.finalForensicStatus.includes('مهنة') ? 'طلب تعديل مهنة (س2)'
        : 'مراجعة وتدقيق بطاقة',
      'حالة الاعتماد': 'في انتظار اعتماد مدير التأمينات',
    }));
  const ws7 = XLSX.utils.json_to_sheet(actionPlanRows.length > 0 ? actionPlanRows : [{ 'ملاحظة': 'جميع الحالات معتمدة ولا توجد إجراءات معلقة' }]);

  // إضافة الشيتات وفقاً للاختيار (subset)
  const allSheets = [
    { ws: ws1, name: '1-المطابقة التامة', id: 'matched' },
    { ws: ws2, name: '2-التعارض الوظيفي', id: 'job_conflicts' },
    { ws: ws3, name: '3-تناقض البيانات', id: 'discrepancies' },
    { ws: ws4, name: '4-بالمرتبات وغير ببيان التأمينات الاجتماعية', id: 'missing_in_print' },
    { ws: ws5, name: '5-ببيان التأمينات الاجتماعية وبلا مرتبات', id: 'missing_in_payroll' },
    { ws: ws6, name: '6-التكرار وتعارض الشركات', id: 'data_quality' },
    { ws: ws7, name: '7-التعديلات المقترحة', id: 'actions' },
  ];

  if (subset === 'all') {
    allSheets.forEach(({ ws, name }) => {
      (ws as unknown as { '!views'?: Array<{ rightToLeft?: boolean }> })['!views'] = [{ rightToLeft: true }];
      XLSX.utils.book_append_sheet(wb, ws, name);
    });
  } else {
    const target = allSheets.find((s) => s.id === subset);
    if (target) {
      (target.ws as unknown as { '!views'?: Array<{ rightToLeft?: boolean }> })['!views'] = [{ rightToLeft: true }];
      XLSX.utils.book_append_sheet(wb, target.ws, target.name);
    } else {
      // Fallback: append all
      allSheets.forEach(({ ws, name }) => {
        (ws as unknown as { '!views'?: Array<{ rightToLeft?: boolean }> })['!views'] = [{ rightToLeft: true }];
        XLSX.utils.book_append_sheet(wb, ws, name);
      });
    }
  }

  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}
