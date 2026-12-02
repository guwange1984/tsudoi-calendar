-- つどいカレンダー: 空き予定（人ごと・枠ごと）と回答状況
-- 0001〜0004 のあとに、SQL Editor で実行します。
--
-- ・日程調整の○△×は「その人の、その日・その時間帯の空き」として1つだけ持つ
--   → 別の日程調整に同じ枠があれば、そのまま数えられる。候補を外しても回答は消えない
-- ・空きを見せる相手は枠ごとに選ぶ：日程調整の相手みんな（日程調整ごとに足していける）／選んだ人・グループ／自分だけ
-- ・「記入済み」は日程調整ごとに記録する。どの枠に答えたかは、空きを見せる相手にしか見えない
-- ・日程調整の作成者（と管理者）は、あとから見せる相手と候補を変えられる

-------------------------------------------------------------------------------
-- 空き予定
-------------------------------------------------------------------------------
create table public.availability (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  date date not null,
  slot smallint not null check (slot between 1 and 6),
  value text not null check (value in ('o','t','x')),
  private boolean not null default false,   -- 「自分だけ」を選んだ枠
  updated_at timestamptz not null default now(),
  unique (user_id, date, slot)
);
create index on public.availability (date, slot);

-- 空きを見せる相手：日程調整（その日程調整を見られる人）／人／グループ
create table public.availability_share (
  id uuid primary key default gen_random_uuid(),
  availability_id uuid not null references public.availability(id) on delete cascade,
  poll_id uuid references public.polls(id) on delete cascade,
  user_id uuid references public.profiles(id) on delete cascade,
  group_id uuid references public.circle_groups(id) on delete cascade,
  check (num_nonnulls(poll_id, user_id, group_id) = 1)
);
create unique index on public.availability_share (availability_id, poll_id) where poll_id is not null;
create unique index on public.availability_share (availability_id, user_id) where user_id is not null;
create unique index on public.availability_share (availability_id, group_id) where group_id is not null;

