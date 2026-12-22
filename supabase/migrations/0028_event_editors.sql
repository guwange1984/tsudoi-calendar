-- 0028：予定ごとに「編集できる人」をあとから足せるようにする
-- 主催ではない人が予定を立てたときなどに、作った人・管理者・すでに編集できる人が、
-- ほかのメンバーに編集の権限を渡せます（予定の詳細の「✏️ 編集できる人」から）。
-- 編集できる人は、作った人と同じように、予定の編集・削除・会費のチェック・チャットの書き込みの削除ができます。

create table if not exists public.event_editors (
  event_id uuid not null references public.events(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  added_by uuid default auth.uid() references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (event_id, user_id)
);
create index if not exists event_editors_user on public.event_editors (user_id);
alter table public.event_editors enable row level security;
revoke all on public.event_editors from anon, authenticated;
grant select on public.event_editors to authenticated;
drop policy if exists event_editors_select on public.event_editors;
create policy event_editors_select on public.event_editors for select using (public.can_see_event(event_id));

-- 管理できる人＝見られる人のうち、作った人・管理者・編集できる人
create or replace function public.can_manage_event(eid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from events e where e.id = eid and can_see_event(e.id)
    and (e.created_by = auth.uid() or public.is_admin(e.circle_id)
      or exists (select 1 from event_editors ed where ed.event_id = e.id and ed.user_id = auth.uid())));
$$;

drop policy if exists events_update on public.events;
drop policy if exists events_delete on public.events;
create policy events_update on public.events for update
  using (public.can_manage_event(id))
  with check (public.is_member(circle_id));
create policy events_delete on public.events for delete
  using (public.can_manage_event(id));

-- 編集できる人を足す・外す（繰り返しの予定は、この回以降にまとめて）
create or replace function public.set_event_editor(p_event uuid, p_user uuid, p_on boolean, p_series boolean default false)
returns int language plpgsql security definer set search_path = public as $$
declare
  ev events;
  n int := 0;
  r record;
begin
  select * into ev from events where id = p_event;
  if ev.id is null or not can_manage_event(p_event) then raise exception 'この予定の編集できる人は変えられません'; end if;
  if p_user = ev.created_by and not p_on then raise exception '作った人は外せません'; end if;
  if p_on and not is_member_as(ev.circle_id, p_user) then raise exception 'サークルのメンバー（ゲスト以外）だけを選べます'; end if;
  for r in
    select e.id from events e
    where e.id = p_event
       or (p_series and ev.series_id is not null and e.series_id = ev.series_id and e.date >= ev.date)
  loop
    if p_on then
      if can_see_event_as(r.id, p_user) then
        insert into event_editors (event_id, user_id) values (r.id, p_user) on conflict do nothing;
        n := n + 1;
      end if;
    else
      delete from event_editors where event_id = r.id and user_id = p_user;
      n := n + 1;
    end if;
  end loop;
  if p_on and n = 0 then raise exception 'その人はこの予定を見られないため、選べません'; end if;
  return n;
end $$;
revoke execute on function public.set_event_editor(uuid, uuid, boolean, boolean) from public, anon;
grant execute on function public.set_event_editor(uuid, uuid, boolean, boolean) to authenticated;
