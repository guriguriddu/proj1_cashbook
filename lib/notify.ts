// 알림 발송: 메일(내 Gmail→나) + 카카오톡(나에게 보내기) + 웹 푸시(켜둔 기기)
import type { SupabaseClient } from '@supabase/supabase-js';
import { sendMailToSelf, refreshAccessToken } from '@/lib/gmail';
import { kakaoAccessToken, sendKakaoToSelf } from '@/lib/kakao';
import { sendPush, type PushPayload, type PushSub } from '@/lib/push';

export type NotifyKind = 'reminder' | 'newMail' | 'test';

interface Content { subject: string; html: string; kakao: string; button: string; url: string; push: PushPayload }

function content(kind: NotifyKind, origin: string): Content {
  const btn = (href: string, label: string) =>
    `<p><a href="${href}" style="display:inline-block;padding:12px 18px;background:#2563eb;color:#fff;border-radius:10px;text-decoration:none;font-weight:700">${label}</a></p>`;
  const wrap = (body: string) =>
    `<div style="font-family:-apple-system,system-ui,sans-serif;font-size:15px;line-height:1.6;color:#111">${body}<p style="color:#888;font-size:12px">캐시북 알림 · 설정은 캐시북 마이페이지에서 바꿀 수 있어요.</p></div>`;
  if (kind === 'reminder') {
    const url = `${origin}/add/excel`;
    return {
      url, button: '캐시북 열기',
      subject: '[캐시북] 뱅크샐러드 내보내기 할 시간이에요',
      html: wrap(`<p>뱅샐 앱 → 설정 → <b>데이터 내보내기</b>를 해주세요.</p><p>내보내기 메일이 오면 캐시북에서 바로 가져와서 검수할 수 있어요.</p>${btn(url, '캐시북 열기')}`),
      kakao: '[캐시북] 뱅크샐러드 내보내기 할 시간이에요!\n뱅샐 앱 → 설정 → 데이터 내보내기를 해주세요. 메일이 오면 캐시북에서 바로 가져올 수 있어요.',
      push: { title: '뱅크샐러드 내보내기 할 시간이에요', body: '뱅샐 앱에서 데이터 내보내기를 해주세요.', url: '/add/excel', tag: 'banksalad-reminder' },
    };
  }
  if (kind === 'newMail') {
    const url = `${origin}/add/excel?gmail=fetch`;
    return {
      url, button: '검수하러 가기',
      subject: '[캐시북] 새 뱅샐 내역이 도착했어요 — 검수 후 반영해주세요',
      html: wrap(`<p>새 뱅크샐러드 내보내기 메일이 왔어요.</p><p>아래 버튼을 누르면 내역을 불러와 검수 화면이 열려요. <b>저장을 눌러야 가계부에 반영</b>돼요.</p>${btn(url, '검수하러 가기')}`),
      kakao: '[캐시북] 새 뱅샐 내역이 도착했어요.\n버튼을 눌러 검수하고, 확인되면 저장해야 가계부에 반영돼요.',
      push: { title: '새 뱅샐 내역이 도착했어요', body: '눌러서 검수하고, 확인되면 저장(반영)해주세요.', url: '/add/excel?gmail=fetch', tag: 'banksalad-new-mail' },
    };
  }
  const url = `${origin}/mypage`;
  return {
    url, button: '설정 보기',
    subject: '[캐시북] 테스트 알림',
    html: wrap(`<p>알림 메일이 잘 와요! 정해둔 요일 오전 9시쯤 뱅샐 내보내기 알림을 보내드릴게요.</p>${btn(url, '설정 보기')}`),
    kakao: '[캐시북] 테스트 알림이에요. 정해둔 요일 오전 9시쯤 뱅샐 내보내기 알림을 보내드릴게요.',
    push: { title: '캐시북 테스트 알림', body: '알림이 잘 와요!', url: '/mypage', tag: 'test' },
  };
}

export interface Channels { email: boolean; kakao: boolean }

export interface NotifyResult { log: string[]; needGmailAuth?: boolean; needKakaoAuth?: boolean }

// 채널별로 독립 발송 — 하나가 실패해도 나머지는 보냄
export async function notifyUser(
  db: SupabaseClient,
  userId: string,
  kind: NotifyKind,
  origin: string,
  channels: Channels,
  gmailAccess?: string | null
): Promise<NotifyResult> {
  const c = content(kind, origin);
  const out: NotifyResult = { log: [] };

  if (channels.email) {
    try {
      let access = gmailAccess;
      if (access === undefined) {
        const { data } = await db.from('gmail_tokens').select('refresh_token').eq('user_id', userId).maybeSingle();
        access = data ? await refreshAccessToken(data.refresh_token) : null;
      }
      if (!access) { out.log.push('메일: Gmail 미연결'); out.needGmailAuth = true; }
      else { await sendMailToSelf(access, c.subject, c.html); out.log.push('메일: 발송'); }
    } catch (e) {
      out.log.push(`메일 실패: ${e instanceof Error ? e.message : e}`);
      out.needGmailAuth = true;
    }
  }

  if (channels.kakao) {
    try {
      const access = await kakaoAccessToken(db, userId);
      if (!access) { out.log.push('카톡: 미연결'); out.needKakaoAuth = true; }
      else { await sendKakaoToSelf(access, c.kakao, c.url, c.button); out.log.push('카톡: 발송'); }
    } catch (e) {
      out.log.push(`카톡 실패: ${e instanceof Error ? e.message : e}`);
      out.needKakaoAuth = true;
    }
  }

  const { data: subs } = await db.from('push_subscriptions').select('endpoint, p256dh, auth').eq('user_id', userId);
  if (subs?.length) {
    try {
      const r = await sendPush(subs as PushSub[], c.push);
      if (r.expired.length) await db.from('push_subscriptions').delete().in('endpoint', r.expired);
      out.log.push(`푸시: ${r.sent}건`);
    } catch (e) {
      out.log.push(`푸시 실패: ${e instanceof Error ? e.message : e}`);
    }
  }
  return out;
}
