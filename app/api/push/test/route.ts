import type { SupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/server';
import { sendPush, type PushSub } from '@/lib/push';

// 내 기기들로 테스트 알림 보내기
export async function POST() {
  const supabase = (await createClient()) as unknown as SupabaseClient;
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return Response.json({ error: '로그인이 필요해요.' }, { status: 401 });

  const { data: subs, error } = await supabase
    .from('push_subscriptions')
    .select('endpoint, p256dh, auth')
    .eq('user_id', user.id);
  if (error) return Response.json({ error: '구독 정보를 읽지 못했어요. (push_subscriptions 테이블 확인)' }, { status: 500 });
  if (!subs?.length) return Response.json({ error: '알림이 켜진 기기가 없어요.' }, { status: 400 });

  try {
    const r = await sendPush(subs as PushSub[], {
      title: '캐시북 테스트 알림',
      body: '알림이 잘 와요! 정해둔 요일 오전 9시쯤 뱅샐 내보내기 알림을 보내드릴게요.',
      url: '/mypage',
      tag: 'test',
    });
    if (r.expired.length) await supabase.from('push_subscriptions').delete().in('endpoint', r.expired);
    return Response.json({ sent: r.sent });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : '알림 발송 실패' }, { status: 500 });
  }
}
