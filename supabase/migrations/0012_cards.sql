-- つどいカレンダー: 推しカード（おすすめ作品のカードを集めて保管する）
-- 0011 のあとに、SQL Editor で実行します。
--
-- ・サークルごとに「推しカード」を使うかどうかを管理者が選ぶ（最初はオフ）
-- ・メンバーは推しカードを書いて箱に入れる。いつ上映するかは決めなくてよい
-- ・カードは「まだ（ストック）」と「上映済」に分けて保管する。上映会の予定を作るとカードと結びつく
-- ・一人ひとりは「観たい」「観たことある」を付けられる（前向きな印だけ。否定のボタンは置かない）

alter table public.circles add column if not exists use_cards boolean not null default false;

create table public.movie_cards (
  id uuid primary key default gen_random_uuid(),
  circle_id uuid not null references public.circles(id) on delete cascade,
  created_by uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 80),
  year int check (year between 1870 and 2100),
  country text not null default '' check (char_length(country) <= 40),
  genre text not null default '' check (char_length(genre) <= 60),
  runtime int check (runtime between 1 and 1000),
  fun smallint check (fun between 1 and 5),
  depth smallint check (depth between 1 and 5),
  caution text not null default '' check (char_length(caution) <= 200),
  point text not null default '' check (char_length(point) <= 400),
  for_whom text not null default '' check (char_length(for_whom) <= 200),
  where_to_watch text not null default '' check (char_length(where_to_watch) <= 100),
  screened boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index movie_cards_circle on public.movie_cards (circle_id, created_at desc);
alter table public.movie_cards enable row level security;
create policy movie_cards_select on public.movie_cards for select using (public.is_member(circle_id));
create policy movie_cards_insert on public.movie_cards for insert
  with check (created_by = auth.uid() and public.is_member(circle_id));
create policy movie_cards_update on public.movie_cards for update
  using (created_by = auth.uid() or public.is_admin(circle_id))
  with check (public.is_member(circle_id));
create policy movie_cards_delete on public.movie_cards for delete
  using (created_by = auth.uid() or public.is_admin(circle_id));
grant select, insert, update, delete on public.movie_cards to authenticated;

-- 「観たい」「観たことある」
create table public.movie_card_marks (
  card_id uuid not null references public.movie_cards(id) on delete cascade,
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('want', 'seen')),
  created_at timestamptz not null default now(),
  primary key (card_id, user_id, kind)
);
alter table public.movie_card_marks enable row level security;
create policy movie_card_marks_select on public.movie_card_marks for select
  using (exists (select 1 from movie_cards c where c.id = card_id and public.is_member(c.circle_id)));
create policy movie_card_marks_insert on public.movie_card_marks for insert
  with check (user_id = auth.uid() and exists (select 1 from movie_cards c where c.id = card_id and public.is_member(c.circle_id)));
create policy movie_card_marks_delete on public.movie_card_marks for delete using (user_id = auth.uid());
grant select, insert, delete on public.movie_card_marks to authenticated;

-- 予定とカードを結びつける（同じサークルのカードだけ）
alter table public.events add column if not exists movie_card_id uuid references public.movie_cards(id) on delete set null;

create or replace function public.check_event_card()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.movie_card_id is not null
     and not exists (select 1 from movie_cards where id = new.movie_card_id and circle_id = new.circle_id) then
    raise exception 'ほかのサークルの推しカードは使えません';
  end if;
  return new;
end $$;
create trigger events_check_card before insert or update of movie_card_id on public.events
  for each row execute function public.check_event_card();

-- 新しいカードをDiscordに知らせる（「新しい予定を投稿する」がオンのサークルだけ）
create or replace function public.on_card_created()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if (select notify_new_event from circles where id = new.circle_id) then
    perform queue_notification(new.circle_id,
      '🎬 推しカードが届きました：「' || new.title || '」'
      || case when new.genre <> '' then '（' || new.genre || '）' else '' end
      || '　推した人：' || first_name(new.created_by)
      || case when new.point <> '' then E'\n' || new.point else '' end);
  end if;
  return new;
end $$;
create trigger movie_cards_after_insert after insert on public.movie_cards
  for each row execute function public.on_card_created();
