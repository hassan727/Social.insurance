import { NextResponse } from 'next/server';
import { loadJobDictionary, familiesFromDictionary, refreshJobDictionary } from '@/lib/jobDictionary';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/** The job-title dictionary as it stands: every family and the titles in it. */
export async function GET() {
  try {
    const dict = await loadJobDictionary();
    const families = familiesFromDictionary(dict);
    return NextResponse.json({
      success: true,
      titles: dict.size,
      families: families.length,
      unclassified: families.filter((f) => f.klass === 'غير مصنف').reduce((a, f) => a + f.titles.length, 0),
      familyList: families.map((f) => ({
        label: f.label,
        klass: f.klass,
        titles: f.titles,
        count: f.count,
      })),
    });
  } catch (err: unknown) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'تعذر قراءة قاموس المهن' },
      { status: 500 }
    );
  }
}

/** Rebuild the dictionary from the titles the payroll, the master and the print carry now. */
export async function POST() {
  try {
    const result = await refreshJobDictionary();
    return NextResponse.json({ success: true, ...result });
  } catch (err: unknown) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'تعذر تحديث قاموس المهن' },
      { status: 500 }
    );
  }
}
