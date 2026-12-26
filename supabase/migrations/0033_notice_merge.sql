-- 0033：一次会と二次会を一緒に作ったとき、Discordのお知らせを1件にまとめる
-- ・二次会（つづきの会）を作ったとき、一次会のお知らせがまだ送られていなければ、
--   一次会のお知らせの最後に「🍻 二次会：21:30〜23:00」とリンクを書き足して、1件にまとめる
-- ・一次会のお知らせがもう送られたあと（あとから「＋ 二次会を作る」で作ったとき）は、
--   これまでどおり二次会のお知らせを別に送る（「◯◯」のつづきだとわかる書き方にする）
-- 0030・0031 より後に実行してください。何度実行してもかまいません。

-- お知らせが、どの予定のものかを覚えておく
alter table public.notifications add column if not exists event_id uuid references public.events(id) on delete set null;
create index if not exists notifications_event on public.notifications (event_id) where event_id is not null;

create or replace function public.on_event_created()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  c circles;
  link text := coalesce(app_link('/?event=' || new.id), '');
  msg text;
  ch record;
  parent events;
  merged int := 0;
  -- 説明文（長いときは途中まで。Discordの1回の投稿は2000文字まで）
  desc_part text := case when btrim(coalesce(new.description, '')) <> ''
    then E'\n\n' || case when char_length(new.description) > 800 then left(new.description, 800) || '…' else new.description end || E'\n'
    else '' end;
begin
  select * into c from circles where id = new.circle_id;
  if new.series_index <> 0 or not new.audience_all then return new; end if;

  -- つづきの会（二次会など）：一次会のお知らせがまだ送られていなければ、そこに書き足して1件にまとめる
  if new.parent_event_id is not null then
    select * into parent from events where id = new.parent_event_id;
    update notifications
       set body = left(body || E'\n🍻 ' || new.title || '：' || jp_time_range(new.start_time, new.end_time)
                  || case when new.place <> '' and new.place is distinct from parent.place then '・' || new.place else '' end
                  || case when link <> '' then E'\n👉 ' || link else '' end, 1900)
     where event_id = new.parent_event_id and sent_at is null and send_error is null;
    get diagnostics merged = row_count;
    if merged > 0 then return new; end if;
  end if;

  if new.series_id is not null then
    msg := '📅 新しい予定「' || new.title || '」' || new.repeat_label || '・' || jp_time_range(new.start_time, new.end_time)
      || '（初回 ' || jp_date(new.date) || '）'
      || case when new.place <> '' then E'\n場所：' || new.place else '' end
      || desc_part
      || E'\n参加の回答はカレンダーからどうぞ' || case when link <> '' then E'\n👉 ' || link else '' end;
  elsif parent.id is not null then
    msg := '🍻 「' || parent.title || '」のつづき「' || new.title || '」' || jp_date(new.date) || ' ' || jp_time_range(new.start_time, new.end_time)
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
    insert into notifications (circle_id, body, mention_everyone, event_id) values (new.circle_id, msg, new.notify_everyone, new.id);
  end if;
  -- 選んだ追加のチャンネル（同じサークルのものだけ）
  for ch in select id from circle_channels where circle_id = new.circle_id and id = any(new.notify_channels) loop
    insert into notifications (circle_id, body, mention_everyone, channel_id, event_id) values (new.circle_id, msg, new.notify_everyone, ch.id, new.id);
  end loop;
  return new;
end $$;
