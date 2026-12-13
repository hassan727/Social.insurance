// قايمة السائقين — قطاع 5، من ملف «Drivers Sector 5.xlsx» اللي حسن بعته (شيربوينت).
// الأعمدة في الملف: # / CODE / NAME / ID / INCURANCE / COMPANY / ORDER / ADREESS TO / STATUS / NOTES
// البيانات هنا للعرض بس: الكود والرقم القومي والشركة. الاسم والوظيفة وتاريخ س١ بيتاخدوا من الماستر.
export interface DriverRow {
  code: string;
  name: string;
  nid: string;
  company: string;   // GAS MASR / MODERN GAS كما هي مكتوبة في الملف
}

export const DRIVERS_SECTOR_5: DriverRow[] = [
  { code: '52143', name: 'مصطفى رجب كامل حسان', nid: '30006202104692', company: 'GAS MASR' },
  { code: '54213', name: 'محمد على فتح الله النجار', nid: '30003101700759', company: 'MODERN GAS' },
  { code: '51308', name: 'كريم طارق صادق مطر', nid: '29602101703516', company: 'GAS MASR' },
  { code: '51709', name: 'احمد ايمن رضوان رضوان', nid: '29703041700157', company: 'GAS MASR' },
  { code: '51078', name: 'حازم احمد عبد المعطي عبد الله', nid: '30209101703054', company: 'GAS MASR' },
  { code: '54023', name: 'اسلام اشرف مراد محمد', nid: '30008011327317', company: 'MODERN GAS' },
  { code: '53905', name: 'مدحت سعيد محمد', nid: '29010011310073', company: 'MODERN GAS' },
  { code: '50639', name: 'حسن صابر محمد حمود', nid: '29803181401596', company: 'GAS MASR' },
  { code: '53923', name: 'محمود حمدى محمد قطب عقل', nid: '30212101402594', company: 'MODERN GAS' },
  { code: '54208', name: 'محمد حسن محمد محمد', nid: '29712071900575', company: 'MODERN GAS' },
  { code: '54032', name: 'محمد نبيل متولي متولي', nid: '30303151309116', company: 'MODERN GAS' },
  { code: '53922', name: 'محمد الشحات حسن صالح', nid: '29104071402214', company: 'MODERN GAS' },
];
