-------------------------------------------------------------------------------
-- チャットの新着を、画面にすぐ届ける（Supabase Realtime）
-- 書き込みとスタンプの変更を Realtime に流す。誰に届くかは、ふだんの
-- 読み取りの決まり（行単位のアクセス制御）で決まるので、見られない予定の
-- 書き込みは届かない
-------------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'event_comments') then
    alter publication supabase_realtime add table public.event_comments;
  end if;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'comment_reactions') then
    alter publication supabase_realtime add table public.comment_reactions;
  end if;
end $$;
