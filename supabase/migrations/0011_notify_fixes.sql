-- つどいカレンダー: 通知の改善
-- 0010 のあとに、SQL Editor で実行します。
--
-- ・予定の日にちや開始時刻を変えたら、リマインドを組み直す（新しい時刻であらためて届く）
-- ・端末ごとに「最後に送れたか・失敗した理由」を記録し、通知の設定画面で確認できるようにする

-------------------------------------------------------------------------------
-- 端末ごとの送信結果
-------------------------------------------------------------------------------
alter table public.push_subscriptions
  add column if not exists device text not null default '',
  add column if not exists last_try_at timestamptz,
  add column if not exists last_ok_at timestamptz,
  add column if not exists last_error text;

-- サイトが送った結果を書き込む（合言葉が合うときだけ）
create or replace function public.push_report(p_token text, p_results jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare x jsonb;
begin
  if not push_token_ok(p_token) then return; end if;
  for x in select * from jsonb_array_elements(coalesce(p_results, '[]'::jsonb)) loop
    update push_subscriptions set
      last_try_at = now(),
      last_ok_at = case when (x->>'ok')::boolean then now() else last_ok_at end,
      last_error = case when (x->>'ok')::boolean then null else left(coalesce(x->>'error', '不明なエラー'), 300) end
    where endpoint = x->>'endpoint';
  end loop;
end $$;
grant execute on function public.push_report(text, jsonb) to anon, authenticated;

-------------------------------------------------------------------------------
-- 本人へのプッシュ通知：日時が変わったら別の通知として扱う
-------------------------------------------------------------------------------
create or replace function public.generate_push()
returns void language plpgsql security definer set search_path = public as $$
declare
  jst timestamp := now() at time zone 'Asia/Tokyo';
  today date := (now() at time zone 'Asia/Tokyo')::date;
  r record;
  body text;
begin
  for r in
    select pr.*, e.id as eid, e.title, e.date, e.start_time, e.end_time, e.place
    from reminder_prefs pr
    join event_responses x on x.user_id = pr.user_id and x.status = 'yes'
    join events e on e.id = x.event_id
    where pr.push_enabled
      and exists (select 1 from push_subscriptions s where s.user_id = pr.user_id)
      and e.date between today and today + 7
      and can_see_event_as(e.id, pr.user_id)
  loop
    body := r.title || '（' || jp_date(r.date) || ' ' || jp_time_range(r.start_time, r.end_time)
      || case when r.place <> '' then '・' || r.place else '' end || '）';
    if r.week_before and r.date = today + 7 and jst::time >= time '12:00' then
      insert into push_queue (user_id, title, body, dedupe_key) values (r.user_id, '1週間後の予定', body, 'w7:' || r.eid || ':' || r.user_id || ':' || r.date || coalesce(r.start_time::text, '')) on conflict do nothing;
    end if;
    if r.three_days and r.date = today + 3 and jst::time >= time '12:00' then
      insert into push_queue (user_id, title, body, dedupe_key) values (r.user_id, '3日後の予定', body, 'd3:' || r.eid || ':' || r.user_id || ':' || r.date || coalesce(r.start_time::text, '')) on conflict do nothing;
    end if;
    if r.day_before and r.date = today + 1 and jst::time >= time '20:00' then
      insert into push_queue (user_id, title, body, dedupe_key) values (r.user_id, '明日の予定', body, 'd1:' || r.eid || ':' || r.user_id || ':' || r.date || coalesce(r.start_time::text, '')) on conflict do nothing;
    end if;
    if r.day_of and r.date = today and jst::time >= time '08:00' and (r.start_time is null or r.start_time > jst::time) then
      insert into push_queue (user_id, title, body, dedupe_key) values (r.user_id, '今日の予定', body, 'd0:' || r.eid || ':' || r.user_id || ':' || r.date || coalesce(r.start_time::text, '')) on conflict do nothing;
    end if;
    if r.hour_before and r.start_time is not null and r.date = today
       and (r.date + r.start_time) > jst and (r.date + r.start_time) <= jst + interval '60 minutes' then
      insert into push_queue (user_id, title, body, dedupe_key) values (r.user_id, 'まもなく始まります', body, 'h1:' || r.eid || ':' || r.user_id || ':' || r.date || coalesce(r.start_time::text, '')) on conflict do nothing;
    end if;
  end loop;

  -- 答えきっていない日程調整・投票の締め切り（24時間前）
  for r in
    select pr.user_id, p.id as pid, p.title, p.deadline
    from reminder_prefs pr
    join polls p on can_see_poll_as(p.id, pr.user_id)
    where pr.push_enabled and pr.poll_deadline
      and exists (select 1 from push_subscriptions s where s.user_id = pr.user_id)
      and p.deadline is not null and not p.closed and p.decided_option_id is null
      and p.deadline > now() and p.deadline <= now() + interval '24 hours'
      and not poll_complete(p.id, pr.user_id)
  loop
    insert into push_queue (user_id, title, body, dedupe_key)
    values (r.user_id, '回答の締め切りが近づいています',
      r.title || '（' || jp_date((r.deadline at time zone 'Asia/Tokyo')::date) || ' ' || to_char(r.deadline at time zone 'Asia/Tokyo', 'HH24:MI') || 'まで）',
      'dl:' || r.pid || ':' || r.user_id)
    on conflict do nothing;
  end loop;
end $$;
revoke execute on function public.generate_push() from public, anon, authenticated;

-------------------------------------------------------------------------------
-- Discordへのリマインド：日時が変わったら別の通知として扱う
-------------------------------------------------------------------------------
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
      || coalesce(E'\n参加予定：' || attendee_mentions(r.id), ''),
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
