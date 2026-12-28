// 웹 푸시 발송 (서버 전용)
import webpush from 'web-push';

export interface PushSub { endpoint: string; p256dh: string; auth: string }
export interface PushPayload { title: string; body: string; url: string; tag?: string }

let configured = false;
function configure() {
  if (configured) return;
  const pub = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const priv = process.env.VAPID_PRIVATE_KEY;
  if (!pub || !priv) throw new Error('VAPID 키가 설정되지 않았어요.');
  webpush.setVapidDetails('mailto:noreply@cashbook.app', pub, priv);
  configured = true;
}

// 보내고, 만료된(404/410) 구독 endpoint 목록을 돌려준다 → 호출 측에서 삭제
export async function sendPush(subs: PushSub[], payload: PushPayload): Promise<{ sent: number; expired: string[] }> {
  configure();
  const expired: string[] = [];
  let sent = 0;
  await Promise.all(
    subs.map(async (s) => {
      try {
        await webpush.sendNotification(
          { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
          JSON.stringify(payload),
          { TTL: 60 * 60 * 24 }
        );
        sent++;
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) expired.push(s.endpoint);
        else console.error('push send error', code, e);
      }
    })
  );
  return { sent, expired };
}

export const REMINDER_PAYLOAD: PushPayload = {
  title: '뱅크샐러드 내보내기 할 시간이에요',
  body: '뱅샐 앱 → 설정 → 데이터 내보내기를 해주세요. 메일이 오면 캐시북에서 바로 가져올 수 있어요.',
  url: '/add/excel',
  tag: 'banksalad-reminder',
};

export const NEW_MAIL_PAYLOAD: PushPayload = {
  title: '새 뱅샐 내역이 도착했어요',
  body: '눌러서 검수하고, 확인되면 저장(반영)해주세요.',
  url: '/add/excel?gmail=fetch',
  tag: 'banksalad-new-mail',
};
