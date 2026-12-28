// 카카오톡 '나에게 보내기' (서버 전용)
import type { SupabaseClient } from '@supabase/supabase-js';

export class KakaoAuthError extends Error {}

export function kakaoRedirectUri(origin: string) {
  return `${origin}/api/kakao/callback`;
}

export function kakaoAuthUrl(origin: string, state: string) {
  const params = new URLSearchParams({
    client_id: process.env.KAKAO_REST_API_KEY!,
    redirect_uri: kakaoRedirectUri(origin),
    response_type: 'code',
    scope: 'talk_message',
    state,
  });
  return `https://kauth.kakao.com/oauth/authorize?${params}`;
}

async function tokenRequest(body: Record<string, string>) {
  const res = await fetch('https://kauth.kakao.com/oauth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8' },
    body: new URLSearchParams({
      client_id: process.env.KAKAO_REST_API_KEY!,
      // 카카오 콘솔에서 클라이언트 시크릿을 켜둔 경우에만 설정
      ...(process.env.KAKAO_CLIENT_SECRET ? { client_secret: process.env.KAKAO_CLIENT_SECRET } : {}),
      ...body,
    }),
  });
  const json = await res.json();
  if (!res.ok) {
    if (json.error === 'invalid_grant') throw new KakaoAuthError('카카오 연결이 만료됐어요.');
    throw new Error(json.error_description || json.error || '카카오 토큰 오류');
  }
  return json as { access_token: string; refresh_token?: string };
}

export async function exchangeKakaoCode(code: string, origin: string) {
  const t = await tokenRequest({ grant_type: 'authorization_code', code, redirect_uri: kakaoRedirectUri(origin) });
  if (!t.refresh_token) throw new Error('카카오 refresh token 없음');
  return t.refresh_token;
}

// 저장된 refresh token으로 access token 발급. 카카오는 만료 1개월 전부터 새 refresh token을 주므로 받으면 저장(자동 연장).
export async function kakaoAccessToken(db: SupabaseClient, userId: string): Promise<string | null> {
  const { data } = await db.from('kakao_tokens').select('refresh_token').eq('user_id', userId).maybeSingle();
  if (!data) return null;
  try {
    const t = await tokenRequest({ grant_type: 'refresh_token', refresh_token: data.refresh_token });
    if (t.refresh_token) {
      await db.from('kakao_tokens').update({ refresh_token: t.refresh_token, updated_at: new Date().toISOString() }).eq('user_id', userId);
    }
    return t.access_token;
  } catch (e) {
    if (e instanceof KakaoAuthError) await db.from('kakao_tokens').delete().eq('user_id', userId);
    throw e;
  }
}

// 나와의 채팅으로 텍스트 + 버튼 보내기 (링크 도메인은 카카오 앱의 Web 사이트 도메인에 등록돼 있어야 함)
export async function sendKakaoToSelf(accessToken: string, text: string, url: string, buttonTitle: string) {
  const template = {
    object_type: 'text',
    text: text.slice(0, 200),
    link: { web_url: url, mobile_web_url: url },
    button_title: buttonTitle,
  };
  const res = await fetch('https://kapi.kakao.com/v2/api/talk/memo/default/send', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8',
    },
    body: new URLSearchParams({ template_object: JSON.stringify(template) }),
  });
  if (res.status === 401) throw new KakaoAuthError('카카오 권한이 없어요.');
  if (!res.ok) {
    const j = await res.json().catch(() => ({}));
    if (j.code === -402) throw new KakaoAuthError('카카오톡 메시지 권한 동의가 필요해요.');
    throw new Error(`카카오 발송 실패 (${res.status} ${j.msg || ''})`);
  }
}
