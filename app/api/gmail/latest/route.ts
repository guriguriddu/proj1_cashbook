import type { SupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/server';
import { fetchLatestBanksaladXlsx, refreshAccessToken, GmailAuthError } from '@/lib/gmail';

// 가장 최근 뱅샐 내보내기 메일의 엑셀(xlsx)을 바이너리로 돌려줌
export async function GET() {
  const supabase = (await createClient()) as unknown as SupabaseClient;
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return Response.json({ error: '로그인이 필요해요.' }, { status: 401 });

  const { data: row, error } = await supabase
    .from('gmail_tokens')
    .select('refresh_token')
    .eq('user_id', user.id)
    .maybeSingle();
  if (error) {
    console.error('gmail_tokens read error', error);
    return Response.json({ error: 'Gmail 연결 정보를 읽지 못했어요. (gmail_tokens 테이블이 있는지 확인)' }, { status: 500 });
  }
  if (!row) return Response.json({ needAuth: true }, { status: 401 });

  try {
    const accessToken = await refreshAccessToken(row.refresh_token);
    const file = await fetchLatestBanksaladXlsx(accessToken);
    if (!file) return Response.json({ error: '뱅크샐러드 내보내기 메일을 찾지 못했어요.' }, { status: 404 });

    // 이 메일은 이미 가져왔으니 '새 메일' 알림 대상에서 제외 (테이블이 없어도 가져오기는 계속)
    await supabase
      .from('notification_settings')
      .upsert({ user_id: user.id, last_mail_id: file.messageId, updated_at: new Date().toISOString() })
      .then(({ error: e }) => e && console.warn('last_mail_id 저장 실패', e.message));

    return new Response(Buffer.from(file.xlsx), {
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Cache-Control': 'no-store',
        'X-File-Name': encodeURIComponent(file.fileName),
        'X-Mail-Date': file.mailDate,
      },
    });
  } catch (e) {
    if (e instanceof GmailAuthError) {
      await supabase.from('gmail_tokens').delete().eq('user_id', user.id);
      return Response.json({ needAuth: true }, { status: 401 });
    }
    console.error('gmail latest error', e);
    return Response.json({ error: e instanceof Error ? e.message : 'Gmail에서 가져오지 못했어요.' }, { status: 500 });
  }
}
