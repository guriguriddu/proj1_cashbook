-- Gmail 연동용 갱신 토큰 저장 테이블 (Supabase SQL Editor에서 한 번 실행)
create table if not exists public.gmail_tokens (
  user_id uuid primary key references auth.users(id) on delete cascade,
  refresh_token text not null,
  updated_at timestamptz not null default now()
);

alter table public.gmail_tokens enable row level security;

-- 본인 행만 읽기/쓰기/삭제
create policy "gmail_tokens_select_own" on public.gmail_tokens
  for select using (auth.uid() = user_id);
create policy "gmail_tokens_insert_own" on public.gmail_tokens
  for insert with check (auth.uid() = user_id);
create policy "gmail_tokens_update_own" on public.gmail_tokens
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "gmail_tokens_delete_own" on public.gmail_tokens
  for delete using (auth.uid() = user_id);
