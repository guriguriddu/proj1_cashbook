import { NextResponse } from 'next/server';
import { randomBytes } from 'crypto';
import { kakaoAuthUrl } from '@/lib/kakao';

// 카카오 로그인(메시지 권한) 동의 화면으로
export async function GET(request: Request) {
  const origin = new URL(request.url).origin;
  if (!process.env.KAKAO_REST_API_KEY) return NextResponse.json({ error: 'KAKAO_REST_API_KEY가 설정되지 않았어요.' }, { status: 500 });
  const state = randomBytes(16).toString('hex');
  const res = NextResponse.redirect(kakaoAuthUrl(origin, state));
  res.cookies.set('kakao_oauth_state', state, { httpOnly: true, secure: origin.startsWith('https'), sameSite: 'lax', path: '/', maxAge: 600 });
  return res;
}
