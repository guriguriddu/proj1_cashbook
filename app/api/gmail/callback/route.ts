import { NextResponse, type NextRequest } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/server';
import { exchangeCode } from '@/lib/gmail';

export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const origin = url.origin;
  const back = (q: string) => {
    const next = request.cookies.get('gmail_oauth_next')?.value === '/mypage' ? '/mypage' : '/add/excel';
    const res = NextResponse.redirect(`${origin}${next}?${q}`);
    res.cookies.delete('gmail_oauth_state');
    res.cookies.delete('gmail_oauth_next');
    return res;
  };

  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  if (url.searchParams.get('error')) return back('gmail=denied');
  if (!code || !state || state !== request.cookies.get('gmail_oauth_state')?.value) return back('gmail=error');

  const supabase = (await createClient()) as unknown as SupabaseClient;
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.redirect(`${origin}/login`);

  try {
    const refreshToken = await exchangeCode(code, origin);
    const { error } = await supabase
      .from('gmail_tokens')
      .upsert({ user_id: user.id, refresh_token: refreshToken, updated_at: new Date().toISOString() });
    if (error) throw error;
  } catch (e) {
    console.error('gmail callback error', e);
    return back('gmail=error');
  }
  return back('gmail=connected');
}
