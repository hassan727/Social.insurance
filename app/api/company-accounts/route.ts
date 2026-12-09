import { NextResponse } from 'next/server';
import { supabaseService } from '@/lib/supabaseServer';
import { VISIBLE_ACCOUNT_IDS } from '@/lib/visibleAccounts';

// Lists the two accounts the app works in (غاز مصر, مودرن جاز) for every account selector.
// GASCO, DMC, UNK, INT and D05 stay in the database but are never offered.
export async function GET() {
  try {
    const { data, error } = await supabaseService
      .from('company_accounts')
      .select('id, account_code, account_name, aliases')
      .eq('is_active', true)
      .in('id', VISIBLE_ACCOUNT_IDS as unknown as number[])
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
