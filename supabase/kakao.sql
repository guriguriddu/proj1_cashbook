-- 카카오톡 '나에게 보내기' 알림 + 알림 채널 선택 (Supabase SQL Editor에서 한 번 실행)
create table if not exists public.kakao_tokens (
  user_id uuid primary key references auth.users(id) on delete cascade,
  refresh_token text not null,
  updated_at timestamptz not null default now()
);
alter table public.kakao_tokens enable row level security;
drop policy if exists "kakao_tokens_select_own" on public.kakao_tokens;
drop policy if exists "kakao_tokens_insert_own" on public.kakao_tokens;
drop policy if exists "kakao_tokens_update_own" on public.kakao_tokens;
drop policy if exists "kakao_tokens_delete_own" on public.kakao_tokens;
create policy "kakao_tokens_select_own" on public.kakao_tokens for select using (auth.uid() = user_id);
create policy "kakao_tokens_insert_own" on public.kakao_tokens for insert with check (auth.uid() = user_id);
create policy "kakao_tokens_update_own" on public.kakao_tokens for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "kakao_tokens_delete_own" on public.kakao_tokens for delete using (auth.uid() = user_id);

alter table public.notification_settings add column if not exists notify_email boolean not null default true;
alter table public.notification_settings add column if not exists notify_kakao boolean not null default true;
