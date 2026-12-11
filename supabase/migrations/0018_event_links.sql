-- つどいカレンダー: 予定・日程調整のDiscordのお知らせに、開くためのリンクを付ける
-- 0015 より後なら、いつ実行してもかまいません（SQL Editor で実行します）。
-- （限定公開の予定・日程調整は、これまでどおりDiscordには流しません）

create or replace function public.on_event_created()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  c circles;
  link text := coalesce(app_link('/?event=' || new.id), '');
begin
  select * into c from circles where id = new.circle_id;
  if not c.notify_new_event or new.series_index <> 0 or not new.audience_all then return new; end if;
  if new.series_id is not null then
    perform queue_notification(new.circle_id,
      '📅 新しい予定「' || new.title || '」' || new.repeat_label || '・' || jp_time_range(new.start_time, new.end_time)
      || '（初回 ' || jp_date(new.date) || '）'
      || case when new.place <> '' then E'\n場所：' || new.place else '' end
      || E'\n参加の回答はカレンダーからどうぞ' || case when link <> '' then E'\n👉 ' || link else '' end);
  else
    perform queue_notification(new.circle_id,
      '📅 新しい予定「' || new.title || '」' || jp_date(new.date) || ' ' || jp_time_range(new.start_time, new.end_time)
      || case when new.place <> '' then E'\n場所：' || new.place else '' end
      || case when new.capacity is not null then E'\n定員' || new.capacity || '人' else '' end
      || case when new.rsvp_by is not null then '・出欠締め切り ' || jp_date(new.rsvp_by) else '' end
      || E'\n参加の回答はカレンダーからどうぞ' || case when link <> '' then E'\n👉 ' || link else '' end);
  end if;
  return new;
end $$;

create or replace function public.on_poll_created()
returns trigger language plpgsql security definer set search_path = public as $$
declare link text := coalesce(app_link('/?poll=' || new.id), '');
begin
  if new.audience_all and (select notify_new_poll from circles where id = new.circle_id) then
    perform queue_notification(new.circle_id,
      '🗳 ' || case new.kind when 'date' then '日程調整' else '投票' end || '「' || new.title || '」が始まりました'
      || case when new.deadline is not null
           then '。締め切りは' || jp_date((new.deadline at time zone 'Asia/Tokyo')::date) || ' '
                || to_char(new.deadline at time zone 'Asia/Tokyo', 'HH24:MI') || 'です'
           else '' end
      || case when link <> '' then E'\n👉 回答する：' || link else '' end);
  end if;
  return new;
end $$;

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
