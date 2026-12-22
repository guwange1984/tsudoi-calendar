-------------------------------------------------------------------------------
-- 予定・サークルを削除したとき、チャットの画像も消す
--
-- Supabase では SQL から画像のファイルを直接消せない（Storage の API を通す決まり）。
-- そこで次の2段階で消す。
--   1. 予定が消えるとき（サークルの削除で一緒に消える予定も含む）、
--      その予定の画像を「ごみ箱」（chat_trash）に入れる。消した本人の分として記録する
--   2. 画面がごみ箱の中身を受け取り、Storage の API で消す。
--      ごみ箱に入っている画像は、記録された本人なら消せる
-- 途中で画面を閉じても、ごみ箱に残った分は次に開いたときに消える
-------------------------------------------------------------------------------

create table if not exists public.chat_trash (
  path text primary key,
  user_id uuid,
  created_at timestamptz not null default now()
);
alter table public.chat_trash enable row level security;
-- 直接は読み書きさせない（下の関数を通してだけ使う）
revoke all on public.chat_trash from public, anon, authenticated;

-- 1. 予定が消える直前に、その予定の画像をごみ箱へ
create or replace function public.trash_event_chat_files()
returns trigger language plpgsql security definer set search_path = public, storage as $$
begin
  insert into public.chat_trash (path, user_id)
  select o.name, coalesce(auth.uid(), nullif(o.owner_id, '')::uuid)
    from storage.objects o
   where o.bucket_id = 'chat' and split_part(o.name, '/', 1) = old.id::text
  on conflict (path) do update set user_id = excluded.user_id;
  return old;
end $$;

drop trigger if exists trash_event_chat_files on public.events;
create trigger trash_event_chat_files before delete on public.events
  for each row execute function public.trash_event_chat_files();

-- 2. 自分が消してよいごみ箱の画像（すでに消えたものは片付けてから返す）
create or replace function public.my_chat_trash()
returns setof text language plpgsql security definer set search_path = public, storage as $$
begin
  delete from public.chat_trash t
   where t.user_id = auth.uid()
     and not exists (select 1 from storage.objects o where o.bucket_id = 'chat' and o.name = t.path);
  return query select t.path from public.chat_trash t where t.user_id = auth.uid() order by t.path limit 1000;
end $$;
revoke execute on function public.my_chat_trash() from public, anon;
grant execute on function public.my_chat_trash() to authenticated;

create or replace function public.chat_file_trashed(p_name text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.chat_trash t where t.path = p_name and t.user_id = auth.uid());
$$;
revoke execute on function public.chat_file_trashed(text) from public, anon;
grant execute on function public.chat_file_trashed(text) to authenticated;

-- 画像を消せる人：投稿した本人、予定を管理できる人、ごみ箱に記録された本人
drop policy if exists chat_files_delete on storage.objects;
create policy chat_files_delete on storage.objects for delete to authenticated
  using (bucket_id = 'chat' and (
    owner_id = auth.uid()::text
    or public.can_manage_event(public.chat_file_event(name))
    or public.chat_file_trashed(name)));

-- これまでに予定やサークルを消して残ってしまった画像も、ごみ箱へ入れる
-- （投稿した本人が次にアプリを開いたときに消える）
insert into public.chat_trash (path, user_id)
select o.name, nullif(o.owner_id, '')::uuid
  from storage.objects o
 where o.bucket_id = 'chat'
   and not exists (select 1 from public.events e where e.id::text = split_part(o.name, '/', 1))
on conflict (path) do nothing;
