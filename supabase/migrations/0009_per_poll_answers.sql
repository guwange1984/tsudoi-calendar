-- つどいカレンダー: 回答は日程調整ごと。ほかの調整での回答は、本人にだけ下書きとして見せる
-- 0001〜0008 のあとに、SQL Editor で実行します。
--
-- メンバーからのフィードバックによる変更
-- ・ほかの人に見えるのは「その日程調整で答えた○△×」だけ（限定募集で答えた内容がほかへ伝わらないように）
-- ・ある日程調整で答え直しても、ほかの日程調整の回答は変わらない
-- ・本人の「空き」（最後に答えた○△×）は本人だけが見られ、ほかの日程調整では下書きとして表示する
-- ・リマインドのタイミングを増やす（1週間前・3日前・当日朝）

-------------------------------------------------------------------------------
-- 日程調整ごとの回答
-------------------------------------------------------------------------------
alter table public.poll_answer_slots
  add column value text check (value in ('o','t','x')),
  add column updated_at timestamptz not null default now();

-- これまでの回答を、それぞれの日程調整の回答として写す
update public.poll_answer_slots s set value = a.value
  from public.availability a
  where a.user_id = s.user_id and a.date = s.date and a.slot = s.slot and s.value is null;
delete from public.poll_answer_slots where value is null;
alter table public.poll_answer_slots alter column value set not null;

-- 本人の空き（下書きのもと）は本人だけが見られる
drop policy availability_select on public.availability;
create policy availability_select on public.availability for select using (user_id = auth.uid());

create or replace function public.set_availability(
  p_poll uuid, p_date date, p_slot smallint, p_value text,
  p_scope text default null, p_users uuid[] default null, p_groups uuid[] default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  p polls;
  latest text;
begin
  select * into p from polls where id = p_poll;
  if not found or not can_see_poll(p_poll) then raise exception 'この日程調整は見られません'; end if;
  if p.kind <> 'date' then raise exception '種類が違います'; end if;
  if not poll_open(p_poll) then raise exception '回答は締め切られています'; end if;
  if not exists (select 1 from poll_options where poll_id = p_poll and date = p_date and slot = p_slot) then
    raise exception 'この日程調整にない枠です';
  end if;
  if p_value is not null and p_value not in ('o','t','x') then raise exception '回答が正しくありません'; end if;

  if p_value is null then
    -- この日程調整の回答だけを消す（ほかの日程調整の回答はそのまま）
    delete from poll_answer_slots where poll_id = p_poll and user_id = auth.uid() and date = p_date and slot = p_slot;
    delete from poll_answers where poll_id = p_poll and user_id = auth.uid()
      and not exists (select 1 from poll_answer_slots s where s.poll_id = p_poll and s.user_id = auth.uid());
    -- 本人の空きは、ほかに残っている回答のうち一番新しいものにする（なければ消す）
    select s.value into latest from poll_answer_slots s
      where s.user_id = auth.uid() and s.date = p_date and s.slot = p_slot order by s.updated_at desc limit 1;
    if latest is null then
      delete from availability where user_id = auth.uid() and date = p_date and slot = p_slot;
    else
      update availability set value = latest, updated_at = now() where user_id = auth.uid() and date = p_date and slot = p_slot;
    end if;
    return;
  end if;

  insert into poll_answer_slots (poll_id, user_id, date, slot, value) values (p_poll, auth.uid(), p_date, p_slot, p_value)
  on conflict (poll_id, user_id, date, slot) do update set value = excluded.value, updated_at = now();
  insert into poll_answers (poll_id, user_id) values (p_poll, auth.uid()) on conflict do nothing;
  insert into availability (user_id, date, slot, value) values (auth.uid(), p_date, p_slot, p_value)
  on conflict (user_id, date, slot) do update set value = excluded.value, updated_at = now();
end $$;

-- 決定：その日程調整での回答から出欠を入れる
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
  if o.slot is not null then
    insert into event_responses (event_id, user_id, status)
      select eid, s.user_id, case s.value when 'o' then 'yes' when 't' then 'maybe' else 'no' end
      from poll_answer_slots s
      where s.poll_id = p_poll and s.date = o.date and s.slot = o.slot and can_see_poll_as(p_poll, s.user_id)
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
-- リマインドのタイミング
-------------------------------------------------------------------------------
alter table public.circles
  add column notify_week_before boolean not null default false,
  add column notify_3days_before boolean not null default false,
  add column notify_day_of boolean not null default false;

-- 参加予定の人を「@名前」で並べる（Discordの通知は飛ばない書き方）
create or replace function public.attendee_mentions(eid uuid)
returns text language sql stable security definer set search_path = public as $$
  select string_agg('@' || first_name(r.user_id), ' ' order by r.updated_at)
  from event_responses r where r.event_id = eid and r.status = 'yes';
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
      || coalesce(E'\n参加予定：' || attendee_mentions(r.id), '');
    -- 1週間前・3日前はお昼の12時、前日は20時、当日は朝8時
    if r.notify_week_before and r.date = today + 7 and jst::time >= time '12:00' then
      perform queue_notification(r.circle_id, '📆 1週間後は' || base, 'w7:' || r.id);
    end if;
    if r.notify_3days_before and r.date = today + 3 and jst::time >= time '12:00' then
      perform queue_notification(r.circle_id, '📆 3日後は' || base, 'd3:' || r.id);
    end if;
    if r.notify_day_before and r.date = today + 1 and jst::time >= time '20:00' then
      perform queue_notification(r.circle_id, '⏰ 明日は' || base, 'day:' || r.id);
    end if;
    if r.notify_day_of and r.date = today and jst::time >= time '08:00'
       and (r.start_time is null or r.start_time > jst::time) then
      perform queue_notification(r.circle_id, '☀️ 今日は' || base, 'd0:' || r.id);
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
      || coalesce(E'\n参加予定：' || attendee_mentions(r.id), ''),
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
