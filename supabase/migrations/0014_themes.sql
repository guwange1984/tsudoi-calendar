-- つどいカレンダー: お題募集（お題を決めて推しカードを募り、投票で1本を選ぶ）
-- 0013 のあとに、SQL Editor で実行します。
--
-- 流れ：お題を発表 → 締め切りまで候補（推しカード）を募集 → 投票（1人◯票まで）→ 企画担当が決定
-- ・候補は推しカードとして箱にも残る（選ばれなかったものは「まだ」のまま）
-- ・誰が何に投票したかは本人にしか見えない。票数は投票の締め切り後（または決定後）に公開
-- ・同票や候補が少ないときは、企画担当（お題を作った人）か管理者が決める

create table public.card_themes (
  id uuid primary key default gen_random_uuid(),
  circle_id uuid not null references public.circles(id) on delete cascade,
  created_by uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 60),
  description text not null default '' check (char_length(description) <= 500),
  screening_date date,
  submit_until timestamptz not null,
  vote_until timestamptz not null,
  votes_per_person int not null default 2 check (votes_per_person between 1 and 5),
  decided_card_id uuid references public.movie_cards(id) on delete set null,
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  check (vote_until > submit_until)
);
create index card_themes_circle on public.card_themes (circle_id, created_at desc);
alter table public.card_themes enable row level security;
create policy card_themes_select on public.card_themes for select using (public.is_member(circle_id));
create policy card_themes_insert on public.card_themes for insert
  with check (created_by = auth.uid() and public.is_member(circle_id));
create policy card_themes_update on public.card_themes for update
  using (created_by = auth.uid() or public.is_admin(circle_id)) with check (public.is_member(circle_id));
create policy card_themes_delete on public.card_themes for delete
  using (created_by = auth.uid() or public.is_admin(circle_id));
grant select, insert, update, delete on public.card_themes to authenticated;

-- 候補（お題 × 推しカード）
create table public.theme_entries (
  theme_id uuid not null references public.card_themes(id) on delete cascade,
  card_id uuid not null references public.movie_cards(id) on delete cascade,
  added_by uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (theme_id, card_id)
);
alter table public.theme_entries enable row level security;
create policy theme_entries_select on public.theme_entries for select
  using (exists (select 1 from card_themes t where t.id = theme_id and public.is_member(t.circle_id)));
create policy theme_entries_insert on public.theme_entries for insert
  with check (added_by = auth.uid() and exists (select 1 from card_themes t where t.id = theme_id and public.is_member(t.circle_id)));
create policy theme_entries_delete on public.theme_entries for delete
  using (added_by = auth.uid() or exists (select 1 from card_themes t where t.id = theme_id and (t.created_by = auth.uid() or public.is_admin(t.circle_id))));
grant select, insert, delete on public.theme_entries to authenticated;

-- 候補を出せるのは募集期間中だけ（企画担当・管理者はいつでも足せる）。同じサークルのカードだけ
create or replace function public.check_theme_entry()
returns trigger language plpgsql security definer set search_path = public as $$
declare t card_themes;
begin
  select * into t from card_themes where id = new.theme_id;
  if not exists (select 1 from movie_cards where id = new.card_id and circle_id = t.circle_id) then
    raise exception 'このサークルの推しカードだけを候補にできます';
  end if;
  if t.decided_card_id is not null then raise exception 'このお題はもう決まっています'; end if;
  if now() >= t.submit_until and not (t.created_by = auth.uid() or is_admin(t.circle_id)) then
    raise exception '候補の募集は締め切られました';
  end if;
  return new;
end $$;
create trigger theme_entries_check before insert on public.theme_entries
  for each row execute function public.check_theme_entry();

-- 投票（本人の分だけ見える）
create table public.theme_votes (
  theme_id uuid not null references public.card_themes(id) on delete cascade,
  card_id uuid not null references public.movie_cards(id) on delete cascade,
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (theme_id, card_id, user_id)
);
alter table public.theme_votes enable row level security;
create policy theme_votes_select on public.theme_votes for select using (user_id = auth.uid());
create policy theme_votes_insert on public.theme_votes for insert
  with check (user_id = auth.uid() and exists (select 1 from card_themes t where t.id = theme_id and public.is_member(t.circle_id)));
create policy theme_votes_delete on public.theme_votes for delete using (user_id = auth.uid());
grant select, insert, delete on public.theme_votes to authenticated;

