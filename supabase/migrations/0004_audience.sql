-- つどいカレンダー: 見せる範囲（全員・個人・グループ）と時間帯
-- 0001〜0003 のあとに、SQL Editor で実行します。
--
-- ・グループ：サークルの中に作る。非公開（作った人とメンバーだけが見える）か公開（サークル全員が使える）
-- ・日程調整と予定に「見せる相手」を付けられる。audience_all = true ならサークル全員（これまでどおり）
-- ・見せる相手を絞った日程調整・予定は、Discordのチャンネルには流さない（相手以外にも見えてしまうため）
-- ・日程調整の候補は「時間帯（6区分）＋任意の細かい時刻」で持つ

-------------------------------------------------------------------------------
-- 時間帯（6区分）。6 は「翌1–3時」で、候補では前日の夜として扱う
-------------------------------------------------------------------------------
create or replace function public.slot_start(s smallint)
returns time language sql immutable as $$
  select (array[time '09:00', time '13:00', time '16:00', time '19:00', time '22:00', time '01:00'])[s];
$$;

create or replace function public.slot_end(s smallint)
returns time language sql immutable as $$
  select (array[time '12:00', time '15:00', time '18:00', time '21:00', time '24:00', time '03:00'])[s];
$$;

-- 細かい時刻が時間帯の中に収まっているか
create or replace function public.slot_time_ok(s smallint, st time, en time)
returns boolean language sql immutable as $$
  select s is null
      or (st is null and en is null)
      or (st is not null and st >= slot_start(s) and st < slot_end(s)
          and (en is null or (en > st and en <= slot_end(s))));
$$;

alter table public.poll_options
  add column slot smallint check (slot between 1 and 6),
  add column end_time time;
alter table public.poll_options
  add constraint poll_options_slot_time check (slot_time_ok(slot, start_time, end_time));

alter table public.events add column slot smallint check (slot between 1 and 6);
alter table public.events add column audience_all boolean not null default true;
alter table public.polls  add column audience_all boolean not null default true;

-------------------------------------------------------------------------------
-- グループ
-------------------------------------------------------------------------------
create table public.circle_groups (
  id uuid primary key default gen_random_uuid(),
  circle_id uuid not null references public.circles(id) on delete cascade,
  owner_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 24),
  is_public boolean not null default false,
  created_at timestamptz not null default now()
);
create index on public.circle_groups (circle_id);

