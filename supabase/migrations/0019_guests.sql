-- つどいカレンダー: グループだけに招待する「ゲスト」
-- 0018 のあとに、SQL Editor で実行します。
--
-- ・グループの招待リンクから入った人は、そのサークルの「ゲスト」になる
-- ・ゲストに見えるのは、自分（または自分のグループ）に向けた予定・日程調整・投票だけ。
--   「サークルのみんな」向けのもの、推しカード、お題募集、お知らせの記録は見えない
-- ・ゲストに見える名前は、同じグループの人だけ。ゲストは答えるだけで、予定や日程調整は作れない
-- ・ゲストを普通のメンバーにするボタンは作らない（普通の招待リンクから入り直すとメンバーになる）
-- ・Discordのお知らせでは、ゲストの名前に「（ゲスト）」を付ける。声かけの対象にゲストは入れない

-------------------------------------------------------------------------------
-- 役割に「guest」を足す
-------------------------------------------------------------------------------
alter table public.circle_members drop constraint if exists circle_members_role_check;
alter table public.circle_members add constraint circle_members_role_check check (role in ('admin', 'member', 'guest'));

-------------------------------------------------------------------------------
-- 「メンバー」はゲストを含まない。ゲストかどうかは別に調べる
-------------------------------------------------------------------------------
create or replace function public.is_member(cid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from circle_members where circle_id = cid and user_id = auth.uid() and role <> 'guest');
$$;
create or replace function public.is_member_as(cid uuid, uid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from circle_members where circle_id = cid and user_id = uid and role <> 'guest');
$$;
create or replace function public.is_guest_as(cid uuid, uid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from circle_members where circle_id = cid and user_id = uid and role = 'guest');
$$;
create or replace function public.is_guest(cid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select is_guest_as(cid, auth.uid());
$$;
-- 同じサークルの中で、同じグループに入っているか
create or replace function public.shares_group(cid uuid, a uuid, b uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from circle_group_members x
    join circle_group_members y on y.group_id = x.group_id
    join circle_groups g on g.id = x.group_id
    where g.circle_id = cid and x.user_id = a and y.user_id = b);
$$;
grant execute on function public.is_guest(uuid), public.is_guest_as(uuid, uuid), public.shares_group(uuid, uuid, uuid) to authenticated;

-- 名前（プロフィール）が見える相手：メンバーは同じサークルの全員、ゲストは同じグループの人だけ
create or replace function public.shares_circle(other uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select other = auth.uid() or exists (
    select 1 from circle_members a join circle_members b on a.circle_id = b.circle_id
    where a.user_id = auth.uid() and b.user_id = other
      and (a.role <> 'guest' or shares_group(a.circle_id, auth.uid(), other)));
$$;

-- 予定・日程調整が見えるか：ゲストは自分（自分のグループ）に向けたものだけ
create or replace function public.can_see_poll_as(pid uuid, uid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from polls p where p.id = pid and (
    (is_member_as(p.circle_id, uid) and (p.audience_all or p.created_by = uid or poll_listed(p.id, uid)))
    or (is_guest_as(p.circle_id, uid) and poll_listed(p.id, uid))));
$$;
create or replace function public.can_see_event_as(eid uuid, uid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from events e where e.id = eid and (
    (is_member_as(e.circle_id, uid) and (e.audience_all or e.created_by = uid or event_listed(e.id, uid)))
    or (is_guest_as(e.circle_id, uid) and event_listed(e.id, uid))));
$$;
create or replace function public.can_see_group(gid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from circle_groups g where g.id = gid and (
    (is_member(g.circle_id) and (g.owner_id = auth.uid() or g.is_public or in_group(g.id, auth.uid())))
    or (is_guest(g.circle_id) and in_group(g.id, auth.uid()))));
$$;

-------------------------------------------------------------------------------
-- 見える範囲（表ごとの決まり）
-------------------------------------------------------------------------------
drop policy if exists circles_select on public.circles;
create policy circles_select on public.circles for select using (public.is_member(id) or public.is_guest(id));

drop policy if exists members_select on public.circle_members;
create policy members_select on public.circle_members for select
  using (user_id = auth.uid() or public.is_member(circle_id)
         or (public.is_guest(circle_id) and public.shares_group(circle_id, auth.uid(), user_id)));

drop policy if exists members_leave on public.circle_members;
create policy members_leave on public.circle_members for delete using (user_id = auth.uid() and role in ('member', 'guest'));

drop policy if exists polls_select on public.polls;
create policy polls_select on public.polls for select
  using ((public.is_member(circle_id) and (audience_all or created_by = auth.uid() or public.poll_listed_me(id)))
         or (public.is_guest(circle_id) and public.poll_listed_me(id)));

drop policy if exists events_select on public.events;
create policy events_select on public.events for select
  using ((public.is_member(circle_id) and (audience_all or created_by = auth.uid() or public.event_listed_me(id)))
         or (public.is_guest(circle_id) and public.event_listed_me(id)));

drop policy if exists groups_select on public.circle_groups;
create policy groups_select on public.circle_groups for select
  using ((public.is_member(circle_id) and (owner_id = auth.uid() or is_public or public.in_my_group(id)))
         or (public.is_guest(circle_id) and public.in_my_group(id)));

-------------------------------------------------------------------------------
-- 普通の招待リンク：ゲストが入り直したら、普通のメンバーになる
-------------------------------------------------------------------------------
create or replace function public.join_circle(p_code text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  s circle_secrets;
  cur text;
begin
  if auth.uid() is null then raise exception 'ログインしてください'; end if;
  select * into s from circle_secrets where invite_code = upper(trim(p_code)) for update;
  if not found then raise exception 'この招待コードは見つかりません'; end if;
  select role into cur from circle_members where circle_id = s.circle_id and user_id = auth.uid();
  if cur is not null and cur <> 'guest' then return s.circle_id; end if;
  if s.invite_expires_at is not null and s.invite_expires_at < now() then
    raise exception 'この招待リンクは有効期限が切れています';
  end if;
  if s.invite_max_uses > 0 and s.invite_uses >= s.invite_max_uses then
    raise exception 'この招待リンクは使える回数の上限に達しています';
  end if;
  if cur = 'guest' then
    update circle_members set role = 'member' where circle_id = s.circle_id and user_id = auth.uid();
  else
    insert into circle_members (circle_id, user_id, role) values (s.circle_id, auth.uid(), 'member');
  end if;
  update circle_secrets set invite_uses = invite_uses + 1 where circle_id = s.circle_id;
  return s.circle_id;
end $$;

-- 役割の変更：ゲストは対象にしない（普通のメンバーにするボタンは作らない）
create or replace function public.set_member_role(p_circle uuid, p_user uuid, p_role text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_admin(p_circle) then raise exception '管理者だけが操作できます'; end if;
  if p_user = auth.uid() then raise exception '自分の役割は変えられません'; end if;
  if p_role not in ('admin','member') then raise exception '役割が正しくありません'; end if;
  if exists (select 1 from circle_members where circle_id = p_circle and user_id = p_user and role = 'guest') then
    raise exception 'ゲストの役割は変えられません';
  end if;
  update circle_members set role = p_role where circle_id = p_circle and user_id = p_user;
end $$;

-------------------------------------------------------------------------------
-- グループの招待リンク
-------------------------------------------------------------------------------
create table if not exists public.group_invites (
  group_id uuid primary key references public.circle_groups(id) on delete cascade,
  code text not null unique,
  created_by uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  uses int not null default 0
);
alter table public.group_invites enable row level security;
revoke all on public.group_invites from anon, authenticated;

-- 招待リンクを作れるのは、グループを作った人とサークルの管理者（どちらもメンバー）
create or replace function public.can_invite_group(gid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from circle_groups g where g.id = gid and is_member(g.circle_id)
    and (g.owner_id = auth.uid() or is_admin(g.circle_id)));
$$;
grant execute on function public.can_invite_group(uuid) to authenticated;

-- 招待コードを受け取る（なければ作る。p_regen なら作り直して、古いリンクは使えなくする）
create or replace function public.group_invite_code(p_group uuid, p_regen boolean default false)
returns text language plpgsql security definer set search_path = public as $$
declare c text;
begin
  if not can_invite_group(p_group) then raise exception 'このグループの招待リンクは作れません'; end if;
  select code into c from group_invites where group_id = p_group;
  if c is null or p_regen then
    loop
      c := 'G' || new_invite_code();
      exit when not exists (select 1 from group_invites where code = c);
    end loop;
    insert into group_invites (group_id, code, created_by) values (p_group, c, auth.uid())
    on conflict (group_id) do update set code = excluded.code, created_by = excluded.created_by, created_at = now(), uses = 0;
  end if;
  return c;
end $$;
grant execute on function public.group_invite_code(uuid, boolean) to authenticated;

-- 招待画面に出す内容（ログイン前でも見られる。グループ名とサークル名だけ）
create or replace function public.group_invite_info(p_code text)
returns table (circle_id uuid, circle_name text, color int, group_id uuid, group_name text, group_size int, my_role text)
language sql stable security definer set search_path = public as $$
  select c.id, c.name, c.color, g.id, g.name,
         (select count(*)::int from circle_group_members m where m.group_id = g.id),
         (select role from circle_members cm where cm.circle_id = c.id and cm.user_id = auth.uid())
  from group_invites i join circle_groups g on g.id = i.group_id join circles c on c.id = g.circle_id
  where i.code = upper(trim(p_code));
$$;
grant execute on function public.group_invite_info(text) to anon, authenticated;

-- グループの招待リンクから入る：サークルにいなければゲストとして入り、グループに加わる
create or replace function public.join_group(p_code text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  i group_invites;
  cid uuid;
begin
  if auth.uid() is null then raise exception 'ログインしてください'; end if;
  select * into i from group_invites where code = upper(trim(p_code)) for update;
  if not found then raise exception 'この招待リンクは使えません（新しくなった可能性があります）'; end if;
  select g.circle_id into cid from circle_groups g where g.id = i.group_id;
  if not exists (select 1 from circle_members where circle_id = cid and user_id = auth.uid()) then
    insert into circle_members (circle_id, user_id, role) values (cid, auth.uid(), 'guest');
  end if;
  insert into circle_group_members (group_id, user_id) values (i.group_id, auth.uid()) on conflict do nothing;
  update group_invites set uses = uses + 1 where group_id = i.group_id;
  return cid;
end $$;
grant execute on function public.join_group(text) to authenticated;

-------------------------------------------------------------------------------
-- Discordのお知らせ：ゲストの名前に「（ゲスト）」を付ける。声かけにゲストは入れない
-------------------------------------------------------------------------------
create or replace function public.member_label(uid uuid, cid uuid)
returns text language sql stable security definer set search_path = public as $$
  select first_name(uid) || case when is_guest_as(cid, uid) then '（ゲスト）' else '' end;
$$;
revoke execute on function public.member_label(uuid, uuid) from public, anon, authenticated;

create or replace function public.attendee_mentions(eid uuid)
returns text language sql stable security definer set search_path = public as $$
  select string_agg('@' || member_label(r.user_id, e.circle_id), ' ' order by r.updated_at)
  from event_responses r join events e on e.id = r.event_id
  where r.event_id = eid and r.status = 'yes';
$$;
revoke execute on function public.attendee_mentions(uuid) from public, anon, authenticated;

create or replace function public.generate_reminders()
returns void language plpgsql security definer set search_path = public as $$
declare
  jst timestamp := now() at time zone 'Asia/Tokyo';
  today date := (now() at time zone 'Asia/Tokyo')::date;
  r record;
  who text;
  base text;
begin
  for r in
    select e.*, c.notify_week_before, c.notify_3days_before, c.notify_day_before, c.notify_day_of
    from events e join circles c on c.id = e.circle_id
    where e.audience_all and e.date between today and today + 7
  loop
    base := '「' || r.title || '」（' || jp_date(r.date) || ' ' || jp_time_range(r.start_time, r.end_time)
      || case when r.place <> '' then '・' || r.place else '' end || '）。参加 '
      || (select count(*) from event_responses x where x.event_id = r.id and x.status = 'yes') || '人'
      || case when r.capacity is not null then '／定員' || r.capacity || '人' else '' end
      || coalesce(E'\n参加予定：' || attendee_mentions(r.id), '')
      || coalesce(E'\n👉 ' || nullif(app_link('/?event=' || r.id), ''), '');
    -- 1週間前・3日前はお昼の12時、前日は20時、当日は朝8時
    if r.notify_week_before and r.date = today + 7 and jst::time >= time '12:00' then
      perform queue_notification(r.circle_id, '📆 1週間後は' || base, 'w7:' || r.id || ':' || r.date || coalesce(r.start_time::text, ''));
    end if;
    if r.notify_3days_before and r.date = today + 3 and jst::time >= time '12:00' then
      perform queue_notification(r.circle_id, '📆 3日後は' || base, 'd3:' || r.id || ':' || r.date || coalesce(r.start_time::text, ''));
    end if;
    if r.notify_day_before and r.date = today + 1 and jst::time >= time '20:00' then
      perform queue_notification(r.circle_id, '⏰ 明日は' || base, 'day:' || r.id || ':' || r.date || coalesce(r.start_time::text, ''));
    end if;
    if r.notify_day_of and r.date = today and jst::time >= time '08:00'
       and (r.start_time is null or r.start_time > jst::time) then
      perform queue_notification(r.circle_id, '☀️ 今日は' || base, 'd0:' || r.id || ':' || r.date || coalesce(r.start_time::text, ''));
    end if;
  end loop;

  for r in
    select e.* from events e join circles c on c.id = e.circle_id
    where c.notify_hour_before and e.audience_all and e.start_time is not null
      and (e.date + e.start_time) > jst and (e.date + e.start_time) <= jst + interval '60 minutes'
  loop
    perform queue_notification(r.circle_id,
      '⏰ まもなく「' || r.title || '」が始まります（' || to_char(r.start_time, 'HH24:MI') || '〜'
      || case when r.place <> '' then '・' || r.place else '' end || '）'
      || coalesce(E'\n参加予定：' || attendee_mentions(r.id), '')
      || coalesce(E'\n👉 ' || nullif(app_link('/?event=' || r.id), ''), ''),
      'hour:' || r.id || ':' || r.date || coalesce(r.start_time::text, ''));
  end loop;

  if jst::time >= time '20:00' then
    for r in
      select e.* from events e join circles c on c.id = e.circle_id
      where c.notify_nudge and e.audience_all and e.rsvp_by = today + 1
    loop
      select string_agg('@' || first_name(m.user_id), ' ') into who
      from circle_members m
      where m.circle_id = r.circle_id and m.role <> 'guest'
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
    where m.circle_id = r.circle_id and m.role <> 'guest' and not poll_complete(r.id, m.user_id);
    if who is not null then
      perform queue_notification(r.circle_id,
        '🙋「' || r.title || '」の回答締め切りが近づいています（' || jp_date((r.deadline at time zone 'Asia/Tokyo')::date)
        || ' ' || to_char(r.deadline at time zone 'Asia/Tokyo', 'HH24:MI') || 'まで）。まだ答えきっていない人：' || who,
        'nudge-p:' || r.id);
    end if;
  end loop;
end $$;
revoke execute on function public.generate_reminders() from public, anon, authenticated;

create or replace function public.generate_theme_reminders()
returns void language plpgsql security definer set search_path = public as $$
declare
  t record;
  link text;
  n int;
  dl text;
begin
  for t in
    select th.*, c.notify_new_poll, c.notify_nudge
    from card_themes th join circles c on c.id = th.circle_id
    where th.decided_card_id is null and th.vote_until > now() - interval '2 days'
  loop
    link := coalesce(app_link('/?theme=' || t.id), '');
    select count(*) into n from theme_entries where theme_id = t.id;

    -- 候補募集の締め切り24時間前
    if t.notify_nudge and now() < t.submit_until and now() >= t.submit_until - interval '24 hours' then
      dl := jp_date((t.submit_until at time zone 'Asia/Tokyo')::date) || ' ' || to_char(t.submit_until at time zone 'Asia/Tokyo', 'HH24:MI');
      perform queue_notification(t.circle_id,
        '⏰ お題「' || t.title || '」の候補募集は ' || dl || ' までです（いま候補' || n || '本）'
        || case when link <> '' then E'\n👉 候補を出す：' || link else '' end,
        'theme-s24:' || t.id || ':' || t.submit_until);
    end if;

    -- 投票の開始
    if now() >= t.submit_until and now() < t.vote_until and n > 0 then
      dl := jp_date((t.vote_until at time zone 'Asia/Tokyo')::date) || ' ' || to_char(t.vote_until at time zone 'Asia/Tokyo', 'HH24:MI');
      if t.notify_new_poll then
        perform queue_notification(t.circle_id,
          '🗳 お題「' || t.title || '」の投票が始まりました！候補' || n || '本・1人' || t.votes_per_person || '票まで。締め切りは ' || dl || ' です'
          || case when link <> '' then E'\n👉 投票する：' || link else '' end,
          'theme-v0:' || t.id || ':' || t.submit_until);
      end if;
      insert into push_queue (user_id, title, body, url, dedupe_key)
      select m.user_id, '投票が始まりました', 'お題「' || t.title || '」（' || dl || 'まで）', '/?theme=' || t.id,
             'tv0:' || t.id || ':' || m.user_id || ':' || t.submit_until
      from circle_members m join reminder_prefs pr on pr.user_id = m.user_id
      where m.circle_id = t.circle_id and m.role <> 'guest' and pr.push_enabled and pr.poll_deadline
        and exists (select 1 from push_subscriptions s where s.user_id = m.user_id)
      on conflict do nothing;
    end if;

    -- 投票の締め切り24時間前
    if now() >= t.submit_until and now() < t.vote_until and now() >= t.vote_until - interval '24 hours' and n > 0 then
      dl := jp_date((t.vote_until at time zone 'Asia/Tokyo')::date) || ' ' || to_char(t.vote_until at time zone 'Asia/Tokyo', 'HH24:MI');
      if t.notify_nudge then
        perform queue_notification(t.circle_id,
          '⏰ お題「' || t.title || '」の投票は ' || dl || ' までです（いま' || (select count(distinct user_id) from theme_votes where theme_id = t.id) || '人が投票）'
          || case when link <> '' then E'\n👉 投票する：' || link else '' end,
          'theme-v24:' || t.id || ':' || t.vote_until);
      end if;
      insert into push_queue (user_id, title, body, url, dedupe_key)
      select m.user_id, '投票の締め切りが近づいています', 'お題「' || t.title || '」（' || dl || 'まで）', '/?theme=' || t.id,
             'tv24:' || t.id || ':' || m.user_id || ':' || t.vote_until
      from circle_members m join reminder_prefs pr on pr.user_id = m.user_id
      where m.circle_id = t.circle_id and m.role <> 'guest' and pr.push_enabled and pr.poll_deadline
        and exists (select 1 from push_subscriptions s where s.user_id = m.user_id)
        and not exists (select 1 from theme_votes v where v.theme_id = t.id and v.user_id = m.user_id)
      on conflict do nothing;
    end if;

    -- 締め切り後：企画担当に決定をお願いする
    if now() >= t.vote_until then
      if t.notify_nudge then
        perform queue_notification(t.circle_id,
          '📊 お題「' || t.title || '」の投票が締め切られました。企画担当の ' || first_name(t.created_by) || ' さん、上映作品の決定をお願いします'
          || case when link <> '' then E'\n👉 結果を見る：' || link else '' end,
          'theme-tally:' || t.id || ':' || t.vote_until);
      end if;
      insert into push_queue (user_id, title, body, url, dedupe_key)
      select t.created_by, '上映作品を決めてください', 'お題「' || t.title || '」の投票が締め切られました', '/?theme=' || t.id,
             'tt:' || t.id || ':' || t.vote_until
      where exists (select 1 from reminder_prefs pr where pr.user_id = t.created_by and pr.push_enabled)
        and exists (select 1 from push_subscriptions s where s.user_id = t.created_by)
      on conflict do nothing;
    end if;
  end loop;
end $$;
revoke execute on function public.generate_theme_reminders() from public, anon, authenticated;
