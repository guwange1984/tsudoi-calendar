-- つどいカレンダー: チュートリアル（使い方の案内）を見たかどうかを、アカウントごとに記録する
-- 0016 のあとに、SQL Editor で実行します。
-- 一度見た案内は、端末を変えても繰り返し出さない。本人だけが読み書きできる。

create table if not exists public.tutorial_seen (
  user_id uuid primary key default auth.uid() references public.profiles(id) on delete cascade,
  seen text[] not null default '{}',
  updated_at timestamptz not null default now()
);
alter table public.tutorial_seen enable row level security;
drop policy if exists tutorial_seen_own on public.tutorial_seen;
create policy tutorial_seen_own on public.tutorial_seen for all
  using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update on public.tutorial_seen to authenticated;