-- 記入済みの印（日程調整ごと）
create table public.poll_answers (
  poll_id uuid not null references public.polls(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  answered_at timestamptz not null default now(),
  primary key (poll_id, user_id)
);

create or replace function public.avail_shared_as(aid uuid, uid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from availability_share s where s.availability_id = aid and (
      (s.poll_id is not null and can_see_poll_as(s.poll_id, uid))
      or s.user_id = uid
      or (s.group_id is not null and in_group(s.group_id, uid))));
$$;

create or replace function public.avail_shared_me(aid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select avail_shared_as(aid, auth.uid());
$$;

-- 書き込みは set_availability だけ。読めるのは本人と、見せる相手
alter table public.availability enable row level security;
alter table public.availability_share enable row level security;
alter table public.poll_answers enable row level security;

create policy availability_select on public.availability for select
  using (user_id = auth.uid() or public.avail_shared_me(id));
-- 見せる相手の設定は本人だけが見る
create policy availability_share_select on public.availability_share for select
  using (exists (select 1 from public.availability a where a.id = availability_id and a.user_id = auth.uid()));
create policy poll_answers_select on public.poll_answers for select using (public.can_see_poll(poll_id));

-------------------------------------------------------------------------------
-- 空きを答える
--   p_value：'o' | 't' | 'x' | null（この枠の空きを消す）
--   p_scope：null（そのまま。初めてなら日程調整の相手に見せる）| 'poll' | 'listed' | 'self'
--   p_users / p_groups：'listed' のときの相手
-------------------------------------------------------------------------------
create or replace function public.set_availability(
  p_poll uuid, p_date date, p_slot smallint, p_value text,
  p_scope text default null, p_users uuid[] default null, p_groups uuid[] default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  p polls;
  a availability;
  u uuid;
  g uuid;
begin
  select * into p from polls where id = p_poll;
  if not found or not can_see_poll(p_poll) then raise exception 'この日程調整は見られません'; end if;
  if p.kind <> 'date' then raise exception '種類が違います'; end if;
  if not poll_open(p_poll) then raise exception '回答は締め切られています'; end if;
  if not exists (select 1 from poll_options where poll_id = p_poll and date = p_date and slot = p_slot) then
    raise exception 'この日程調整にない枠です';
  end if;
  if p_value is not null and p_value not in ('o','t','x') then raise exception '回答が正しくありません'; end if;
  if p_scope is not null and p_scope not in ('poll','listed','self') then raise exception '見せる相手の指定が正しくありません'; end if;

  if p_value is null then
    delete from availability where user_id = auth.uid() and date = p_date and slot = p_slot;
    -- この日程調整の枠にひとつも答えていなければ、記入済みを外す
    if not exists (select 1 from availability x join poll_options o on o.date = x.date and o.slot = x.slot
                   where o.poll_id = p_poll and x.user_id = auth.uid()) then
      delete from poll_answers where poll_id = p_poll and user_id = auth.uid();
    end if;
    return;
  end if;

  insert into availability (user_id, date, slot, value) values (auth.uid(), p_date, p_slot, p_value)
  on conflict (user_id, date, slot) do update set value = excluded.value, updated_at = now()
  returning * into a;

  if p_scope = 'self' then
    delete from availability_share where availability_id = a.id;
    update availability set private = true where id = a.id;
  elsif p_scope = 'listed' then
    delete from availability_share where availability_id = a.id and (poll_id = p_poll or user_id is not null or group_id is not null);
    foreach u in array coalesce(p_users, '{}') loop
      if u <> auth.uid() and audience_target_ok(p.circle_id, u, null) then
        insert into availability_share (availability_id, user_id) values (a.id, u) on conflict do nothing;
      end if;
    end loop;
    foreach g in array coalesce(p_groups, '{}') loop
      if audience_target_ok(p.circle_id, null, g) then
        insert into availability_share (availability_id, group_id) values (a.id, g) on conflict do nothing;
      end if;
    end loop;
    update availability set private = false where id = a.id;
  elsif p_scope = 'poll' or not a.private then
    insert into availability_share (availability_id, poll_id) values (a.id, p_poll) on conflict do nothing;
    update availability set private = false where id = a.id;
  end if;

  insert into poll_answers (poll_id, user_id) values (p_poll, auth.uid()) on conflict do nothing;
end $$;

-------------------------------------------------------------------------------
-- 候補をあとから直す（作成者と管理者）
-------------------------------------------------------------------------------
create policy options_update on public.poll_options for update
  using (public.can_manage_poll(poll_id)) with check (public.can_manage_poll(poll_id));
create policy options_delete on public.poll_options for delete using (public.can_manage_poll(poll_id));

-------------------------------------------------------------------------------
-- 決定：空き予定から出欠を入れる（決める人に見えている空きだけ。隠している人の空きは使わない）
-------------------------------------------------------------------------------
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
  if o.slot is not null then
    insert into event_responses (event_id, user_id, status)
      select eid, x.user_id, case x.value when 'o' then 'yes' when 't' then 'maybe' else 'no' end
      from availability x
      where x.date = o.date and x.slot = o.slot
        and can_see_poll_as(p_poll, x.user_id)
        and (x.user_id = auth.uid() or avail_shared_as(x.id, auth.uid()))
    on conflict (event_id, user_id) do update set status = excluded.status;
  else
    insert into event_responses (event_id, user_id, status)
      select eid, v.user_id, case v.value when 'o' then 'yes' when 't' then 'maybe' else 'no' end
      from poll_votes v where v.option_id = p_option
    on conflict (event_id, user_id) do update set status = excluded.status;
  end if;
  update polls set decided_option_id = p_option, decided_event_id = eid where id = p_poll;
  if p.audience_all then
    perform queue_notification(p.circle_id,
      '✅「' || t || '」は ' || jp_date(d) || coalesce(' ' || to_char(st, 'HH24:MI'), '')
      || ' に決まりました！カレンダーに追加したので、出欠を回答してください');
  end if;
  return eid;
end $$;

-------------------------------------------------------------------------------
-- 締め切り前の声かけ：記入済みの印も見る（0004 の関数の置き換え）
-------------------------------------------------------------------------------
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
      and not exists (select 1 from poll_votes v where v.poll_id = r.id and v.user_id = m.user_id)
      and not exists (select 1 from poll_answers x where x.poll_id = r.id and x.user_id = m.user_id);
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
-- 使ってよい操作
-------------------------------------------------------------------------------
grant select on public.availability, public.availability_share, public.poll_answers to authenticated;
grant update, delete on public.poll_options to authenticated;
grant execute on function
  public.avail_shared_me(uuid),
  public.set_availability(uuid, date, smallint, text, text, uuid[], uuid[])
to authenticated;
revoke execute on function public.avail_shared_as(uuid, uuid) from public, anon, authenticated;

-------------------------------------------------------------------------------
-- 0004 のあとに時間帯つきの候補へ付けられた回答を、空き予定へ移す
-- （その日程調整の相手に見せる、という形で引き継ぐ）
-------------------------------------------------------------------------------
insert into public.availability (user_id, date, slot, value, updated_at)
  select distinct on (v.user_id, o.date, o.slot) v.user_id, o.date, o.slot, v.value, now()
  from public.poll_votes v join public.poll_options o on o.id = v.option_id
  where o.slot is not null and v.value in ('o','t','x')
  order by v.user_id, o.date, o.slot
on conflict (user_id, date, slot) do nothing;

insert into public.availability_share (availability_id, poll_id)
  select distinct a.id, v.poll_id
  from public.poll_votes v
  join public.poll_options o on o.id = v.option_id
  join public.availability a on a.user_id = v.user_id and a.date = o.date and a.slot = o.slot
  where o.slot is not null
on conflict do nothing;

insert into public.poll_answers (poll_id, user_id)
  select distinct v.poll_id, v.user_id
  from public.poll_votes v join public.poll_options o on o.id = v.option_id
  where o.slot is not null
on conflict do nothing;
