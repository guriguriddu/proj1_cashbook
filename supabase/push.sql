-- 웹 푸시 알림용 테이블 (Supabase SQL Editor에서 한 번 실행)

-- 기기(브라우저)별 푸시 구독
create table if not exists public.push_subscriptions (
  endpoint text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);
alter table public.push_subscriptions enable row level security;
create policy "push_subs_select_own" on public.push_subscriptions for select using (auth.uid() = user_id);
create policy "push_subs_insert_own" on public.push_subscriptions for insert with check (auth.uid() = user_id);
create policy "push_subs_update_own" on public.push_subscriptions for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "push_subs_delete_own" on public.push_subscriptions for delete using (auth.uid() = user_id);

-- 알림 설정: 내보내기 알림 요일(0=일 ~ 6=토), 새 메일 알림 여부, 마지막으로 알린/가져온 메일
create table if not exists public.notification_settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  reminder_weekdays smallint[] not null default '{}',
  notify_new_mail boolean not null default true,
  last_mail_id text,
  updated_at timestamptz not null default now()
);
alter table public.notification_settings enable row level security;
create policy "notif_select_own" on public.notification_settings for select using (auth.uid() = user_id);
create policy "notif_insert_own" on public.notification_settings for insert with check (auth.uid() = user_id);
create policy "notif_update_own" on public.notification_settings for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
