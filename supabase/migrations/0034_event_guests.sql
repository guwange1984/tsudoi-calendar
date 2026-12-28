-- 0034：予定ごとにゲストを招待する
-- ・予定の詳細の「🔗 この予定にゲストを招待」で、その予定だけの招待リンクを作れる
--   （作れるのは、予定を作った人・管理者・編集できる人）
-- ・リンクから入った人は、サークルにいなければ「ゲスト」として入り、その予定と、
--   つながっている二次会・三次会…だけが見える（出欠を答え、チャットに書き込める）
-- ・あとから二次会を作ったときも、一次会のゲストはそのまま二次会のゲストになる
-- 0019・0031 より後に実行してください。何度実行してもかまいません。

-------------------------------------------------------------------------------
-- 予定ごとのゲスト
-------------------------------------------------------------------------------
create table if not exists public.event_guests (
  event_id uuid not null references public.events(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  added_at timestamptz not null default now(),
  primary key (event_id, user_id)
);
create index if not exists event_guests_user on public.event_guests (user_id);
alter table public.event_guests enable row level security;
revoke all on public.event_guests from anon, authenticated;
grant select on public.event_guests to authenticated;
drop policy if exists event_guests_select on public.event_guests;
create policy event_guests_select on public.event_guests for select using (public.can_see_event(event_id));

-- 「見せる相手」に入っているか：見せる相手の人・グループに加えて、予定ごとのゲストも
create or replace function public.event_listed(eid uuid, uid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from event_audience a where a.event_id = eid
    and (a.user_id = uid or (a.group_id is not null and in_group(a.group_id, uid))))
  or exists (select 1 from event_guests g where g.event_id = eid and g.user_id = uid);
$$;

-- 名前が見えるか：予定ごとのゲストは、その予定の作った人・答えた人・書き込んだ人・ほかのゲストの名前が見える
create or replace function public.shares_circle(other uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select other = auth.uid() or exists (
    select 1 from circle_members a join circle_members b on a.circle_id = b.circle_id
    where a.user_id = auth.uid() and b.user_id = other
      and (a.role <> 'guest' or shares_group(a.circle_id, auth.uid(), other)))
  or exists (
    select 1 from event_guests g join events e on e.id = g.event_id
    where g.user_id = auth.uid()
      and (e.created_by = other
        or exists (select 1 from event_responses r where r.event_id = e.id and r.user_id = other)
        or exists (select 1 from event_comments c where c.event_id = e.id and c.user_id = other)
        or exists (select 1 from event_guests g2 where g2.event_id = e.id and g2.user_id = other)));
$$;

-------------------------------------------------------------------------------
-- 招待リンク（予定ごとに1つ）
-------------------------------------------------------------------------------
create table if not exists public.event_invites (
  event_id uuid primary key references public.events(id) on delete cascade,
  code text not null unique,
  created_by uuid default auth.uid() references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  uses int not null default 0
);
alter table public.event_invites enable row level security;
revoke all on public.event_invites from anon, authenticated;

create or replace function public.event_invite_code(p_event uuid, p_regen boolean default false)
returns text language plpgsql security definer set search_path = public as $$
declare c text;
begin
  if not can_manage_event(p_event) then raise exception 'この予定の招待リンクは作れません'; end if;
  select code into c from event_invites where event_id = p_event;
  if c is null or p_regen then
    loop
      c := 'E' || new_invite_code();
      exit when not exists (select 1 from event_invites where code = c);
    end loop;
    insert into event_invites (event_id, code, created_by) values (p_event, c, auth.uid())
    on conflict (event_id) do update set code = excluded.code, created_by = excluded.created_by, created_at = now(), uses = 0;
  end if;
  return c;
end $$;
revoke execute on function public.event_invite_code(uuid, boolean) from public, anon;
grant execute on function public.event_invite_code(uuid, boolean) to authenticated;

-- 招待画面に出す内容（ログイン前でも見られる。予定の名前・日時とサークル名だけ）
create or replace function public.event_invite_info(p_code text)
returns table (event_id uuid, title text, date date, start_time time, end_time time, place text,
               circle_id uuid, circle_name text, color int, parts int, my_role text)
language sql stable security definer set search_path = public as $$
  with recursive chain as (
    select e.id from event_invites i join events e on e.id = i.event_id where i.code = upper(trim(p_code))
    union all
    select k.id from events k join chain on k.parent_event_id = chain.id
  )
  select e.id, e.title, e.date, e.start_time, e.end_time, e.place, c.id, c.name, c.color,
         (select count(*)::int from chain),
         (select role from circle_members cm where cm.circle_id = c.id and cm.user_id = auth.uid())
  from event_invites i join events e on e.id = i.event_id join circles c on c.id = e.circle_id
  where i.code = upper(trim(p_code));
$$;
grant execute on function public.event_invite_info(text) to anon, authenticated;

-- 予定の招待リンクから入る：サークルにいなければゲストとして入り、その予定とつづきの会のゲストになる
create or replace function public.join_event(p_code text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  i event_invites;
  ev events;
begin
  if auth.uid() is null then raise exception 'ログインしてください'; end if;
  select * into i from event_invites where code = upper(trim(p_code)) for update;
  if not found then raise exception 'この招待リンクは使えません（新しくなったか、予定が削除された可能性があります）'; end if;
  select * into ev from events where id = i.event_id;
  if not exists (select 1 from circle_members where circle_id = ev.circle_id and user_id = auth.uid()) then
    insert into circle_members (circle_id, user_id, role) values (ev.circle_id, auth.uid(), 'guest');
  end if;
  insert into event_guests (event_id, user_id)
  with recursive chain as (
    select ev.id as id
    union all
    select k.id from events k join chain on k.parent_event_id = chain.id
  )
  select id, auth.uid() from chain
  on conflict do nothing;
  update event_invites set uses = uses + 1 where event_id = i.event_id;
  return ev.id;
end $$;
revoke execute on function public.join_event(text) from public, anon;
grant execute on function public.join_event(text) to authenticated;

-------------------------------------------------------------------------------
-- あとから二次会を作ったとき、一次会のゲストを二次会のゲストにもする
-------------------------------------------------------------------------------
create or replace function public.copy_event_guests()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.parent_event_id is not null then
    insert into event_guests (event_id, user_id)
    select new.id, g.user_id from event_guests g where g.event_id = new.parent_event_id
    on conflict do nothing;
  end if;
  return new;
end $$;
drop trigger if exists events_copy_guests on public.events;
create trigger events_copy_guests after insert on public.events
  for each row execute function public.copy_event_guests();
