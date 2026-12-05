-- つどいカレンダー: 一人ひとりへのリマインド（スマホ・PCへのプッシュ通知）
-- 0001〜0009 のあとに、SQL Editor で実行します。
--
-- 仕組み
-- ・各自が「通知」の設定で、受け取るかどうかとタイミングを選ぶ（設定は本人だけが見られる）
-- ・5分ごとの定期実行で、届けるべき通知を作り、公開サイトの /api/push/send に渡す。サイトが各端末へ送る
-- ・通知の署名に使う鍵は、管理者が設定画面で「この端末で通知を受け取る」を最初に押したときに作られ、
--   データベースの中だけに保存される（画面やチャットに貼り付ける必要はない）
-- ・限定公開の予定も、見られる本人にだけ届く

-------------------------------------------------------------------------------
-- 鍵と合言葉（誰も直接は読めない）
-------------------------------------------------------------------------------
create table public.app_secrets (
  id int primary key default 1 check (id = 1),
  vapid_public text,
  vapid_private text,
  push_token text not null default encode(gen_random_bytes(24), 'hex'),
  app_url text
);
insert into public.app_secrets default values;
alter table public.app_secrets enable row level security;
revoke all on public.app_secrets from anon, authenticated;

-------------------------------------------------------------------------------
-- 端末の登録・本人の設定・送信待ち
-------------------------------------------------------------------------------
create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);
alter table public.push_subscriptions enable row level security;
create policy push_subscriptions_own on public.push_subscriptions for all
  using (user_id = auth.uid()) with check (user_id = auth.uid());

create table public.reminder_prefs (
  user_id uuid primary key default auth.uid() references public.profiles(id) on delete cascade,
  push_enabled boolean not null default false,
  week_before boolean not null default false,
  three_days boolean not null default false,
  day_before boolean not null default true,
  day_of boolean not null default true,
  hour_before boolean not null default false,
  poll_deadline boolean not null default true,
  updated_at timestamptz not null default now()
);
alter table public.reminder_prefs enable row level security;
create policy reminder_prefs_own on public.reminder_prefs for all
  using (user_id = auth.uid()) with check (user_id = auth.uid());

create table public.push_queue (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  title text not null,
  body text not null,
  url text not null default '/',
  dedupe_key text unique,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
alter table public.push_queue enable row level security;
revoke all on public.push_queue from anon, authenticated;

grant select, insert, delete on public.push_subscriptions to authenticated;
grant select, insert, update on public.reminder_prefs to authenticated;

-------------------------------------------------------------------------------
-- 鍵の用意（管理者が設定画面から一度だけ）と、公開鍵の受け取り
-------------------------------------------------------------------------------
create or replace function public.get_vapid_public()
returns text language sql stable security definer set search_path = public as $$
  select vapid_public from app_secrets where id = 1;
$$;
grant execute on function public.get_vapid_public() to authenticated;

-- 鍵がまだなければ保存する（どこかのサークルの管理者だけ）。サイトのURLは毎回新しくする
create or replace function public.push_init(p_public text, p_private text, p_url text)
returns text language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from circle_members where user_id = auth.uid() and role = 'admin') then
    -- 管理者でなければ鍵は作らない。すでにあれば公開鍵を返すだけ
    return (select vapid_public from app_secrets where id = 1);
  end if;
  update app_secrets set
    vapid_public = coalesce(vapid_public, p_public),
    vapid_private = coalesce(vapid_private, p_private),
    app_url = coalesce(nullif(p_url, ''), app_url)
  where id = 1;
  return (select vapid_public from app_secrets where id = 1);
end $$;
grant execute on function public.push_init(text, text, text) to authenticated;

-- サイト側が「本当にデータベースからの依頼か」を確かめる
create or replace function public.push_token_ok(p_token text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from app_secrets where id = 1 and push_token = p_token);
$$;
grant execute on function public.push_token_ok(text) to anon, authenticated;

-- 届かなくなった端末（アプリを消した・通知を切った）を片づける
create or replace function public.push_forget(p_token text, p_endpoints text[])
returns void language plpgsql security definer set search_path = public as $$
begin
  if not push_token_ok(p_token) then return; end if;
  delete from push_subscriptions where endpoint = any(p_endpoints);
