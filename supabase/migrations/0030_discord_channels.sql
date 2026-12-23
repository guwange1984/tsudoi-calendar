-- 0030：Discordのお知らせに「@everyone」を付ける／追加の告知チャンネル／予定の説明文を載せる
-- ・予定を作るときに「@everyone を付ける」を選べる（付くのは最初のお知らせだけ。リマインドには付けない）
-- ・サークルの設定で、基本の告知チャンネルのほかに「追加のチャンネル」（名前とウェブフックURL）を登録できる
-- ・予定を作るときに追加のチャンネルを選ぶと、基本のチャンネルと同時に、そのチャンネルにも最初のお知らせを送る
-- ・新しい予定のお知らせに、予定の説明文（詳細）も載せる
-- グループや一部の人だけの予定は、これまでどおり、どのチャンネルにも流しません。

-------------------------------------------------------------------------------
-- 追加のチャンネル（ウェブフックURLは管理者だけが見られる）
-------------------------------------------------------------------------------
create table if not exists public.circle_channels (
  id uuid primary key default gen_random_uuid(),
  circle_id uuid not null references public.circles(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 40),
  webhook_url text not null check (webhook_url ~ '^https://(discord\.com|discordapp\.com|ptb\.discord\.com|canary\.discord\.com)/api/webhooks/'),
  created_at timestamptz not null default now()
);
create index if not exists circle_channels_circle on public.circle_channels (circle_id);
alter table public.circle_channels enable row level security;
revoke all on public.circle_channels from anon, authenticated;
grant select, insert, update, delete on public.circle_channels to authenticated;
drop policy if exists circle_channels_admin on public.circle_channels;
create policy circle_channels_admin on public.circle_channels for all
  using (public.is_admin(circle_id)) with check (public.is_admin(circle_id));

-- 予定を作る人（メンバー）には、チャンネルの名前だけを見せる
create or replace function public.circle_channel_list(p_circle uuid)
returns table (id uuid, name text) language sql stable security definer set search_path = public as $$
  select c.id, c.name from circle_channels c
  where c.circle_id = p_circle and is_member(p_circle)
  order by c.created_at, c.id;
$$;
revoke execute on function public.circle_channel_list(uuid) from public, anon;
grant execute on function public.circle_channel_list(uuid) to authenticated;

-------------------------------------------------------------------------------
-- 予定ごとの選択と、お知らせごとの送り先
-------------------------------------------------------------------------------
alter table public.events add column if not exists notify_everyone boolean not null default false;
alter table public.events add column if not exists notify_channels uuid[] not null default '{}';
alter table public.notifications add column if not exists mention_everyone boolean not null default false;
alter table public.notifications add column if not exists channel_id uuid references public.circle_channels(id) on delete cascade;

-------------------------------------------------------------------------------
-- 新しい予定のお知らせ（0018 の内容に、@everyone と追加のチャンネルを足す）
-------------------------------------------------------------------------------
create or replace function public.on_event_created()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  c circles;
  link text := coalesce(app_link('/?event=' || new.id), '');
  msg text;
  ch record;
  -- 説明文（長いときは途中まで。Discordの1回の投稿は2000文字まで）
  desc_part text := case when btrim(coalesce(new.description, '')) <> ''
    then E'\n\n' || case when char_length(new.description) > 800 then left(new.description, 800) || '…' else new.description end || E'\n'
    else '' end;
begin
  select * into c from circles where id = new.circle_id;
  if new.series_index <> 0 or not new.audience_all then return new; end if;
  if new.series_id is not null then
    msg := '📅 新しい予定「' || new.title || '」' || new.repeat_label || '・' || jp_time_range(new.start_time, new.end_time)
      || '（初回 ' || jp_date(new.date) || '）'
      || case when new.place <> '' then E'\n場所：' || new.place else '' end
      || desc_part
      || E'\n参加の回答はカレンダーからどうぞ' || case when link <> '' then E'\n👉 ' || link else '' end;
  else
    msg := '📅 新しい予定「' || new.title || '」' || jp_date(new.date) || ' ' || jp_time_range(new.start_time, new.end_time)
      || case when new.place <> '' then E'\n場所：' || new.place else '' end
      || case when new.capacity is not null then E'\n定員' || new.capacity || '人' else '' end
      || case when new.rsvp_by is not null then '・出欠締め切り ' || jp_date(new.rsvp_by) else '' end
      || desc_part
      || E'\n参加の回答はカレンダーからどうぞ' || case when link <> '' then E'\n👉 ' || link else '' end;
  end if;
  if new.notify_everyone then msg := '@everyone ' || msg; end if;
  -- 基本の告知チャンネル（サークルの設定で「新しい予定を投稿する」がオンのとき）
  if c.notify_new_event then
    insert into notifications (circle_id, body, mention_everyone) values (new.circle_id, msg, new.notify_everyone);
  end if;
  -- 選んだ追加のチャンネル（同じサークルのものだけ）
  for ch in select id from circle_channels where circle_id = new.circle_id and id = any(new.notify_channels) loop
    insert into notifications (circle_id, body, mention_everyone, channel_id) values (new.circle_id, msg, new.notify_everyone, ch.id);
  end loop;
  return new;
end $$;

-------------------------------------------------------------------------------
-- 送信：追加のチャンネルのお知らせはそのチャンネルへ。@everyone は付けたものだけ効かせる
-------------------------------------------------------------------------------
create or replace function public.dispatch_notifications()
returns int language plpgsql security definer set search_path = public, extensions as $$
declare
  n record;
  cnt int := 0;
begin
  for n in
    select x.id, x.body, x.mention_everyone, x.channel_id,
           case when x.channel_id is not null then ch.webhook_url else s.webhook_url end as webhook_url
    from notifications x
    join circle_secrets s on s.circle_id = x.circle_id
    left join circle_channels ch on ch.id = x.channel_id
    where x.sent_at is null and x.send_error is null
    order by x.created_at
    limit 50
    for update of x skip locked
  loop
    if n.webhook_url is null then
      -- Discordとつながっていないサークル（チャンネル）は送らない（記録だけ残す）
      continue;
    end if;
    perform net.http_post(
      url := n.webhook_url,
      body := jsonb_build_object(
        'username', 'つどいBot',
        'content', left(n.body, 1900),
        'allowed_mentions', jsonb_build_object('parse',
          case when n.mention_everyone then jsonb_build_array('everyone') else jsonb_build_array() end)),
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
