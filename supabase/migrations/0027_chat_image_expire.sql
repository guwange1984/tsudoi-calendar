-------------------------------------------------------------------------------
-- チャットの画像は、予定の日から90日たったら消す
--
-- ・毎日 4:10（日本時間）に、予定の日から90日を過ぎたチャットの画像を「ごみ箱」
--   （0025 の chat_trash）に入れ、書き込みには「保存期間切れ」の印を付ける
-- ・期限切れの画像は誰の分とも決めずにごみ箱に入れ、ログインした人の画面が
--   少しずつ Storage から消す（消せるのはごみ箱に入った画像だけ）
-- ・書き込みの文章は残る
-------------------------------------------------------------------------------

-- 書き込みに「画像は保存期間切れで消えた」印
alter table public.event_comments add column if not exists image_expired boolean not null default false;
alter table public.event_comments drop constraint if exists event_comments_body_len;
alter table public.event_comments add constraint event_comments_body_len
  check (char_length(body) <= 2000 and (char_length(btrim(body)) > 0 or image_path is not null or image_expired));

-- 期限切れの画像を探して、ごみ箱へ
create or replace function public.expire_chat_images()
returns void language plpgsql security definer set search_path = public, storage as $$
declare
  limit_day date := (now() at time zone 'Asia/Tokyo')::date - 90;
begin
  insert into public.chat_trash (path, user_id)
  select o.name, null
    from storage.objects o
    join public.events e on e.id::text = split_part(o.name, '/', 1)
   where o.bucket_id = 'chat' and e.date < limit_day
  on conflict (path) do nothing;

  update public.event_comments c
     set image_path = null, image_expired = true
    from public.events e
   where c.event_id = e.id and e.date < limit_day and c.image_path is not null;
end $$;
revoke execute on function public.expire_chat_images() from public, anon, authenticated;

-- ごみ箱：自分の分に加えて、誰の分でもない（期限切れの）画像も少しずつ受け持つ
create or replace function public.my_chat_trash()
returns setof text language plpgsql security definer set search_path = public, storage as $$
begin
  delete from public.chat_trash t
   where (t.user_id = auth.uid() or t.user_id is null)
     and not exists (select 1 from storage.objects o where o.bucket_id = 'chat' and o.name = t.path);
  return query
    (select t.path from public.chat_trash t where t.user_id = auth.uid() order by t.path limit 1000)
    union all
    (select t.path from public.chat_trash t where t.user_id is null order by t.created_at, t.path limit 200);
end $$;
revoke execute on function public.my_chat_trash() from public, anon;
grant execute on function public.my_chat_trash() to authenticated;

create or replace function public.chat_file_trashed(p_name text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.chat_trash t
                  where t.path = p_name and (t.user_id = auth.uid() or t.user_id is null));
$$;
revoke execute on function public.chat_file_trashed(text) from public, anon;
grant execute on function public.chat_file_trashed(text) to authenticated;

-- 毎日 19:10 UTC（日本時間 4:10）に実行
do $$
begin
  perform cron.unschedule('tsudoi-chat-expire');
exception when others then null;
end $$;
select cron.schedule('tsudoi-chat-expire', '10 19 * * *', $$select public.expire_chat_images();$$);

-- いま期限切れになっている分を、すぐに片付ける
select public.expire_chat_images();