end $$;
grant execute on function public.push_forget(text, text[]) to anon, authenticated;

-- 試しに自分へ1件送る（次の定期実行で届く）
create or replace function public.push_test()
returns void language sql security definer set search_path = public as $$
  insert into push_queue (user_id, title, body) values (auth.uid(), 'つどいカレンダー', 'テスト通知です。この端末で通知を受け取れます。');
$$;
grant execute on function public.push_test() to authenticated;

-------------------------------------------------------------------------------
-- 届ける通知を作る（本人が「参加」の予定と、答えきっていない日程調整の締め切り）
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
      insert into push_queue (user_id, title, body, dedupe_key) values (r.user_id, '1週間後の予定', body, 'w7:' || r.eid || ':' || r.user_id) on conflict do nothing;
    end if;
    if r.three_days and r.date = today + 3 and jst::time >= time '12:00' then
      insert into push_queue (user_id, title, body, dedupe_key) values (r.user_id, '3日後の予定', body, 'd3:' || r.eid || ':' || r.user_id) on conflict do nothing;
    end if;
    if r.day_before and r.date = today + 1 and jst::time >= time '20:00' then
      insert into push_queue (user_id, title, body, dedupe_key) values (r.user_id, '明日の予定', body, 'd1:' || r.eid || ':' || r.user_id) on conflict do nothing;
    end if;
    if r.day_of and r.date = today and jst::time >= time '08:00' and (r.start_time is null or r.start_time > jst::time) then
      insert into push_queue (user_id, title, body, dedupe_key) values (r.user_id, '今日の予定', body, 'd0:' || r.eid || ':' || r.user_id) on conflict do nothing;
    end if;
    if r.hour_before and r.start_time is not null and r.date = today
       and (r.date + r.start_time) > jst and (r.date + r.start_time) <= jst + interval '60 minutes' then
      insert into push_queue (user_id, title, body, dedupe_key) values (r.user_id, 'まもなく始まります', body, 'h1:' || r.eid || ':' || r.user_id) on conflict do nothing;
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

-- 送信待ちを公開サイトへ渡す（サイトが各端末に送る）
create or replace function public.dispatch_push()
returns int language plpgsql security definer set search_path = public, extensions as $$
declare
  s app_secrets;
  msgs jsonb;
  ids uuid[];
begin
  select * into s from app_secrets where id = 1;
  if s.vapid_public is null or s.vapid_private is null or s.app_url is null then return 0; end if;
  -- 古すぎるもの・届け先の端末がない人のものは送らない
  update push_queue set sent_at = now() where sent_at is null and created_at < now() - interval '1 day';
  update push_queue set sent_at = now() where sent_at is null
    and not exists (select 1 from push_subscriptions sub where sub.user_id = push_queue.user_id);
  select array_agg(q.id),
         jsonb_agg(jsonb_build_object('endpoint', sub.endpoint, 'p256dh', sub.p256dh, 'auth', sub.auth,
                                      'title', q.title, 'body', q.body, 'url', q.url))
    into ids, msgs
  from (select * from push_queue where sent_at is null order by created_at limit 100) q
  join push_subscriptions sub on sub.user_id = q.user_id;
  if ids is null then return 0; end if;
  perform net.http_post(
    url := s.app_url || '/api/push/send',
    body := jsonb_build_object('token', s.push_token, 'vapidPublic', s.vapid_public, 'vapidPrivate', s.vapid_private, 'messages', msgs),
    headers := '{"Content-Type": "application/json"}'::jsonb);
  update push_queue set sent_at = now() where id = any(ids);
  return array_length(ids, 1);
end $$;
revoke execute on function public.dispatch_push() from public, anon, authenticated;

-- 5分ごとの定期実行に、プッシュ通知を足す
do $$
begin
  perform cron.unschedule('tsudoi-notify');
exception when others then null;
end $$;
select cron.schedule('tsudoi-notify', '*/5 * * * *',
  $$select public.generate_reminders(); select public.dispatch_notifications(); select public.generate_push(); select public.dispatch_push();$$);
