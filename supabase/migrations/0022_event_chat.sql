-- 0022：イベントごとのチャット
-- ・改行できる長めの文章（2000文字まで）・画像の添付・返信・投稿ごとのスタンプ
-- ・既読の記録（未読の件数を出すため）と、チャットの一覧
-- 見えるのは、そのイベントが見える人だけ（ゲストを含む）。今までの「コメント」がそのままチャットになります。

-------------------------------------------------------------------------------
-- 投稿（今までの event_comments を広げる）
-------------------------------------------------------------------------------
alter table public.event_comments drop constraint if exists event_comments_body_check;
alter table public.event_comments add column if not exists reply_to uuid references public.event_comments(id) on delete set null;
alter table public.event_comments add column if not exists image_path text;
alter table public.event_comments drop constraint if exists event_comments_body_len;
alter table public.event_comments add constraint event_comments_body_len
  check (char_length(body) <= 2000 and (char_length(btrim(body)) > 0 or image_path is not null));
create index if not exists event_comments_event_time on public.event_comments (event_id, created_at);

-- 投稿がどのイベントのものか（ポリシー用）
create or replace function public.comment_event(cid uuid)
returns uuid language sql stable security definer set search_path = public as $$
  select event_id from event_comments where id = cid;
$$;
revoke execute on function public.comment_event(uuid) from public, anon;
grant execute on function public.comment_event(uuid) to authenticated;

-- 返信先は同じイベントの投稿だけ
create or replace function public.check_comment_reply()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.reply_to is not null and comment_event(new.reply_to) is distinct from new.event_id then
    raise exception '返信先の投稿が見つかりません';
  end if;
  return new;
end $$;
drop trigger if exists event_comments_reply on public.event_comments;
create trigger event_comments_reply before insert on public.event_comments
  for each row execute function public.check_comment_reply();

-------------------------------------------------------------------------------
-- 投稿ごとのスタンプ
-------------------------------------------------------------------------------
create table if not exists public.comment_reactions (
  comment_id uuid not null references public.event_comments(id) on delete cascade,
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  emoji text not null check (char_length(emoji) between 1 and 16),
  created_at timestamptz not null default now(),
  primary key (comment_id, user_id, emoji)
);
alter table public.comment_reactions enable row level security;
drop policy if exists creact_select on public.comment_reactions;
drop policy if exists creact_insert on public.comment_reactions;
drop policy if exists creact_delete on public.comment_reactions;
create policy creact_select on public.comment_reactions for select
  using (public.can_see_event(public.comment_event(comment_id)));
create policy creact_insert on public.comment_reactions for insert
  with check (user_id = auth.uid() and public.can_see_event(public.comment_event(comment_id)));
create policy creact_delete on public.comment_reactions for delete using (user_id = auth.uid());
grant select, insert, delete on public.comment_reactions to authenticated;

-------------------------------------------------------------------------------
-- 既読
-------------------------------------------------------------------------------
create table if not exists public.chat_reads (
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  event_id uuid not null references public.events(id) on delete cascade,
  read_at timestamptz not null default now(),
  primary key (user_id, event_id)
);
alter table public.chat_reads enable row level security;
drop policy if exists chat_reads_own on public.chat_reads;
create policy chat_reads_own on public.chat_reads for all using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update on public.chat_reads to authenticated;

-- 今までのコメントは「読んだ」ことにする（入れた直後に未読が山ほど出ないように）
insert into public.chat_reads (user_id, event_id, read_at)
select m.user_id, ev.id, now()
from (select distinct event_id from public.event_comments) c
join public.events ev on ev.id = c.event_id
join public.circle_members m on m.circle_id = ev.circle_id
where public.can_see_event_as(ev.id, m.user_id)
on conflict do nothing;

create or replace function public.mark_chat_read(p_event uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or not can_see_event(p_event) then return; end if;
  insert into chat_reads (user_id, event_id, read_at) values (auth.uid(), p_event, now())
  on conflict (user_id, event_id) do update set read_at = now();
end $$;
revoke execute on function public.mark_chat_read(uuid) from public, anon;
grant execute on function public.mark_chat_read(uuid) to authenticated;

-------------------------------------------------------------------------------
-- チャットの一覧：参加予定のイベントと、最近書き込みがあったイベント
-- （1週間前より新しい予定のうち、自分に見えるもの）
-------------------------------------------------------------------------------
create or replace function public.my_chats()
returns table (event_id uuid, total int, unread int, last_at timestamptz, last_user uuid, last_body text, last_image boolean)
language sql stable security definer set search_path = public as $$
  with ev as (
    select e.id from events e
    where e.date >= current_date - 7
      and can_see_event(e.id)
      and (e.created_by = auth.uid()
        or exists (select 1 from event_responses r where r.event_id = e.id and r.user_id = auth.uid() and r.status in ('yes','maybe','wait'))
        or exists (select 1 from event_comments c where c.event_id = e.id))
  )
  select ev.id,
    (select count(*)::int from event_comments c where c.event_id = ev.id),
    (select count(*)::int from event_comments c where c.event_id = ev.id and c.user_id <> auth.uid()
       and c.created_at > coalesce((select read_at from chat_reads cr where cr.event_id = ev.id and cr.user_id = auth.uid()), '-infinity')),
    l.created_at, l.user_id, left(l.body, 80), l.image_path is not null
  from ev
  left join lateral (select * from event_comments c where c.event_id = ev.id order by c.created_at desc limit 1) l on true;
$$;
revoke execute on function public.my_chats() from public, anon;
grant execute on function public.my_chats() to authenticated;

-------------------------------------------------------------------------------
-- 画像の置き場所（Supabase Storage・非公開）
-- 置き方：chat/<イベントのID>/<ファイル名>。見られるのはイベントが見える人だけ
-------------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('chat', 'chat', false, 5242880, array['image/jpeg','image/png','image/webp','image/gif'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create or replace function public.chat_file_event(p_name text)
returns uuid language plpgsql immutable as $$
begin
  return split_part(p_name, '/', 1)::uuid;
exception when others then
  return null;
end $$;
grant execute on function public.chat_file_event(text) to authenticated;

drop policy if exists chat_files_select on storage.objects;
drop policy if exists chat_files_insert on storage.objects;
drop policy if exists chat_files_delete on storage.objects;
create policy chat_files_select on storage.objects for select to authenticated
  using (bucket_id = 'chat' and public.can_see_event(public.chat_file_event(name)));
create policy chat_files_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'chat' and public.can_see_event(public.chat_file_event(name)));
create policy chat_files_delete on storage.objects for delete to authenticated
  using (bucket_id = 'chat' and (owner_id = auth.uid()::text or public.can_manage_event(public.chat_file_event(name))));
