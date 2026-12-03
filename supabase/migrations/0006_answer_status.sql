-- つどいカレンダー: 「記入済み」は、その日程調整の候補すべてに答えたとき
-- 0001〜0005 のあとに、SQL Editor で実行します。
--
-- ・日程調整ごとに「この候補には、この日程調整で答えた」を記録する（本人だけが見られる）
-- ・ほかの日程調整から引き継いだ空きは、その日程調整では答えたことにならない
-- ・調整相手が見られるのは「何件中何件に答えたか」だけ。どの候補に答えたかは見えない

create table public.poll_answer_slots (
  poll_id uuid not null references public.polls(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  date date not null,
  slot smallint not null check (slot between 1 and 6),
  primary key (poll_id, user_id, date, slot)
);
alter table public.poll_answer_slots enable row level security;
create policy poll_answer_slots_select on public.poll_answer_slots for select using (user_id = auth.uid());

-- 以前の回答のうち、その日程調整の相手に見せていたもの（＝その日程調整で答えたもの）を引き継ぐ
insert into public.poll_answer_slots (poll_id, user_id, date, slot)
  select distinct s.poll_id, a.user_id, a.date, a.slot
  from public.availability_share s
  join public.availability a on a.id = s.availability_id
  join public.poll_options o on o.poll_id = s.poll_id and o.date = a.date and o.slot = a.slot
  where s.poll_id is not null
on conflict do nothing;

-------------------------------------------------------------------------------
-- 空きを答える（0005 の置き換え）。答えた候補を記録し、消したら記録も消す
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
    -- 空きそのものを消すので、この枠に答えたことは、どの日程調整からも消える
    delete from availability where user_id = auth.uid() and date = p_date and slot = p_slot;
    delete from poll_answer_slots where user_id = auth.uid() and date = p_date and slot = p_slot;
    delete from poll_answers x where x.user_id = auth.uid()
      and not exists (select 1 from poll_answer_slots s where s.poll_id = x.poll_id and s.user_id = x.user_id);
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

  insert into poll_answer_slots (poll_id, user_id, date, slot) values (p_poll, auth.uid(), p_date, p_slot) on conflict do nothing;
  insert into poll_answers (poll_id, user_id) values (p_poll, auth.uid()) on conflict do nothing;
end $$;

-------------------------------------------------------------------------------
-- 回答状況：自分が見られる日程調整ごとに、相手それぞれが「何件中何件」答えたか
-------------------------------------------------------------------------------
create or replace function public.my_poll_status()
returns table (poll_id uuid, user_id uuid, answered int, total int)
language sql stable security definer set search_path = public as $$
  with vis as (
    select p.id, p.circle_id, p.audience_all, p.created_by from polls p
    where p.kind = 'date' and can_see_poll(p.id)
  ), people as (
    select v.id as poll_id, m.user_id
    from vis v join circle_members m on m.circle_id = v.circle_id
    where can_see_poll_as(v.id, m.user_id)
  ), cands as (
    -- 時間帯つきの候補は「日・時間帯」で、以前の形式の候補は1件ずつ数える
    select o.poll_id, count(distinct (o.date, o.slot)) filter (where o.slot is not null)
                    + count(*) filter (where o.slot is null) as total
    from poll_options o join vis v on v.id = o.poll_id
    group by o.poll_id
  )
  select pe.poll_id, pe.user_id,
    ((select count(*) from poll_answer_slots s
       where s.poll_id = pe.poll_id and s.user_id = pe.user_id
         and exists (select 1 from poll_options o where o.poll_id = s.poll_id and o.date = s.date and o.slot = s.slot))
     + (select count(*) from poll_votes v join poll_options o on o.id = v.option_id
         where v.poll_id = pe.poll_id and v.user_id = pe.user_id and o.slot is null))::int,
    coalesce(c.total, 0)::int
  from people pe left join cands c on c.poll_id = pe.poll_id;
$$;

-- 締め切り前の声かけも「全部答えた人」以外に（0005 の関数の該当部分だけ差し替え）
create or replace function public.poll_complete(pid uuid, uid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select (
    (select count(*) from poll_answer_slots s where s.poll_id = pid and s.user_id = uid
       and exists (select 1 from poll_options o where o.poll_id = s.poll_id and o.date = s.date and o.slot = s.slot))
    + (select count(*) from poll_votes v join poll_options o on o.id = v.option_id where v.poll_id = pid and v.user_id = uid and o.slot is null)
  ) >= (
    (select count(distinct (o.date, o.slot)) from poll_options o where o.poll_id = pid and o.slot is not null)
    + (select count(*) from poll_options o where o.poll_id = pid and o.slot is null)
  )
  -- 投票（選択肢）は1つでも選べば答えたことにする
  or exists (select 1 from polls p where p.id = pid and p.kind = 'choice'
             and exists (select 1 from poll_votes v where v.poll_id = pid and v.user_id = uid));
$$;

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
    where m.circle_id = r.circle_id and not poll_complete(r.id, m.user_id);
    if who is not null then
      perform queue_notification(r.circle_id,
        '🙋「' || r.title || '」の回答締め切りが近づいています（' || jp_date((r.deadline at time zone 'Asia/Tokyo')::date)
        || ' ' || to_char(r.deadline at time zone 'Asia/Tokyo', 'HH24:MI') || 'まで）。まだ答えきっていない人：' || who,
        'nudge-p:' || r.id);
    end if;
  end loop;
end $$;
revoke execute on function public.generate_reminders() from public, anon, authenticated;

grant select on public.poll_answer_slots to authenticated;
grant execute on function public.my_poll_status() to authenticated;
revoke execute on function public.poll_complete(uuid, uuid) from public, anon, authenticated;
