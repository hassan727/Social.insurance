import { NextResponse } from 'next/server';
import { supabaseService } from '@/lib/supabaseServer';

// Lists active company accounts for the import page's explicit account selector.
export async function GET() {
  try {
    const { data, error } = await supabaseService
      .from('company_accounts')
      .select('id, account_code, account_name, aliases')
      .eq('is_active', true)
      .order('id', { ascending: true });

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    // Display names are Arabic only: drop any latin parenthetical such as "(Egypt Gas)".
    const stripLatinParen = (v: string) =>
      v.replace(/\s*\([A-Za-z][A-Za-z0-9 &.\-]*\)\s*/g, ' ').replace(/\s{2,}/g, ' ').trim();
    const accounts = (data || []).map((a) => ({
      ...a,
      account_name: stripLatinParen(String(a.account_name ?? '')) || a.account_name,
    }));

    return NextResponse.json({ success: true, accounts });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'حدث خطأ أثناء جلب الـ Accounts';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