create or replace function public.check_theme_vote()
returns trigger language plpgsql security definer set search_path = public as $$
declare t card_themes;
begin
  if tg_op = 'DELETE' then
    -- お題やカードを消したときの連鎖削除は止めない
    if pg_trigger_depth() > 1 then return old; end if;
    select * into t from card_themes where id = old.theme_id;
  else
    select * into t from card_themes where id = new.theme_id;
  end if;
  if t.decided_card_id is not null or now() >= t.vote_until then raise exception '投票は締め切られました'; end if;
  if now() < t.submit_until then raise exception '投票は候補の募集が終わってから始まります'; end if;
  if tg_op = 'INSERT' then
    if not exists (select 1 from theme_entries where theme_id = new.theme_id and card_id = new.card_id) then
      raise exception 'この作品は候補に入っていません';
    end if;
    if (select count(*) from theme_votes where theme_id = new.theme_id and user_id = new.user_id) >= t.votes_per_person then
      raise exception '投票できるのは1人%票までです', t.votes_per_person;
    end if;
    return new;
  end if;
  return old;
end $$;
create trigger theme_votes_check before insert or delete on public.theme_votes
  for each row execute function public.check_theme_vote();

-- 投票した人数（誰かは出さない）と、締め切り後の票数
create or replace function public.theme_results(p_theme uuid)
returns table (card_id uuid, votes int) language sql stable security definer set search_path = public as $$
  select v.card_id, count(*)::int
  from theme_votes v join card_themes t on t.id = v.theme_id
  where v.theme_id = p_theme and is_member(t.circle_id)
    and (now() >= t.vote_until or t.decided_card_id is not null)
  group by v.card_id;
$$;
grant execute on function public.theme_results(uuid) to authenticated;

create or replace function public.theme_voters(p_theme uuid)
returns int language sql stable security definer set search_path = public as $$
  select count(distinct v.user_id)::int
  from theme_votes v join card_themes t on t.id = v.theme_id
  where v.theme_id = p_theme and is_member(t.circle_id);
$$;
grant execute on function public.theme_voters(uuid) to authenticated;

-- 決めるときは候補の中から。決めた時刻も残す
create or replace function public.check_theme_decide()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.decided_card_id is distinct from old.decided_card_id then
    if new.decided_card_id is not null
       and not exists (select 1 from theme_entries where theme_id = new.id and card_id = new.decided_card_id) then
      raise exception '候補の中から選んでください';
    end if;
    new.decided_at := case when new.decided_card_id is null then null else now() end;
  end if;
  return new;
end $$;
create trigger card_themes_decide before update on public.card_themes
  for each row execute function public.check_theme_decide();

-- Discordへのお知らせ（「日程調整・投票の開始を知らせる」がオンのサークル）
create or replace function public.on_theme_changed()
returns trigger language plpgsql security definer set search_path = public as $$
declare c circles;
begin
  select * into c from circles where id = new.circle_id;
  if not c.notify_new_poll then return new; end if;
  if tg_op = 'INSERT' then
    perform queue_notification(new.circle_id,
      '🎞 お題「' || new.title || '」で作品を募集します！' || E'\n'
      || '候補の締め切り：' || jp_date((new.submit_until at time zone 'Asia/Tokyo')::date) || ' ' || to_char(new.submit_until at time zone 'Asia/Tokyo', 'HH24:MI')
      || '／投票の締め切り：' || jp_date((new.vote_until at time zone 'Asia/Tokyo')::date) || ' ' || to_char(new.vote_until at time zone 'Asia/Tokyo', 'HH24:MI')
      || case when new.description <> '' then E'\n' || new.description else '' end);
  elsif new.decided_card_id is not null and old.decided_card_id is distinct from new.decided_card_id then
    perform queue_notification(new.circle_id,
      '🎬 お題「' || new.title || '」の上映作品は「' || (select title from movie_cards where id = new.decided_card_id) || '」に決まりました！'
      || case when new.screening_date is not null then '（上映：' || jp_date(new.screening_date) || '）' else '' end,
      'theme-decided:' || new.id || ':' || new.decided_card_id);
  end if;
  return new;
end $$;
create trigger card_themes_notify after insert or update of decided_card_id on public.card_themes
  for each row execute function public.on_theme_changed();
