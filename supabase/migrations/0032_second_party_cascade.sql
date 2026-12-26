-- 0032：一次会（つながりの元）を消したら、二次会・三次会…もまとめて消えるようにする
-- 0031 の最初の版を実行した場合、元の予定を消しても、つづきの会が残ってしまう（つながりが外れるだけ）。
-- その決まりを「まとめて消える」に切り替える。何度実行してもかまいません。
do $$
declare
  c text;
begin
  -- events.parent_event_id についている外部キーを探して外す（名前が違っても見つける）
  for c in
    select con.conname from pg_constraint con
    join pg_attribute a on a.attrelid = con.conrelid and a.attnum = any(con.conkey)
    where con.conrelid = 'public.events'::regclass and con.contype = 'f' and a.attname = 'parent_event_id'
  loop
    execute format('alter table public.events drop constraint %I', c);
  end loop;
end $$;
alter table public.events add constraint events_parent_event_id_fkey
  foreign key (parent_event_id) references public.events(id) on delete cascade;
