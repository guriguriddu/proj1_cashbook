import { createClient as createAdminClient } from '@supabase/supabase-js';
import { sendPush, REMINDER_PAYLOAD, NEW_MAIL_PAYLOAD, type PushSub } from '@/lib/push';
import { latestBanksaladMail, refreshAccessToken } from '@/lib/gmail';

// 매일 1회(오전 9시 KST) Vercel Cron이 호출:
// 1) 오늘이 사용자가 고른 요일이면 '뱅샐 내보내기' 알림
// 2) Gmail에 아직 안 가져온 새 뱅샐 메일이 있으면 '검수하고 반영하세요' 알림
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`) {
    return new Response('Unauthorized', { status: 401 });
  }
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceKey) return Response.json({ error: 'SUPABASE_SERVICE_ROLE_KEY 미설정' }, { status: 500 });

  const db = createAdminClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, serviceKey, {
    auth: { persistSession: false },
  });

  const kstWeekday = new Date(Date.now() + 9 * 3600 * 1000).getUTCDay(); // 0=일
  const { data: settings, error } = await db
    .from('notification_settings')
    .select('user_id, reminder_weekdays, notify_new_mail, last_mail_id');
  if (error) return Response.json({ error: error.message }, { status: 500 });

  const report: Record<string, string[]> = {};
  for (const s of settings ?? []) {
    const log: string[] = (report[s.user_id] = []);
    const { data: subs } = await db.from('push_subscriptions').select('endpoint, p256dh, auth').eq('user_id', s.user_id);
    if (!subs?.length) { log.push('구독 없음'); continue; }

    const send = async (payload: typeof REMINDER_PAYLOAD) => {
      const r = await sendPush(subs as PushSub[], payload);
      if (r.expired.length) await db.from('push_subscriptions').delete().in('endpoint', r.expired);
      log.push(`${payload.tag}: ${r.sent}건`);
    };

    if ((s.reminder_weekdays ?? []).includes(kstWeekday)) await send(REMINDER_PAYLOAD);

    if (s.notify_new_mail) {
      try {
        const { data: tok } = await db.from('gmail_tokens').select('refresh_token').eq('user_id', s.user_id).maybeSingle();
        if (!tok) { log.push('gmail 미연결'); continue; }
        const mail = await latestBanksaladMail(await refreshAccessToken(tok.refresh_token));
        const recent = mail && Date.now() - mail.date < 8 * 24 * 3600 * 1000;
        if (mail && recent && mail.id !== s.last_mail_id) {
          await send(NEW_MAIL_PAYLOAD);
          await db.from('notification_settings').update({ last_mail_id: mail.id }).eq('user_id', s.user_id);
        }
      } catch (e) {
        log.push(`gmail 확인 실패: ${e instanceof Error ? e.message : e}`);
      }
    }
  }
  return Response.json({ kstWeekday, report });
}
