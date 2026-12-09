'use client';
// مفردات مرتب — PDF من السيستم نفسه.
// ليه: طباعة الصفحة من نافذة المتصفح بتخلي كروم يطبع فوق كل ورقة وقت الطباعة
// واسم الصفحة ولينك الصفحة ورقم الصفحة، ومفيش CSS بيقدر يمنعهم. فبنبني الملف هنا:
// نفس الورقتين اللي في المعاينة بالحرف، من غير أي حاجة زيادة.

const PAGE_W = 612, PAGE_H = 792;   // Letter — نفس مقاس المعاينة والوورد

export async function buildLetterPdf(pages: HTMLElement[], fileName: string): Promise<void> {
  if (!pages.length) throw new Error('لا توجد صفحات للطباعة');

  // استيراد وقت الاستخدام: المكتبتين بيشتغلوا في المتصفح بس
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([
    import('html2canvas'),
    import('jspdf'),
  ]);

  const pdf = new jsPDF({ unit: 'pt', format: [PAGE_W, PAGE_H], orientation: 'portrait', compress: true });

  for (let i = 0; i < pages.length; i++) {
    const canvas = await html2canvas(pages[i], {
      scale: 4,                 // ~288 نقطة/بوصة، الخط يطلع نضيف على الورق
      backgroundColor: 'var(--white)',
      useCORS: true,
      logging: false,
    });
    if (i > 0) pdf.addPage([PAGE_W, PAGE_H], 'portrait');
    pdf.addImage(canvas.toDataURL('image/png'), 'PNG', 0, 0, PAGE_W, PAGE_H);
  }

  pdf.save(fileName);
}
