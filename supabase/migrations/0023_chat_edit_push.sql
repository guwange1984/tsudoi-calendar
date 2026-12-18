-- 0023：チャットの書き込みの編集と、新しい書き込みのプッシュ通知
-- ・自分の書き込みの文章だけ直せる（直した書き込みには「編集済み」と出る）
-- ・新しい書き込みがあると、その予定に「参加・未定・キャンセル待ち」の人、作った人、
--   そのチャットに書き込んだことがある人へプッシュ通知を送る（通知の設定でオフにできる）
--   同じ予定のチャットは、1人あたり5分に1回まで

-------------------------------------------------------------------------------
-- 編集
-------------------------------------------------------------------------------
alter table public.event_comments add column if not exists edited_at timestamptz;

drop policy if exists comments_update on public.event_comments;
create policy comments_update on public.event_comments for update
  using (user_id = auth.uid() and public.can_see_event(event_id))
  with check (user_id = auth.uid() and public.can_see_event(event_id));
-- 直せるのは文章だけ
revoke update on public.event_comments from authenticated;
grant update (body) on public.event_comments to authenticated;

create or replace function public.on_comment_edit()
returns trigger language plpgsql as $$
begin
  if new.body is distinct from old.body then new.edited_at := now(); end if;
  return new;
end $$;
drop trigger if exists event_comments_edit on public.event_comments;
create trigger event_comments_edit before update on public.event_comments
  for each row execute function public.on_comment_edit();

-------------------------------------------------------------------------------
-- 通知の設定：チャットの新しい書き込み（はじめはオン）
-------------------------------------------------------------------------------
alter table public.reminder_prefs add column if not exists chat_push boolean not null default true;

-------------------------------------------------------------------------------
-- 新しい書き込みのプッシュ通知
-------------------------------------------------------------------------------
create or replace function public.on_comment_push()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  ev events;
  who text;
  msg text;
  slot text := floor(extract(epoch from now()) / 300)::bigint::text;
begin
  select * into ev from events where id = new.event_id;
  if ev.id is null then return new; end if;
  who := coalesce((select display_name from profiles where id = new.user_id), 'だれか');
  msg := regexp_replace(btrim(new.body), '\s+', ' ', 'g');
  if msg = '' then msg := '📷 画像'; end if;
  if char_length(msg) > 60 then msg := left(msg, 60) || '…'; end if;

  insert into push_queue (user_id, title, body, url, dedupe_key)
  select pr.user_id, '💬 ' || ev.title, who || '：' || msg, '/?chat=' || ev.id,
         'chat:' || ev.id || ':' || pr.user_id || ':' || slot
  from reminder_prefs pr
  where pr.push_enabled and pr.chat_push
    and pr.user_id <> new.user_id
    and exists (select 1 from push_subscriptions s where s.user_id = pr.user_id)
    and (ev.created_by = pr.user_id
      or exists (select 1 from event_responses r where r.event_id = ev.id and r.user_id = pr.user_id and r.status in ('yes','maybe','wait'))
      or exists (select 1 from event_comments c where c.event_id = ev.id and c.user_id = pr.user_id and c.id <> new.id))
    -- いまチャットを開いている人には送らない
    and not exists (select 1 from chat_reads cr where cr.event_id = ev.id and cr.user_id = pr.user_id and cr.read_at > now() - interval '1 minute')
    and can_see_event_as(ev.id, pr.user_id)
  on conflict do nothing;

  -- 5分ごとの定期実行を待たずに、すぐ送る（失敗しても書き込みは止めない）
  begin
    perform dispatch_push();
  exception when others then null;
  end;
  return new;
end $$;
drop trigger if exists event_comments_push on public.event_comments;
create trigger event_comments_push after insert on public.event_comments
  for each row execute function public.on_comment_push();
