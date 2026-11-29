-- つどいカレンダー: 初期スキーマ
-- Supabase の SQL Editor にこのファイルの中身を貼り付けて実行します。
-- 日付と時刻は日本時間（Asia/Tokyo）の「その日の何時」として保存します。

create extension if not exists pgcrypto;

-------------------------------------------------------------------------------
-- プロフィール（Discordログイン時に自動作成）
-------------------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default '名無し',
  avatar_url text,
  discord_id text,
  created_at timestamptz not null default now()
);

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, display_name, avatar_url, discord_id)
  values (
    new.id,
    coalesce(
      nullif(new.raw_user_meta_data->'custom_claims'->>'global_name', ''),
      nullif(new.raw_user_meta_data->>'full_name', ''),
      nullif(new.raw_user_meta_data->>'name', ''),
      '名無し'),
    new.raw_user_meta_data->>'avatar_url',
    new.raw_user_meta_data->>'provider_id'
  )
  on conflict (id) do update
    set display_name = excluded.display_name,
        avatar_url = excluded.avatar_url,
        discord_id = excluded.discord_id;
  return new;
end $$;

create trigger on_auth_user_created
  after insert or update of raw_user_meta_data on auth.users
  for each row execute function public.handle_new_user();

-------------------------------------------------------------------------------
-- サークル・メンバー
-------------------------------------------------------------------------------
create table public.circles (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 24),
  color smallint not null default 0,
  notify_channel text not null default '#イベント告知',
  notify_new_event boolean not null default true,
  notify_new_poll boolean not null default true,
  notify_day_before boolean not null default true,
  notify_hour_before boolean not null default false,
  notify_nudge boolean not null default true,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

