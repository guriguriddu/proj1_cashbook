import { NextResponse } from 'next/server';
import { randomBytes } from 'crypto';
import { GMAIL_SCOPE, redirectUri } from '@/lib/gmail';

// Gmail 읽기 권한 동의 화면으로 보냄
export async function GET(request: Request) {
  const origin = new URL(request.url).origin;
  const clientId = process.env.GOOGLE_CLIENT_ID;
  if (!clientId) return NextResponse.json({ error: 'GOOGLE_CLIENT_ID가 설정되지 않았어요.' }, { status: 500 });

  const state = randomBytes(16).toString('hex');
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri(origin),
    response_type: 'code',
    scope: GMAIL_SCOPE,
    access_type: 'offline',
    prompt: 'consent', // 매번 refresh_token을 받기 위해
    state,
  });
  const res = NextResponse.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params}`);
  const next = new URL(request.url).searchParams.get('next');
  if (next === '/mypage') res.cookies.set('gmail_oauth_next', next, { httpOnly: true, sameSite: 'lax', path: '/', maxAge: 600 });
  res.cookies.set('gmail_oauth_state', state, {
    httpOnly: true,
    secure: origin.startsWith('https'),
    sameSite: 'lax',
    path: '/',
    maxAge: 600,
  });
  return res;
}
