import { createClient as createAdminClient } from '@supabase/supabase-js';
import { latestBanksaladMail, refreshAccessToken, GmailAuthError } from '@/lib/gmail';
import { notifyUser } from '@/lib/notify';
import { kakaoAccessToken, sendKakaoToSelf } from '@/lib/kakao';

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

  const origin = new URL(request.url).origin;
  const dry = new URL(request.url).searchParams.get('dry') === '1'; // 점검 모드: 발송 없이 연결 상태만
  const db = createAdminClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, serviceKey, { auth: { persistSession: false } });

  const kstWeekday = new Date(Date.now() + 9 * 3600 * 1000).getUTCDay(); // 0=일
  const { data: settings, error } = await db
    .from('notification_settings')
    .select('user_id, reminder_weekdays, notify_new_mail, notify_email, notify_kakao, last_mail_id');
  if (error) return Response.json({ error: error.message }, { status: 500 });

  const report: Record<string, string[]> = {};
  for (const s of settings ?? []) {
    const log: string[] = (report[s.user_id] = []);
    if (dry) {
      const [g, k, p] = await Promise.all([
        db.from('gmail_tokens').select('refresh_token').eq('user_id', s.user_id).maybeSingle(),
        db.from('kakao_tokens').select('user_id').eq('user_id', s.user_id).maybeSingle(),
        db.from('push_subscriptions').select('endpoint', { count: 'exact', head: true }).eq('user_id', s.user_id),
      ]);
      log.push(`요일=${JSON.stringify(s.reminder_weekdays)} 메일=${s.notify_email} 카톡=${s.notify_kakao} 새메일알림=${s.notify_new_mail}`);
      try {
        if (g.data) {
          const mail = await latestBanksaladMail(await refreshAccessToken(g.data.refresh_token));
          log.push(`Gmail: 토큰 OK, 최신 뱅샐 메일 ${mail ? new Date(mail.date).toISOString() : '없음'} (가져온 메일과 ${mail?.id === s.last_mail_id ? '같음' : '다름'})`);
        } else log.push('Gmail: 미연결');
      } catch (e) { log.push(`Gmail 실패: ${e instanceof Error ? e.message : e}`); }
      try {
        log.push(k.data ? `카톡: 토큰 ${(await kakaoAccessToken(db, s.user_id)) ? 'OK' : '없음'}` : '카톡: 미연결');
      } catch (e) { log.push(`카톡 실패: ${e instanceof Error ? e.message : e}`); }
      log.push(`푸시 구독 ${p.count ?? 0}개`);
      continue;
    }
    const channels = { email: s.notify_email ?? true, kakao: s.notify_kakao ?? true };
    let gmailAccess: string | null = null;
    try {
      const { data: tok } = await db.from('gmail_tokens').select('refresh_token').eq('user_id', s.user_id).maybeSingle();
      gmailAccess = tok ? await refreshAccessToken(tok.refresh_token) : null;
    } catch (e) {
      log.push(`Gmail 토큰 실패: ${e instanceof Error ? e.message : e}`);
      if (e instanceof GmailAuthError && (s.notify_kakao ?? true)) {
        try {
          const k = await kakaoAccessToken(db, s.user_id);
          if (k) {
            await sendKakaoToSelf(k, '[캐시북] Gmail 연결이 만료됐어요.\n마이페이지에서 Gmail을 다시 연결해주세요. (연결 전까지 메일 알림·새 내역 확인이 멈춰요)', `${origin}/mypage`, 'Gmail 다시 연결');
            log.push('카톡: Gmail 재연결 안내');
          }
        } catch (ke) {
          log.push(`카톡 안내 실패: ${ke instanceof Error ? ke.message : ke}`);
        }
      }
    }

    // 카카오 refresh token은 2개월 유효 — 매일 갱신 호출로 연결을 자동 연장 (알림 발송과 무관하게)
    try {
      await kakaoAccessToken(db, s.user_id);
    } catch (e) {
      log.push(`카카오 토큰 갱신 실패: ${e instanceof Error ? e.message : e}`);
    }

    try {
      if ((s.reminder_weekdays ?? []).includes(kstWeekday)) {
        log.push(...(await notifyUser(db, s.user_id, 'reminder', origin, channels, gmailAccess)).log);
      }
      if (s.notify_new_mail && gmailAccess) {
        const mail = await latestBanksaladMail(gmailAccess);
        const recent = mail && Date.now() - mail.date < 8 * 24 * 3600 * 1000;
        if (mail && recent && mail.id !== s.last_mail_id) {
          log.push(...(await notifyUser(db, s.user_id, 'newMail', origin, channels, gmailAccess)).log);
          await db.from('notification_settings').update({ last_mail_id: mail.id }).eq('user_id', s.user_id);
        }
      }
    } catch (e) {
      log.push(`실패: ${e instanceof Error ? e.message : e}`);
    }
  }
  return Response.json({ kstWeekday, report });
}