create table public.circle_members (
  circle_id uuid not null references public.circles(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  role text not null default 'member' check (role in ('admin','member')),
  joined_at timestamptz not null default now(),
  primary key (circle_id, user_id)
);
create index on public.circle_members (user_id);

-- 管理者だけが見られる情報（招待コード・DiscordのWebhook URL）
create table public.circle_secrets (
  circle_id uuid primary key references public.circles(id) on delete cascade,
  invite_code text not null unique,
  invite_exp_days int not null default 7,
  invite_expires_at timestamptz,
  invite_max_uses int not null default 0,  -- 0 = 制限なし
  invite_uses int not null default 0,
  webhook_url text
);

create or replace function public.is_member(cid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from circle_members where circle_id = cid and user_id = auth.uid());
$$;

create or replace function public.is_admin(cid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from circle_members where circle_id = cid and user_id = auth.uid() and role = 'admin');
$$;

create or replace function public.shares_circle(other uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select other = auth.uid() or exists (
    select 1 from circle_members a join circle_members b on a.circle_id = b.circle_id
    where a.user_id = auth.uid() and b.user_id = other);
$$;

create or replace function public.new_invite_code()
returns text language plpgsql as $$
declare
  chars text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  s text := '';
begin
  for i in 1..8 loop
    s := s || substr(chars, 1 + floor(random() * length(chars))::int, 1);
    if i = 4 then s := s || '-'; end if;
  end loop;
  return s;
end $$;

-------------------------------------------------------------------------------
-- 予定
-------------------------------------------------------------------------------
create table public.events (
  id uuid primary key default gen_random_uuid(),
  circle_id uuid not null references public.circles(id) on delete cascade,
  type text not null default 'event' check (type in ('event','vc')),
  title text not null check (char_length(title) between 1 and 40),
  date date not null,
  start_time time,
  end_time time,
  place text not null default '',
  description text not null default '',
  capacity int check (capacity is null or capacity > 0),
  rsvp_by date,
  fee_type text not null default 'none' check (fee_type in ('none','per','split')),
  fee_amount int not null default 0 check (fee_amount >= 0),
  series_id uuid,
  series_index int not null default 0,
  repeat_label text not null default '',
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  check (end_time is null or start_time is null or end_time > start_time)
);
create index on public.events (circle_id, date);
create index on public.events (series_id);

create table public.event_responses (
  event_id uuid not null references public.events(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  status text not null check (status in ('yes','maybe','no','wait')),
  updated_at timestamptz not null default now(),
  primary key (event_id, user_id)
);
create index on public.event_responses (user_id);

create table public.event_reactions (
  event_id uuid not null references public.events(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  emoji text not null check (emoji in ('👍','🎉','😂','🙏','👀','🔥')),
  primary key (event_id, user_id, emoji)
);

create table public.event_comments (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 200),
  created_at timestamptz not null default now()
);
create index on public.event_comments (event_id);

create table public.event_payments (
  event_id uuid not null references public.events(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  paid_at timestamptz not null default now(),
  primary key (event_id, user_id)
);

create or replace function public.event_circle(eid uuid)
returns uuid language sql stable security definer set search_path = public as $$
  select circle_id from events where id = eid;
$$;

create or replace function public.can_manage_event(eid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from events e where e.id = eid
    and (e.created_by = auth.uid() or public.is_admin(e.circle_id)));
$$;

-------------------------------------------------------------------------------
-- 日程調整・投票
-------------------------------------------------------------------------------
create table public.polls (
  id uuid primary key default gen_random_uuid(),
  circle_id uuid not null references public.circles(id) on delete cascade,
  kind text not null check (kind in ('date','choice')),
  title text not null check (char_length(title) between 1 and 40),
  description text not null default '',
  multi boolean not null default false,
  deadline timestamptz,
  closed boolean not null default false,
  decided_option_id uuid,
  decided_event_id uuid references public.events(id) on delete set null,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index on public.polls (circle_id);

create table public.poll_options (
  id uuid primary key default gen_random_uuid(),
  poll_id uuid not null references public.polls(id) on delete cascade,
  position int not null default 0,
  label text,
  date date,
  start_time time
);
create index on public.poll_options (poll_id);

create table public.poll_votes (
  poll_id uuid not null references public.polls(id) on delete cascade,
  option_id uuid not null references public.poll_options(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  value text not null check (value in ('o','t','x','pick')),
  primary key (option_id, user_id)
);
create index on public.poll_votes (poll_id);

create or replace function public.poll_circle(pid uuid)
returns uuid language sql stable security definer set search_path = public as $$
  select circle_id from polls where id = pid;
$$;

create or replace function public.can_manage_poll(pid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from polls p where p.id = pid
    and (p.created_by = auth.uid() or public.is_admin(p.circle_id)));
$$;

create or replace function public.poll_open(pid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from polls p where p.id = pid
    and not p.closed and p.decided_option_id is null
    and (p.deadline is null or p.deadline > now()));
$$;

-------------------------------------------------------------------------------
-- マイカレンダー（本人だけ）・外部カレンダー連携
-------------------------------------------------------------------------------
create table public.personal_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 40),
  date date not null,
  start_time time,
  end_time time,
  memo text not null default '',
  created_at timestamptz not null default now(),
  check (end_time is null or start_time is null or end_time > start_time)
);
create index on public.personal_events (user_id, date);

create table public.calendar_feeds (
  user_id uuid primary key default auth.uid() references public.profiles(id) on delete cascade,
  token text not null unique default encode(gen_random_bytes(18), 'hex'),
  include_personal boolean not null default true,
  include_maybe boolean not null default false
);

-------------------------------------------------------------------------------
-- Discordお知らせの記録と送信待ち
-------------------------------------------------------------------------------
create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  circle_id uuid not null references public.circles(id) on delete cascade,
  body text not null,
  dedupe_key text unique,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  send_error text
);
create index on public.notifications (circle_id, created_at desc);
create index on public.notifications (sent_at) where sent_at is null;

-------------------------------------------------------------------------------
-- 行単位のアクセス制御（RLS）
-------------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.circles enable row level security;
alter table public.circle_members enable row level security;
alter table public.circle_secrets enable row level security;
alter table public.events enable row level security;
alter table public.event_responses enable row level security;
alter table public.event_reactions enable row level security;
alter table public.event_comments enable row level security;
alter table public.event_payments enable row level security;
alter table public.polls enable row level security;
alter table public.poll_options enable row level security;
alter table public.poll_votes enable row level security;
alter table public.personal_events enable row level security;
alter table public.calendar_feeds enable row level security;
alter table public.notifications enable row level security;

-- プロフィール: 同じサークルの人だけ見える。編集は本人だけ。
create policy profiles_select on public.profiles for select using (public.shares_circle(id));
create policy profiles_update on public.profiles for update using (id = auth.uid()) with check (id = auth.uid());

-- サークル: メンバーだけ見える。設定変更は管理者。作成と参加は関数経由。
create policy circles_select on public.circles for select using (public.is_member(id));
create policy circles_update on public.circles for update using (public.is_admin(id)) with check (public.is_admin(id));
create policy circles_delete on public.circles for delete using (public.is_admin(id));

create policy members_select on public.circle_members for select using (public.is_member(circle_id));
-- 自分から抜けるのは可。追放・役割変更は関数経由。
create policy members_leave on public.circle_members for delete using (user_id = auth.uid() and role = 'member');

create policy secrets_admin_select on public.circle_secrets for select using (public.is_admin(circle_id));
create policy secrets_admin_update on public.circle_secrets for update using (public.is_admin(circle_id)) with check (public.is_admin(circle_id));

-- 予定
create policy events_select on public.events for select using (public.is_member(circle_id));
create policy events_insert on public.events for insert with check (public.is_member(circle_id) and created_by = auth.uid());
create policy events_update on public.events for update using (created_by = auth.uid() or public.is_admin(circle_id))
  with check (public.is_member(circle_id));
create policy events_delete on public.events for delete using (created_by = auth.uid() or public.is_admin(circle_id));

-- 出欠は set_rsvp 関数経由でだけ書き込む
create policy responses_select on public.event_responses for select using (public.is_member(public.event_circle(event_id)));

create policy reactions_select on public.event_reactions for select using (public.is_member(public.event_circle(event_id)));
create policy reactions_insert on public.event_reactions for insert with check (user_id = auth.uid() and public.is_member(public.event_circle(event_id)));
create policy reactions_delete on public.event_reactions for delete using (user_id = auth.uid());

create policy comments_select on public.event_comments for select using (public.is_member(public.event_circle(event_id)));
create policy comments_insert on public.event_comments for insert with check (user_id = auth.uid() and public.is_member(public.event_circle(event_id)));
create policy comments_delete on public.event_comments for delete using (user_id = auth.uid() or public.is_admin(public.event_circle(event_id)));

create policy payments_select on public.event_payments for select using (public.is_member(public.event_circle(event_id)));
create policy payments_insert on public.event_payments for insert with check (public.can_manage_event(event_id));
create policy payments_delete on public.event_payments for delete using (public.can_manage_event(event_id));

-- 日程調整・投票（投票は vote_* 関数経由）
create policy polls_select on public.polls for select using (public.is_member(circle_id));
create policy polls_insert on public.polls for insert with check (public.is_member(circle_id) and created_by = auth.uid());
create policy polls_update on public.polls for update using (created_by = auth.uid() or public.is_admin(circle_id))
  with check (public.is_member(circle_id));
create policy polls_delete on public.polls for delete using (created_by = auth.uid() or public.is_admin(circle_id));

create policy options_select on public.poll_options for select using (public.is_member(public.poll_circle(poll_id)));
create policy options_insert on public.poll_options for insert with check (public.can_manage_poll(poll_id));

create policy votes_select on public.poll_votes for select using (public.is_member(public.poll_circle(poll_id)));

-- マイカレンダー: 本人だけ
create policy personal_all on public.personal_events for all using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy feeds_all on public.calendar_feeds for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- お知らせ: メンバーは閲覧のみ
create policy notifications_select on public.notifications for select using (public.is_member(circle_id));

-------------------------------------------------------------------------------
-- お知らせ文の組み立て
-------------------------------------------------------------------------------
create or replace function public.jp_date(d date)
returns text language sql immutable as $$
  select extract(month from d)::int || '月' || extract(day from d)::int || '日('
    || (array['日','月','火','水','木','金','土'])[extract(dow from d)::int + 1] || ')';
$$;

create or replace function public.jp_time_range(s time, e time)
returns text language sql immutable as $$
  select case when s is null then '終日'
              when e is null then to_char(s, 'HH24:MI') || '〜'
              else to_char(s, 'HH24:MI') || '–' || to_char(e, 'HH24:MI') end;
$$;

create or replace function public.first_name(uid uuid)
returns text language sql stable security definer set search_path = public as $$
  select split_part(display_name, ' ', 1) from profiles where id = uid;
$$;

create or replace function public.queue_notification(cid uuid, msg text, key text default null)
returns void language sql security definer set search_path = public as $$
  insert into notifications (circle_id, body, dedupe_key) values (cid, msg, key)
  on conflict (dedupe_key) do nothing;
$$;
revoke execute on function public.queue_notification(uuid, text, text) from public, anon, authenticated;

-- 新しい予定（繰り返しは初回だけ知らせる）
create or replace function public.on_event_created()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  c circles;
begin
  select * into c from circles where id = new.circle_id;
  if not c.notify_new_event or new.series_index <> 0 then return new; end if;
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
create trigger events_after_insert after insert on public.events
  for each row execute function public.on_event_created();

-- 作成者は自動で「参加」
create or replace function public.on_event_created_rsvp()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.created_by is not null then
    insert into event_responses (event_id, user_id, status) values (new.id, new.created_by, 'yes')
    on conflict do nothing;
  end if;
  return new;
end $$;
create trigger events_after_insert_rsvp after insert on public.events
  for each row execute function public.on_event_created_rsvp();

create or replace function public.on_poll_created()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if (select notify_new_poll from circles where id = new.circle_id) then
    perform queue_notification(new.circle_id,
      '🗳 ' || case new.kind when 'date' then '日程調整' else '投票' end || '「' || new.title || '」が始まりました'
      || case when new.deadline is not null
           then '。締め切りは' || jp_date((new.deadline at time zone 'Asia/Tokyo')::date) || ' '
                || to_char(new.deadline at time zone 'Asia/Tokyo', 'HH24:MI') || 'です'
           else '' end);
  end if;
  return new;
end $$;
create trigger polls_after_insert after insert on public.polls
  for each row execute function public.on_poll_created();

-------------------------------------------------------------------------------
-- サークル作成・招待・参加・追放
-------------------------------------------------------------------------------
create or replace function public.create_circle(p_name text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  cid uuid;
  cnt int;
begin
  if auth.uid() is null then raise exception 'ログインしてください'; end if;
  select count(*) into cnt from circles;
  insert into circles (name, color, created_by) values (trim(p_name), cnt % 6, auth.uid()) returning id into cid;
  insert into circle_members (circle_id, user_id, role) values (cid, auth.uid(), 'admin');
  insert into circle_secrets (circle_id, invite_code, invite_exp_days, invite_expires_at)
    values (cid, new_invite_code(), 7, now() + interval '7 days');
  return cid;
end $$;

-- 招待画面用（ログイン前でも呼べる）。コードを知っている人にだけサークル名を返す。
create or replace function public.invite_info(p_code text)
returns table (circle_id uuid, name text, color smallint, member_count int, admins text, ok boolean, reason text)
language plpgsql stable security definer set search_path = public as $$
declare
  s circle_secrets;
begin
  select * into s from circle_secrets where invite_code = upper(trim(p_code));
  if not found then return; end if;
  return query
    select c.id, c.name, c.color,
      (select count(*)::int from circle_members m where m.circle_id = c.id),
      (select string_agg(p.display_name, '、') from circle_members m join profiles p on p.id = m.user_id
        where m.circle_id = c.id and m.role = 'admin'),
      not ((s.invite_expires_at is not null and s.invite_expires_at < now())
           or (s.invite_max_uses > 0 and s.invite_uses >= s.invite_max_uses)),
      case when s.invite_expires_at is not null and s.invite_expires_at < now() then 'expired'
           when s.invite_max_uses > 0 and s.invite_uses >= s.invite_max_uses then 'used_up'
           else null end
    from circles c where c.id = s.circle_id;
end $$;
grant execute on function public.invite_info(text) to anon, authenticated;

create or replace function public.join_circle(p_code text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  s circle_secrets;
begin
  if auth.uid() is null then raise exception 'ログインしてください'; end if;
  select * into s from circle_secrets where invite_code = upper(trim(p_code)) for update;
  if not found then raise exception 'この招待コードは見つかりません'; end if;
  if exists (select 1 from circle_members where circle_id = s.circle_id and user_id = auth.uid()) then
    return s.circle_id;
  end if;
  if s.invite_expires_at is not null and s.invite_expires_at < now() then
    raise exception 'この招待リンクは有効期限が切れています';
  end if;
  if s.invite_max_uses > 0 and s.invite_uses >= s.invite_max_uses then
    raise exception 'この招待リンクは使える回数の上限に達しています';
  end if;
  insert into circle_members (circle_id, user_id, role) values (s.circle_id, auth.uid(), 'member');
  update circle_secrets set invite_uses = invite_uses + 1 where circle_id = s.circle_id;
  return s.circle_id;
end $$;

create or replace function public.regen_invite(p_circle uuid)
returns text language plpgsql security definer set search_path = public as $$
declare
  code text := new_invite_code();
begin
  if not is_admin(p_circle) then raise exception '管理者だけが操作できます'; end if;
  update circle_secrets set invite_code = code, invite_uses = 0,
    invite_expires_at = case when invite_exp_days > 0 then now() + make_interval(days => invite_exp_days) else null end
  where circle_id = p_circle;
  return code;
end $$;

create or replace function public.set_invite_limits(p_circle uuid, p_exp_days int, p_max_uses int)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_admin(p_circle) then raise exception '管理者だけが操作できます'; end if;
  update circle_secrets set invite_exp_days = p_exp_days, invite_max_uses = greatest(p_max_uses, 0),
    invite_expires_at = case when p_exp_days > 0 then now() + make_interval(days => p_exp_days) else null end
  where circle_id = p_circle;
end $$;

create or replace function public.set_member_role(p_circle uuid, p_user uuid, p_role text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_admin(p_circle) then raise exception '管理者だけが操作できます'; end if;
  if p_user = auth.uid() then raise exception '自分の役割は変えられません'; end if;
  if p_role not in ('admin','member') then raise exception '役割が正しくありません'; end if;
  update circle_members set role = p_role where circle_id = p_circle and user_id = p_user;
end $$;

-------------------------------------------------------------------------------
-- 出欠・キャンセル待ち
-------------------------------------------------------------------------------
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
    perform queue_notification(e.circle_id,
      '🎟 「' || e.title || '」（' || jp_date(e.date) || '）に空きが出たので、@' || first_name(nxt)
      || ' さんがキャンセル待ちから参加に繰り上がりました');
  end loop;
end $$;
revoke execute on function public.promote_waitlist(uuid) from public, anon, authenticated;

-- p_status: 'yes' | 'maybe' | 'no' | null（取り消し）。満員で 'yes' のときはキャンセル待ちになる。
create or replace function public.set_rsvp(p_event uuid, p_status text)
returns text language plpgsql security definer set search_path = public as $$
declare
  e events;
  cur text;
  result text;
begin
  select * into e from events where id = p_event for update;
  if not found or not is_member(e.circle_id) then raise exception 'この予定は見られません'; end if;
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

-- 定員を増やしたときなどに繰り上げる
create or replace function public.on_event_updated()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.capacity is distinct from old.capacity then
    perform promote_waitlist(new.id);
  end if;
  return new;
end $$;
create trigger events_after_update after update of capacity on public.events
  for each row execute function public.on_event_updated();

create or replace function public.kick_member(p_circle uuid, p_user uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  ev uuid;
begin
  if not is_admin(p_circle) then raise exception '管理者だけが操作できます'; end if;
  if p_user = auth.uid() then raise exception '自分は追放できません'; end if;
  if exists (select 1 from circle_members where circle_id = p_circle and user_id = p_user and role = 'admin') then
    raise exception '管理者を追放するときは、先にメンバーにしてください';
  end if;
  delete from circle_members where circle_id = p_circle and user_id = p_user;
  delete from poll_votes v using polls p where v.poll_id = p.id and p.circle_id = p_circle and v.user_id = p_user;
  delete from event_payments x using events e where x.event_id = e.id and e.circle_id = p_circle and x.user_id = p_user;
  delete from event_reactions x using events e where x.event_id = e.id and e.circle_id = p_circle and x.user_id = p_user;
  for ev in
    delete from event_responses r using events e
    where r.event_id = e.id and e.circle_id = p_circle and r.user_id = p_user
    returning r.event_id
  loop
    perform promote_waitlist(ev);
  end loop;
end $$;

-------------------------------------------------------------------------------
-- 投票
-------------------------------------------------------------------------------
-- 日程調整: p_value は 'o' | 't' | 'x' | null（取り消し）
create or replace function public.vote_date(p_option uuid, p_value text)
returns void language plpgsql security definer set search_path = public as $$
declare
  pid uuid;
begin
  select poll_id into pid from poll_options where id = p_option;
  if pid is null or not is_member(poll_circle(pid)) then raise exception 'この日程調整は見られません'; end if;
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

-- 投票: 押すたびに選択/解除。1つだけ選ぶ投票では、ほかの選択は外れる。
create or replace function public.vote_choice(p_option uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  p polls;
begin
  select pl.* into p from polls pl join poll_options o on o.poll_id = pl.id where o.id = p_option;
  if p.id is null or not is_member(p.circle_id) then raise exception 'この投票は見られません'; end if;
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

create or replace function public.decide_poll(p_poll uuid, p_option uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  p polls;
  o poll_options;
  eid uuid;
  t text;
begin
  select * into p from polls where id = p_poll for update;
  if not can_manage_poll(p_poll) then raise exception '作成者か管理者だけが決定できます'; end if;
  if p.kind <> 'date' or p.decided_option_id is not null then raise exception 'この日程調整は決定できません'; end if;
  select * into o from poll_options where id = p_option and poll_id = p_poll;
  if not found then raise exception '候補日が見つかりません'; end if;
  t := coalesce(nullif(regexp_replace(p.title, 'の?日程調整$', ''), ''), p.title);
  insert into events (circle_id, type, title, date, start_time, description, created_by)
    values (p.circle_id, 'event', t, o.date, o.start_time, p.description, auth.uid())
    returning id into eid;
  -- ○→参加、△→未定、×→不参加
  insert into event_responses (event_id, user_id, status)
    select eid, v.user_id, case v.value when 'o' then 'yes' when 't' then 'maybe' else 'no' end
    from poll_votes v where v.option_id = p_option
  on conflict (event_id, user_id) do update set status = excluded.status;
  update polls set decided_option_id = p_option, decided_event_id = eid where id = p_poll;
  perform queue_notification(p.circle_id,
    '✅「' || t || '」は ' || jp_date(o.date) || coalesce(' ' || to_char(o.start_time, 'HH24:MI'), '')
    || ' に決まりました！カレンダーに追加したので、出欠を回答してください');
  return eid;
end $$;

-------------------------------------------------------------------------------
-- 外部カレンダー連携（トークンを知っている人だけが読める）
-------------------------------------------------------------------------------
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
    join circle_members m on m.circle_id = e.circle_id and m.user_id = f.user_id
    where r.status = 'yes' or (f.include_maybe and r.status in ('maybe','wait'))
    union all
    select pe.id::text, pe.title, pe.date, pe.start_time, pe.end_time, '', pe.memo, null
    from personal_events pe
    where f.include_personal and pe.user_id = f.user_id;
end $$;
grant execute on function public.calendar_feed(text) to anon, authenticated;

create or replace function public.reset_calendar_token()
returns text language plpgsql security definer set search_path = public as $$
declare
  t text := encode(gen_random_bytes(18), 'hex');
begin
  insert into calendar_feeds (user_id, token) values (auth.uid(), t)
  on conflict (user_id) do update set token = t;
  return t;
end $$;
