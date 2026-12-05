import { NextResponse } from 'next/server';
import {
  generateReportData,
  CompanyAccount,
  ReportType,
  QuarterSelection,
  CalculationMethod,
} from '@/lib/reportsEngine';

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const account = (body.account || 'ALL') as CompanyAccount;
    const reportType = (body.reportType || 'hr_letter') as ReportType;
    // no default quarter: the engine resolves it from the month or from today
    const quarter = (body.quarter || undefined) as QuarterSelection | undefined;
    const method = (body.method || 'actual') as CalculationMethod;
    const month = body.month ? Number(body.month) : undefined;

    const result = await generateReportData(account, reportType, quarter, method, month);

    return NextResponse.json(result);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    console.error('Error generating report:', error);
    return NextResponse.json({ error: 'فشل استدعاء التقرير: ' + message }, { status: 500 });
  }
}
