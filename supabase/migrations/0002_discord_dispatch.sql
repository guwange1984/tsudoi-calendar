-- つどいカレンダー: Discordへのお知らせ送信とリマインド
-- 0001_init.sql のあとに、SQL Editor で実行します。
-- 5分ごとに「リマインドを作る → 送信待ちをDiscordへ送る」を自動で行います。

create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron;

-- リマインド・声かけを送信待ちに積む（同じものは dedupe_key で1回だけ）
create or replace function public.generate_reminders()
returns void language plpgsql security definer set search_path = public as $$
declare
  jst timestamp := now() at time zone 'Asia/Tokyo';
  today date := (now() at time zone 'Asia/Tokyo')::date;
  r record;
  who text;
begin
  -- 前日20時以降に、翌日の予定をリマインド
  if jst::time >= time '20:00' then
    for r in
      select e.*, c.notify_day_before from events e join circles c on c.id = e.circle_id
      where c.notify_day_before and e.date = today + 1
    loop
      perform queue_notification(r.circle_id,
        '⏰ 明日は「' || r.title || '」です（' || jp_time_range(r.start_time, r.end_time)
        || case when r.place <> '' then '・' || r.place else '' end || '）。参加 '
        || (select count(*) from event_responses x where x.event_id = r.id and x.status = 'yes') || '人'
        || case when r.capacity is not null then '／定員' || r.capacity || '人' else '' end,
        'day:' || r.id);
    end loop;
  end if;

  -- 開始1時間前
  for r in
    select e.* from events e join circles c on c.id = e.circle_id
    where c.notify_hour_before and e.start_time is not null
      and (e.date + e.start_time) > jst and (e.date + e.start_time) <= jst + interval '60 minutes'
  loop
    perform queue_notification(r.circle_id,
      '⏰ まもなく「' || r.title || '」が始まります（' || to_char(r.start_time, 'HH24:MI') || '〜'
      || case when r.place <> '' then '・' || r.place else '' end || '）',
      'hour:' || r.id);
  end loop;

  -- 出欠締め切りの前日20時以降に、未回答の人へ声かけ
  if jst::time >= time '20:00' then
    for r in
      select e.* from events e join circles c on c.id = e.circle_id
      where c.notify_nudge and e.rsvp_by = today + 1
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

  -- 日程調整・投票の締め切り24時間前に、未回答の人へ声かけ
  for r in
    select p.* from polls p join circles c on c.id = p.circle_id
    where c.notify_nudge and p.deadline is not null and not p.closed and p.decided_option_id is null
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

-- 送信待ちのお知らせを、DiscordのWebhookへ送る
create or replace function public.dispatch_notifications()
returns int language plpgsql security definer set search_path = public, extensions as $$
declare
  n record;
  cnt int := 0;
begin
  for n in
    select x.id, x.body, s.webhook_url
    from notifications x join circle_secrets s on s.circle_id = x.circle_id
    where x.sent_at is null and x.send_error is null
    order by x.created_at
    limit 50
    for update of x skip locked
  loop
    if n.webhook_url is null then
      -- Discordとつながっていないサークルは送らない（記録だけ残す）
      continue;
    end if;
    perform net.http_post(
      url := n.webhook_url,
      body := jsonb_build_object(
        'username', 'つどいBot',
        'content', left(n.body, 1900),
        'allowed_mentions', jsonb_build_object('parse', jsonb_build_array())),
      headers := '{"Content-Type": "application/json"}'::jsonb);
    update notifications set sent_at = now() where id = n.id;
    cnt := cnt + 1;
  end loop;
  -- つながる前にたまった古いお知らせは、あとで一気に流れないよう送らない扱いにする
  update notifications set send_error = 'not_connected'
  where sent_at is null and send_error is null and created_at < now() - interval '6 hours';
  return cnt;
end $$;
revoke execute on function public.dispatch_notifications() from public, anon, authenticated;

-- 5分ごとに実行（すでに登録済みなら入れ替え）
do $$
begin
  perform cron.unschedule('tsudoi-notify');
exception when others then null;
end $$;
select cron.schedule('tsudoi-notify', '*/5 * * * *',
  $$select public.generate_reminders(); select public.dispatch_notifications();$$);