create table public.circle_group_members (
  group_id uuid not null references public.circle_groups(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  primary key (group_id, user_id)
);
create index on public.circle_group_members (user_id);

-------------------------------------------------------------------------------
-- 見せる相手（audience_all = false のときだけ使う）
-------------------------------------------------------------------------------
create table public.poll_audience (
  id uuid primary key default gen_random_uuid(),
  poll_id uuid not null references public.polls(id) on delete cascade,
  user_id uuid references public.profiles(id) on delete cascade,
  group_id uuid references public.circle_groups(id) on delete cascade,
  check ((user_id is null) <> (group_id is null))
);
create unique index on public.poll_audience (poll_id, user_id) where user_id is not null;
create unique index on public.poll_audience (poll_id, group_id) where group_id is not null;

create table public.event_audience (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  user_id uuid references public.profiles(id) on delete cascade,
  group_id uuid references public.circle_groups(id) on delete cascade,
  check ((user_id is null) <> (group_id is null))
);
create unique index on public.event_audience (event_id, user_id) where user_id is not null;
create unique index on public.event_audience (event_id, group_id) where group_id is not null;

-------------------------------------------------------------------------------
-- 判定用の関数
-------------------------------------------------------------------------------
create or replace function public.is_member_as(cid uuid, uid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from circle_members where circle_id = cid and user_id = uid);
$$;

create or replace function public.in_group(gid uuid, uid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from circle_group_members where group_id = gid and user_id = uid);
$$;

create or replace function public.group_circle(gid uuid)
returns uuid language sql stable security definer set search_path = public as $$
  select circle_id from circle_groups where id = gid;
$$;

create or replace function public.can_see_group(gid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from circle_groups g where g.id = gid and is_member(g.circle_id)
    and (g.owner_id = auth.uid() or g.is_public or in_group(g.id, auth.uid())));
$$;

create or replace function public.can_manage_group(gid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from circle_groups g where g.id = gid and g.owner_id = auth.uid() and is_member(g.circle_id));
$$;

-- 「見せる相手」に名前（またはその人が入っているグループ）があるか
create or replace function public.poll_listed(pid uuid, uid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from poll_audience a where a.poll_id = pid
    and (a.user_id = uid or (a.group_id is not null and in_group(a.group_id, uid))));
$$;

create or replace function public.event_listed(eid uuid, uid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from event_audience a where a.event_id = eid
    and (a.user_id = uid or (a.group_id is not null and in_group(a.group_id, uid))));
$$;

create or replace function public.can_see_poll_as(pid uuid, uid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from polls p where p.id = pid and is_member_as(p.circle_id, uid)
    and (p.audience_all or p.created_by = uid or poll_listed(p.id, uid)));
$$;

create or replace function public.can_see_event_as(eid uuid, uid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from events e where e.id = eid and is_member_as(e.circle_id, uid)
    and (e.audience_all or e.created_by = uid or event_listed(e.id, uid)));
$$;

create or replace function public.can_see_poll(pid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select can_see_poll_as(pid, auth.uid());
$$;

create or replace function public.can_see_event(eid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select can_see_event_as(eid, auth.uid());
$$;

-- 管理できるのは「見られる人のうち、作成者か管理者」
create or replace function public.can_manage_event(eid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from events e where e.id = eid and can_see_event(e.id)
    and (e.created_by = auth.uid() or public.is_admin(e.circle_id)));
$$;

create or replace function public.can_manage_poll(pid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from polls p where p.id = pid and can_see_poll(p.id)
    and (p.created_by = auth.uid() or public.is_admin(p.circle_id)));
$$;

-- 見せる相手に入れてよいか（同じサークルの人・自分に見えるグループだけ）
create or replace function public.audience_target_ok(cid uuid, uid uuid, gid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select case
    when uid is not null then is_member_as(cid, uid)
    when gid is not null then group_circle(gid) = cid and can_see_group(gid)
    else false end;
$$;

-- 画面（ログイン中の本人）から使う版：本人について、または自分が管理するものについてだけ答える
create or replace function public.in_my_group(gid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select in_group(gid, auth.uid());
$$;

create or replace function public.poll_listed_me(pid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select poll_listed(pid, auth.uid());
$$;

create or replace function public.event_listed_me(eid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select event_listed(eid, auth.uid());
$$;

create or replace function public.group_member_ok(gid uuid, uid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select can_manage_group(gid) and is_member_as(group_circle(gid), uid);
$$;

create or replace function public.poll_audience_ok(pid uuid, uid uuid, gid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select can_manage_poll(pid) and audience_target_ok(poll_circle(pid), uid, gid);
$$;

create or replace function public.event_audience_ok(eid uuid, uid uuid, gid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select can_manage_event(eid) and audience_target_ok(event_circle(eid), uid, gid);
$$;

-- 限定公開の日程調整・予定ごとの「見せる相手」全員（自分が見られるものだけ）
create or replace function public.my_audiences()
returns table (kind text, target_id uuid, user_id uuid)
language sql stable security definer set search_path = public as $$
  select distinct 'poll'::text, p.id, u.uid
  from polls p
  cross join lateral (
    select p.created_by as uid
    union select a.user_id from poll_audience a where a.poll_id = p.id and a.user_id is not null
    union select gm.user_id from poll_audience a join circle_group_members gm on gm.group_id = a.group_id where a.poll_id = p.id
  ) u
  where not p.audience_all and can_see_poll(p.id) and u.uid is not null and is_member_as(p.circle_id, u.uid)
  union all
  select distinct 'event'::text, e.id, u.uid
  from events e
  cross join lateral (
    select e.created_by as uid
    union select a.user_id from event_audience a where a.event_id = e.id and a.user_id is not null
    union select gm.user_id from event_audience a join circle_group_members gm on gm.group_id = a.group_id where a.event_id = e.id
  ) u
  where not e.audience_all and can_see_event(e.id) and u.uid is not null and is_member_as(e.circle_id, u.uid);
$$;

-------------------------------------------------------------------------------
-- 行単位のアクセス制御：日程調整と予定は「見られる人」だけ
-------------------------------------------------------------------------------
alter table public.circle_groups enable row level security;
alter table public.circle_group_members enable row level security;
alter table public.poll_audience enable row level security;
alter table public.event_audience enable row level security;

drop policy polls_select on public.polls;
drop policy polls_update on public.polls;
drop policy polls_delete on public.polls;
-- 閲覧の条件は行の列で直接書く（作成直後の行を読み返すときは、id で探す関数からはまだ見えないため）
create policy polls_select on public.polls for select
  using (public.is_member(circle_id) and (audience_all or created_by = auth.uid() or public.poll_listed_me(id)));
create policy polls_update on public.polls for update
  using (public.can_see_poll(id) and (created_by = auth.uid() or public.is_admin(circle_id)))
  with check (public.is_member(circle_id));
create policy polls_delete on public.polls for delete
  using (public.can_see_poll(id) and (created_by = auth.uid() or public.is_admin(circle_id)));

drop policy options_select on public.poll_options;
create policy options_select on public.poll_options for select using (public.can_see_poll(poll_id));
drop policy votes_select on public.poll_votes;
create policy votes_select on public.poll_votes for select using (public.can_see_poll(poll_id));

drop policy events_select on public.events;
drop policy events_update on public.events;
drop policy events_delete on public.events;
create policy events_select on public.events for select
  using (public.is_member(circle_id) and (audience_all or created_by = auth.uid() or public.event_listed_me(id)));
create policy events_update on public.events for update
  using (public.can_see_event(id) and (created_by = auth.uid() or public.is_admin(circle_id)))
  with check (public.is_member(circle_id));
create policy events_delete on public.events for delete
  using (public.can_see_event(id) and (created_by = auth.uid() or public.is_admin(circle_id)));

drop policy responses_select on public.event_responses;
create policy responses_select on public.event_responses for select using (public.can_see_event(event_id));

drop policy reactions_select on public.event_reactions;
drop policy reactions_insert on public.event_reactions;
create policy reactions_select on public.event_reactions for select using (public.can_see_event(event_id));
create policy reactions_insert on public.event_reactions for insert
  with check (user_id = auth.uid() and public.can_see_event(event_id));

drop policy comments_select on public.event_comments;
drop policy comments_insert on public.event_comments;
drop policy comments_delete on public.event_comments;
create policy comments_select on public.event_comments for select using (public.can_see_event(event_id));
create policy comments_insert on public.event_comments for insert
  with check (user_id = auth.uid() and public.can_see_event(event_id));
create policy comments_delete on public.event_comments for delete
  using (user_id = auth.uid() or public.can_manage_event(event_id));

drop policy payments_select on public.event_payments;
create policy payments_select on public.event_payments for select using (public.can_see_event(event_id));

-- グループ
create policy groups_select on public.circle_groups for select
  using (public.is_member(circle_id) and (owner_id = auth.uid() or is_public or public.in_my_group(id)));
create policy groups_insert on public.circle_groups for insert
  with check (owner_id = auth.uid() and public.is_member(circle_id));
create policy groups_update on public.circle_groups for update
  using (owner_id = auth.uid()) with check (owner_id = auth.uid() and public.is_member(circle_id));
create policy groups_delete on public.circle_groups for delete using (owner_id = auth.uid());

create policy group_members_select on public.circle_group_members for select using (public.can_see_group(group_id));
create policy group_members_insert on public.circle_group_members for insert
  with check (public.group_member_ok(group_id, user_id));
-- 作った人は外せる。メンバーは自分から抜けられる
create policy group_members_delete on public.circle_group_members for delete
  using (public.can_manage_group(group_id) or user_id = auth.uid());

-- 見せる相手
create policy poll_audience_select on public.poll_audience for select using (public.can_see_poll(poll_id));
create policy poll_audience_insert on public.poll_audience for insert
  with check (public.poll_audience_ok(poll_id, user_id, group_id));
create policy poll_audience_delete on public.poll_audience for delete using (public.can_manage_poll(poll_id));

create policy event_audience_select on public.event_audience for select using (public.can_see_event(event_id));
create policy event_audience_insert on public.event_audience for insert
  with check (public.event_audience_ok(event_id, user_id, group_id));
create policy event_audience_delete on public.event_audience for delete using (public.can_manage_event(event_id));

-------------------------------------------------------------------------------
-- サークルを抜けた・追放された人は、そのサークルのグループからも外す
-------------------------------------------------------------------------------
create or replace function public.on_member_removed()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  delete from circle_group_members gm using circle_groups g
    where gm.group_id = g.id and g.circle_id = old.circle_id and gm.user_id = old.user_id;
  delete from circle_groups where circle_id = old.circle_id and owner_id = old.user_id;
  return old;
end $$;
create trigger circle_members_after_delete after delete on public.circle_members
  for each row execute function public.on_member_removed();

-------------------------------------------------------------------------------
-- 限定公開のものは Discord のチャンネルに流さない（以下は 0001・0002 の関数の置き換え）
-------------------------------------------------------------------------------
create or replace function public.on_event_created()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  c circles;
begin
  select * into c from circles where id = new.circle_id;
  if not c.notify_new_event or new.series_index <> 0 or not new.audience_all then return new; end if;
  if new.series_id is not null then
    perform queue_notification(new.circle_id,
      '📅 新しい予定「' || new.title || '」' || new.repeat_label || '・' || jp_time_range(new.start_time, new.end_time)
      || '（初回 ' || jp_date(new.date) || '）'
      || case when new.place <> '' then E'\n場所：' || new.place else '' end
      || E'\n参加の回答はカレンダーからどうぞ');
  else
    perform queue_notification(new.circle_id,
      '📅 新しい予定「' || new.title || '」' || jp_date(new.date) || ' ' || jp_time_range(new.start_time, new.end_time)
      || case when new.place <> '' then E'\n場所：' || new.place else '' end
      || case when new.capacity is not null then E'\n定員' || new.capacity || '人' else '' end
      || case when new.rsvp_by is not null then '・出欠締め切り ' || jp_date(new.rsvp_by) else '' end
      || E'\n参加の回答はカレンダーからどうぞ');
  end if;
  return new;
end $$;

create or replace function public.on_poll_created()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.audience_all and (select notify_new_poll from circles where id = new.circle_id) then
    perform queue_notification(new.circle_id,
      '🗳 ' || case new.kind when 'date' then '日程調整' else '投票' end || '「' || new.title || '」が始まりました'
      || case when new.deadline is not null
           then '。締め切りは' || jp_date((new.deadline at time zone 'Asia/Tokyo')::date) || ' '
                || to_char(new.deadline at time zone 'Asia/Tokyo', 'HH24:MI') || 'です'
           else '' end);
  end if;
  return new;
end $$;

create or replace function public.promote_waitlist(p_event uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  e events;
  nxt uuid;
begin
  select * into e from events where id = p_event for update;
  loop
    exit when e.capacity is not null
      and (select count(*) from event_responses where event_id = p_event and status = 'yes') >= e.capacity;
    select user_id into nxt from event_responses where event_id = p_event and status = 'wait'
      order by updated_at asc limit 1;
    exit when nxt is null;
    update event_responses set status = 'yes', updated_at = now() where event_id = p_event and user_id = nxt;
    if e.audience_all then
      perform queue_notification(e.circle_id,
        '🎟 「' || e.title || '」（' || jp_date(e.date) || '）に空きが出たので、@' || first_name(nxt)
        || ' さんがキャンセル待ちから参加に繰り上がりました');
    end if;
  end loop;
end $$;
revoke execute on function public.promote_waitlist(uuid) from public, anon, authenticated;

create or replace function public.set_rsvp(p_event uuid, p_status text)
returns text language plpgsql security definer set search_path = public as $$
declare
  e events;
  cur text;
  result text;
begin
  select * into e from events where id = p_event for update;
  if not found or not can_see_event(p_event) then raise exception 'この予定は見られません'; end if;
  if e.rsvp_by is not null and (now() at time zone 'Asia/Tokyo')::date > e.rsvp_by and not can_manage_event(p_event) then
    raise exception '出欠の締め切りを過ぎています';
  end if;
  if p_status is not null and p_status not in ('yes','maybe','no') then raise exception '回答が正しくありません'; end if;
  select status into cur from event_responses where event_id = p_event and user_id = auth.uid();

  if p_status is null then
    delete from event_responses where event_id = p_event and user_id = auth.uid();
    result := null;
  elsif p_status = 'yes' and cur = 'yes' then
    result := 'yes';
  elsif p_status = 'yes' and e.capacity is not null
        and (select count(*) from event_responses where event_id = p_event and status = 'yes') >= e.capacity then
    if cur = 'wait' then
      result := 'wait';
    else
      insert into event_responses (event_id, user_id, status) values (p_event, auth.uid(), 'wait')
      on conflict (event_id, user_id) do update set status = 'wait', updated_at = now();
      result := 'wait';
    end if;
  else
    insert into event_responses (event_id, user_id, status) values (p_event, auth.uid(), p_status)
    on conflict (event_id, user_id) do update set status = excluded.status, updated_at = now();
    result := p_status;
  end if;

  if cur = 'yes' and coalesce(result, '') <> 'yes' then
    perform promote_waitlist(p_event);
  end if;
  return result;
end $$;

create or replace function public.vote_date(p_option uuid, p_value text)
returns void language plpgsql security definer set search_path = public as $$
declare
  pid uuid;
begin
  select poll_id into pid from poll_options where id = p_option;
  if pid is null or not can_see_poll(pid) then raise exception 'この日程調整は見られません'; end if;
  if not poll_open(pid) then raise exception '回答は締め切られています'; end if;
  if (select kind from polls where id = pid) <> 'date' then raise exception '種類が違います'; end if;
  if p_value is null then
    delete from poll_votes where option_id = p_option and user_id = auth.uid();
  elsif p_value in ('o','t','x') then
    insert into poll_votes (poll_id, option_id, user_id, value) values (pid, p_option, auth.uid(), p_value)
    on conflict (option_id, user_id) do update set value = excluded.value;
  else
    raise exception '回答が正しくありません';
  end if;
end $$;

create or replace function public.vote_choice(p_option uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  p polls;
begin
  select pl.* into p from polls pl join poll_options o on o.poll_id = pl.id where o.id = p_option;
  if p.id is null or not can_see_poll(p.id) then raise exception 'この投票は見られません'; end if;
  if not poll_open(p.id) then raise exception '投票は締め切られています'; end if;
  if p.kind <> 'choice' then raise exception '種類が違います'; end if;
  if exists (select 1 from poll_votes where option_id = p_option and user_id = auth.uid()) then
    delete from poll_votes where option_id = p_option and user_id = auth.uid();
  else
    if not p.multi then
      delete from poll_votes where poll_id = p.id and user_id = auth.uid();
    end if;
    insert into poll_votes (poll_id, option_id, user_id, value) values (p.id, p_option, auth.uid(), 'pick');
  end if;
end $$;

-- 決まった予定は、日程調整の「見せる相手」と時間帯を引き継ぐ
create or replace function public.decide_poll(p_poll uuid, p_option uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  p polls;
  o poll_options;
  eid uuid;
  t text;
  d date;
  st time;
  en time;
begin
  select * into p from polls where id = p_poll for update;
  if not can_manage_poll(p_poll) then raise exception '作成者か管理者だけが決定できます'; end if;
  if p.kind <> 'date' or p.decided_option_id is not null then raise exception 'この日程調整は決定できません'; end if;
  select * into o from poll_options where id = p_option and poll_id = p_poll;
  if not found then raise exception '候補日が見つかりません'; end if;
  t := coalesce(nullif(regexp_replace(p.title, 'の?日程調整$', ''), ''), p.title);
  -- 「翌1–3時」は実際には次の日の1時から
  d := case when o.slot = 6 then o.date + 1 else o.date end;
  st := coalesce(o.start_time, case when o.slot is not null then slot_start(o.slot) end);
  en := case when o.start_time is not null then o.end_time
             when o.slot is not null then slot_end(o.slot) end;
  insert into events (circle_id, type, title, date, start_time, end_time, slot, description, created_by, audience_all)
    values (p.circle_id, 'event', t, d, st, en, o.slot, p.description, auth.uid(), p.audience_all)
    returning id into eid;
  insert into event_audience (event_id, user_id, group_id)
    select eid, a.user_id, a.group_id from poll_audience a where a.poll_id = p_poll;
  if not p.audience_all and p.created_by is not null and p.created_by <> auth.uid() then
    insert into event_audience (event_id, user_id) values (eid, p.created_by) on conflict do nothing;
  end if;
  -- ○→参加、△→未定、×→不参加
  insert into event_responses (event_id, user_id, status)
    select eid, v.user_id, case v.value when 'o' then 'yes' when 't' then 'maybe' else 'no' end
    from poll_votes v where v.option_id = p_option
  on conflict (event_id, user_id) do update set status = excluded.status;
  update polls set decided_option_id = p_option, decided_event_id = eid where id = p_poll;
  if p.audience_all then
    perform queue_notification(p.circle_id,
      '✅「' || t || '」は ' || jp_date(d) || coalesce(' ' || to_char(st, 'HH24:MI'), '')
      || ' に決まりました！カレンダーに追加したので、出欠を回答してください');
  end if;
  return eid;
end $$;

-- 外部カレンダー：今も見られる予定だけ
create or replace function public.calendar_feed(p_token text)
returns table (uid text, title text, date date, start_time time, end_time time, place text, description text, circle_name text)
language plpgsql stable security definer set search_path = public as $$
declare
  f calendar_feeds;
begin
  select * into f from calendar_feeds where token = p_token;
  if not found then return; end if;
  return query
    select e.id::text, e.title, e.date, e.start_time, e.end_time, e.place, e.description, c.name
    from events e
    join circles c on c.id = e.circle_id
    join event_responses r on r.event_id = e.id and r.user_id = f.user_id
    where can_see_event_as(e.id, f.user_id)
      and (r.status = 'yes' or (f.include_maybe and r.status in ('maybe','wait')))
    union all
    select pe.id::text, pe.title, pe.date, pe.start_time, pe.end_time, '', pe.memo, null
    from personal_events pe
    where f.include_personal and pe.user_id = f.user_id;
end $$;

-- リマインドも、サークル全員に見せているものだけ
create or replace function public.generate_reminders()
returns void language plpgsql security definer set search_path = public as $$
declare
  jst timestamp := now() at time zone 'Asia/Tokyo';
  today date := (now() at time zone 'Asia/Tokyo')::date;
  r record;
  who text;
begin
  if jst::time >= time '20:00' then
    for r in
      select e.* from events e join circles c on c.id = e.circle_id
      where c.notify_day_before and e.audience_all and e.date = today + 1
    loop
      perform queue_notification(r.circle_id,
        '⏰ 明日は「' || r.title || '」です（' || jp_time_range(r.start_time, r.end_time)
        || case when r.place <> '' then '・' || r.place else '' end || '）。参加 '
        || (select count(*) from event_responses x where x.event_id = r.id and x.status = 'yes') || '人'
        || case when r.capacity is not null then '／定員' || r.capacity || '人' else '' end,
        'day:' || r.id);
    end loop;
  end if;

  for r in
    select e.* from events e join circles c on c.id = e.circle_id
    where c.notify_hour_before and e.audience_all and e.start_time is not null
      and (e.date + e.start_time) > jst and (e.date + e.start_time) <= jst + interval '60 minutes'
  loop
    perform queue_notification(r.circle_id,
      '⏰ まもなく「' || r.title || '」が始まります（' || to_char(r.start_time, 'HH24:MI') || '〜'
      || case when r.place <> '' then '・' || r.place else '' end || '）',
      'hour:' || r.id);
  end loop;

  if jst::time >= time '20:00' then
    for r in
      select e.* from events e join circles c on c.id = e.circle_id
      where c.notify_nudge and e.audience_all and e.rsvp_by = today + 1
    loop
      select string_agg('@' || first_name(m.user_id), ' ') into who
      from circle_members m
      where m.circle_id = r.circle_id
        and not exists (select 1 from event_responses x where x.event_id = r.id and x.user_id = m.user_id);
      if who is not null then
        perform queue_notification(r.circle_id, '🙋「' || r.title || '」の出欠締め切りは明日です。まだの人：' || who, 'nudge-e:' || r.id);
      end if;
    end loop;
  end if;

  for r in
    select p.* from polls p join circles c on c.id = p.circle_id
    where c.notify_nudge and p.audience_all and p.deadline is not null and not p.closed and p.decided_option_id is null
      and p.deadline > now() and p.deadline <= now() + interval '24 hours'
  loop
    select string_agg('@' || first_name(m.user_id), ' ') into who
    from circle_members m
    where m.circle_id = r.circle_id
      and not exists (select 1 from poll_votes v where v.poll_id = r.id and v.user_id = m.user_id);
    if who is not null then
      perform queue_notification(r.circle_id,
        '🙋「' || r.title || '」の回答締め切りが近づいています（' || jp_date((r.deadline at time zone 'Asia/Tokyo')::date)
        || ' ' || to_char(r.deadline at time zone 'Asia/Tokyo', 'HH24:MI') || 'まで）。まだの人：' || who,
        'nudge-p:' || r.id);
    end if;
  end loop;
end $$;
revoke execute on function public.generate_reminders() from public, anon, authenticated;

-------------------------------------------------------------------------------
-- 使ってよい操作（0003 と同じ考え方で、必要な分だけ）
-------------------------------------------------------------------------------
grant select, insert, update, delete on public.circle_groups        to authenticated;
grant select, insert, delete         on public.circle_group_members to authenticated;
grant select, insert, delete         on public.poll_audience        to authenticated;
grant select, insert, delete         on public.event_audience       to authenticated;

grant execute on function
  public.slot_start(smallint), public.slot_end(smallint), public.slot_time_ok(smallint, time, time),
  public.group_circle(uuid), public.can_see_group(uuid), public.can_manage_group(uuid),
  public.can_see_poll(uuid), public.can_see_event(uuid),
  public.in_my_group(uuid), public.poll_listed_me(uuid), public.event_listed_me(uuid),
  public.group_member_ok(uuid, uuid), public.poll_audience_ok(uuid, uuid, uuid), public.event_audience_ok(uuid, uuid, uuid),
  public.my_audiences()
to authenticated;

-- 他人の名前で「見られるか」を調べられないように、_as 版は内部用にする
revoke execute on function
  public.can_see_poll_as(uuid, uuid), public.can_see_event_as(uuid, uuid),
  public.is_member_as(uuid, uuid), public.in_group(uuid, uuid),
  public.poll_listed(uuid, uuid), public.event_listed(uuid, uuid),
  public.audience_target_ok(uuid, uuid, uuid)
from public, anon, authenticated;
