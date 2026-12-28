import type { SupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/server';
import { notifyUser } from '@/lib/notify';

// 테스트 알림: 켜둔 채널(메일/카톡/푸시)로 바로 보내기
export async function POST(request: Request) {
  const supabase = (await createClient()) as unknown as SupabaseClient;
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return Response.json({ error: '로그인이 필요해요.' }, { status: 401 });

  const { data: s } = await supabase
    .from('notification_settings')
    .select('notify_email, notify_kakao')
    .eq('user_id', user.id)
    .maybeSingle();
  const channels = { email: s?.notify_email ?? true, kakao: s?.notify_kakao ?? true };
  const r = await notifyUser(supabase, user.id, 'test', new URL(request.url).origin, channels);
  return Response.json(r);
}
