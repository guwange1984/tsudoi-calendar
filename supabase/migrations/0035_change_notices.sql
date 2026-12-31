-- 0035：予定を変更・削除したときに、Discordへお知らせするかを選べるようにする
-- ・予定を編集するときの「📣 変更をDiscordでお知らせする」、削除するときの「📣 削除をDiscordでお知らせする」に
--   チェックを入れたときだけ、基本の告知チャンネルに流す（はじめはオフ）
-- ・「サークルのみんな」向けの予定だけ（一部の人だけの予定は、これまでどおり流さない）
-- ・削除のお知らせは、お知らせを積んでから同じ処理の中で削除する（削除だけ失敗して、お知らせだけ流れることがないように）
-- 0018 より後に実行してください。何度実行してもかまいません。

create or replace function public.notify_event_change(p_event uuid, p_kind text, p_changes text default '', p_all boolean default false)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  ev events;
  link text;
  msg text;
  cnt int;
begin
  select * into ev from events where id = p_event;
  if ev.id is null or not can_manage_event(p_event) then raise exception 'この予定は変えられません'; end if;
  if p_kind not in ('update', 'delete') then raise exception 'お知らせの種類が正しくありません'; end if;

  if ev.audience_all then
    if p_kind = 'update' then
      link := coalesce(app_link('/?event=' || ev.id), '');
      msg := '✏️ 予定が変更されました「' || ev.title || '」' || jp_date(ev.date) || ' ' || jp_time_range(ev.start_time, ev.end_time)
        || case when ev.place <> '' then E'\n場所：' || ev.place else '' end
        || case when btrim(coalesce(p_changes, '')) <> '' then E'\n変わったところ：' || left(btrim(p_changes), 200) else '' end
        || case when link <> '' then E'\n👉 ' || link else '' end;
    else
      select count(*) into cnt from events
       where p_all and ev.series_id is not null and series_id = ev.series_id and date >= ev.date;
      msg := '🗑 予定が中止になりました「' || ev.title || '」'
        || case when cnt > 1 then jp_date(ev.date) || ' 以降の繰り返し（' || cnt || '回）'
                else jp_date(ev.date) || ' ' || jp_time_range(ev.start_time, ev.end_time) end;
    end if;
    insert into notifications (circle_id, body) values (ev.circle_id, left(msg, 1900));
  end if;

  if p_kind = 'delete' then
    -- つづきの会（二次会など）は 0032 の決まりで一緒に消える
    delete from events e
     where e.id = ev.id
        or (p_all and ev.series_id is not null and e.series_id = ev.series_id and e.date >= ev.date and can_manage_event(e.id));
  end if;
  return ev.audience_all;
end $$;
revoke execute on function public.notify_event_change(uuid, text, text, boolean) from public, anon;
grant execute on function public.notify_event_change(uuid, text, text, boolean) to authenticated;
