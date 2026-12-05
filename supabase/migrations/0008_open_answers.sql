-- つどいカレンダー: 回答は、日程調整を見られる人に名前つきで見える形にする
-- 0001〜0007 のあとに、SQL Editor で実行します。
--
-- 方針の変更（メンバーからのフィードバックによる）
-- ・回答ごとに「誰に見せるか」を選ぶ仕組みはやめる（来ないと思っていた人が来る、などの弊害が大きいため）
-- ・日程調整を見られる人には、その日程調整の相手全員の○△×と名前が見える
-- ・回答は人ごと・日時ごとに1つのまま。同じ枠を候補にした日程調整を一緒に見られる相手には、その回答が見える
-- ・日程調整そのものを誰に見せるか（全員・個人・グループ）は、これまでどおり選べる
-- ・ほかの予定との重なりは、これまでどおり本人の画面にだけ出る（予定の中身はほかの人に渡らない）

-- 空きが見える条件：見る人と回答した人の両方が見られる日程調整に、その日・その時間帯の候補がある
create or replace function public.avail_shared_as(aid uuid, uid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from availability a
    join poll_options o on o.date = a.date and o.slot = a.slot
    where a.id = aid
      and can_see_poll_as(o.poll_id, uid)
      and can_see_poll_as(o.poll_id, a.user_id));
$$;
revoke execute on function public.avail_shared_as(uuid, uuid) from public, anon, authenticated;

-- 「この日程調整で答えた候補」も、日程調整を見られる人に見せる（記名の一覧で、引き継いだ回答と区別するため）
drop policy poll_answer_slots_select on public.poll_answer_slots;
create policy poll_answer_slots_select on public.poll_answer_slots for select
  using (user_id = auth.uid() or public.can_see_poll(poll_id));

-- 回答の保存：見せる相手の指定は受け取っても使わない（古い画面から呼ばれても動くように引数は残す）
create or replace function public.set_availability(
  p_poll uuid, p_date date, p_slot smallint, p_value text,
  p_scope text default null, p_users uuid[] default null, p_groups uuid[] default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  p polls;
begin
  select * into p from polls where id = p_poll;
  if not found or not can_see_poll(p_poll) then raise exception 'この日程調整は見られません'; end if;
  if p.kind <> 'date' then raise exception '種類が違います'; end if;
  if not poll_open(p_poll) then raise exception '回答は締め切られています'; end if;
  if not exists (select 1 from poll_options where poll_id = p_poll and date = p_date and slot = p_slot) then
    raise exception 'この日程調整にない枠です';
  end if;
  if p_value is not null and p_value not in ('o','t','x') then raise exception '回答が正しくありません'; end if;

  if p_value is null then
    delete from availability where user_id = auth.uid() and date = p_date and slot = p_slot;
    delete from poll_answer_slots where user_id = auth.uid() and date = p_date and slot = p_slot;
    delete from poll_answers x where x.user_id = auth.uid()
      and not exists (select 1 from poll_answer_slots s where s.poll_id = x.poll_id and s.user_id = x.user_id);
    return;
  end if;

  insert into availability (user_id, date, slot, value, private) values (auth.uid(), p_date, p_slot, p_value, false)
  on conflict (user_id, date, slot) do update set value = excluded.value, private = false, updated_at = now();
  insert into poll_answer_slots (poll_id, user_id, date, slot) values (p_poll, auth.uid(), p_date, p_slot) on conflict do nothing;
  insert into poll_answers (poll_id, user_id) values (p_poll, auth.uid()) on conflict do nothing;
end $$;

-- 以前「自分だけ」にしていた回答も、ふつうの回答として扱う
update public.availability set private = false where private;

-- 決定：その日程調整で答えた人の○△×を出欠に入れる（ほかの日程調整から引き継いだだけの回答は入れず、本人に回答してもらう）
create or replace function public.decide_poll(p_poll uuid, p_option uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  p polls;
  o poll_options;
  eid uuid;
  t text;
  d date;
  st time;
  en time;
begin
  select * into p from polls where id = p_poll for update;
  if not can_manage_poll(p_poll) then raise exception '作成者か管理者だけが決定できます'; end if;
  if p.kind <> 'date' or p.decided_option_id is not null then raise exception 'この日程調整は決定できません'; end if;
  select * into o from poll_options where id = p_option and poll_id = p_poll;
  if not found then raise exception '候補日が見つかりません'; end if;
  t := coalesce(nullif(regexp_replace(p.title, 'の?日程調整$', ''), ''), p.title);
  d := case when o.slot = 6 then o.date + 1 else o.date end;
  st := coalesce(o.start_time, case when o.slot is not null then slot_start(o.slot) end);
  en := case when o.start_time is not null then o.end_time
             when o.slot is not null then slot_end(o.slot) end;
  insert into events (circle_id, type, title, date, start_time, end_time, slot, description, created_by, audience_all)
    values (p.circle_id, 'event', t, d, st, en, o.slot, p.description, auth.uid(), p.audience_all)
    returning id into eid;
  insert into event_audience (event_id, user_id, group_id)
    select eid, a.user_id, a.group_id from poll_audience a where a.poll_id = p_poll;
  if not p.audience_all and p.created_by is not null and p.created_by <> auth.uid() then
    insert into event_audience (event_id, user_id) values (eid, p.created_by) on conflict do nothing;
  end if;
  if o.slot is not null then
    insert into event_responses (event_id, user_id, status)
      select eid, x.user_id, case x.value when 'o' then 'yes' when 't' then 'maybe' else 'no' end
      from availability x
      join poll_answer_slots s on s.poll_id = p_poll and s.user_id = x.user_id and s.date = x.date and s.slot = x.slot
      where x.date = o.date and x.slot = o.slot and can_see_poll_as(p_poll, x.user_id)
    on conflict (event_id, user_id) do update set status = excluded.status;
  else
    insert into event_responses (event_id, user_id, status)
      select eid, v.user_id, case v.value when 'o' then 'yes' when 't' then 'maybe' else 'no' end
      from poll_votes v where v.option_id = p_option
    on conflict (event_id, user_id) do update set status = excluded.status;
  end if;
  update polls set decided_option_id = p_option, decided_event_id = eid where id = p_poll;
  if p.audience_all then
    perform queue_notification(p.circle_id,
      '✅「' || t || '」は ' || jp_date(d) || coalesce(' ' || to_char(st, 'HH24:MI'), '')
      || ' に決まりました！カレンダーに追加したので、出欠を回答してください');
  end if;
  return eid;
end $$;
