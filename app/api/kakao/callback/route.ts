import { NextResponse, type NextRequest } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/server';
import { exchangeKakaoCode } from '@/lib/kakao';

export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const origin = url.origin;
  const back = (q: string) => {
    const res = NextResponse.redirect(`${origin}/mypage?${q}`);
    res.cookies.delete('kakao_oauth_state');
    return res;
  };
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  if (url.searchParams.get('error')) return back('kakao=denied');
  if (!code || !state || state !== request.cookies.get('kakao_oauth_state')?.value) return back('kakao=error');

  const supabase = (await createClient()) as unknown as SupabaseClient;
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.redirect(`${origin}/login`);

  try {
    const refreshToken = await exchangeKakaoCode(code, origin);
    const { error } = await supabase.from('kakao_tokens').upsert({ user_id: user.id, refresh_token: refreshToken, updated_at: new Date().toISOString() });
    if (error) throw error;
  } catch (e) {
    console.error('kakao callback error', e);
    return back('kakao=error');
  }
  return back('kakao=connected');
}
