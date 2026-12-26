-- 0031：二次会
-- ・予定の詳細の「＋ 二次会を作る」で、一次会につながった予定（二次会）を作れるようにする。三次会・四次会…と続けてつなげられる
-- ・二次会も、はじめは一次会と同じ相手に見せ、ふつうの予定と同じようにDiscordにお知らせが流れる
-- ・一次会（つながりの元）を消すと、二次会・三次会…もまとめて消える
-- ・一部の人だけに見せる二次会にしたときは、Discordに流れない代わりに、その人たちにプッシュ通知で知らせる

-- 一次会を消すと、つながっている二次会・三次会…もまとめて消える（二次会を消すと、三次会以降が消える）
alter table public.events add column if not exists parent_event_id uuid references public.events(id) on delete cascade;
create index if not exists events_parent on public.events (parent_event_id) where parent_event_id is not null;

-- 予定が見える人（作った本人以外）に「新しい予定」をプッシュ通知で知らせる
-- 二次会を作ったあとに画面から呼ぶ。作った人・管理者・編集できる人だけが呼べる
create or replace function public.notify_event_people(p_event uuid)
returns int language plpgsql security definer set search_path = public as $$
declare
  ev events;
  parent events;
  n int;
  t text;
begin
  select * into ev from events where id = p_event;
  if ev.id is null or not can_manage_event(p_event) then raise exception 'この予定のお知らせは送れません'; end if;
  if ev.parent_event_id is not null then select * into parent from events where id = ev.parent_event_id; end if;
  t := case when parent.id is not null then '🍻 「' || parent.title || '」のつづきのお知らせ' else '📅 新しい予定' end;

  insert into push_queue (user_id, title, body, url, dedupe_key)
  select m.user_id, t,
         '「' || ev.title || '」' || jp_date(ev.date) || ' ' || jp_time_range(ev.start_time, ev.end_time)
           || case when ev.place <> '' then '・' || ev.place else '' end || '　出欠を答えてください',
         '/?event=' || ev.id,
         'newev:' || ev.id || ':' || m.user_id
  from circle_members m
  join reminder_prefs pr on pr.user_id = m.user_id
  where m.circle_id = ev.circle_id
    and m.user_id <> auth.uid()
    and pr.push_enabled
    and exists (select 1 from push_subscriptions s where s.user_id = m.user_id)
    and can_see_event_as(ev.id, m.user_id)
  on conflict do nothing;
  get diagnostics n = row_count;

  -- 5分ごとの定期実行を待たずに、すぐ送る（失敗しても止めない）
  begin
    perform dispatch_push();
  exception when others then null;
  end;
  return n;
end $$;
revoke execute on function public.notify_event_people(uuid) from public, anon;
grant execute on function public.notify_event_people(uuid) to authenticated;
