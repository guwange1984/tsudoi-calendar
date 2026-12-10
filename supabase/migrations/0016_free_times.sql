-- つどいカレンダー: 日程調整の時刻を自由に（15分きざみ）。時間帯の区分けはすき間のない6つに
-- 0015 のあとに、SQL Editor で実行します。
--
-- これまで：9–12／13–15／16–18／19–21／22–24／翌1–3 の中でしか時刻を選べなかった（18:00開始などが選べない）
-- これから：時刻は自由。時間帯は開始時刻から自動で決まる（〜12／12–15／15–18／18–21／21–24／深夜0–6）
-- ・時間帯の番号は変えずに範囲だけ広げるので、これまでの回答や下書きはそのまま使える
-- ・時刻を付けずに作った候補は、表示が変わらないように、もとの時間帯の時刻を書き込んでおく

-- 1) 時刻なしの候補に、もとの時間帯の時刻を入れる（先に、まだ古い定義のうちに）
update public.poll_options
set start_time = (array[time '09:00', time '13:00', time '16:00', time '19:00', time '22:00', time '01:00'])[slot],
    end_time   = (array[time '12:00', time '15:00', time '18:00', time '21:00', time '24:00', time '03:00'])[slot]
where slot is not null and start_time is null;

-- 2) 時間帯の範囲を広げる（すき間なし）
create or replace function public.slot_start(s smallint)
returns time language sql immutable as $$
  select (array[time '06:00', time '12:00', time '15:00', time '18:00', time '21:00', time '00:00'])[s];
$$;
create or replace function public.slot_end(s smallint)
returns time language sql immutable as $$
  select (array[time '12:00', time '15:00', time '18:00', time '21:00', time '24:00', time '06:00'])[s];
$$;
-- 開始時刻が時間帯の中にあればよい（終わりは時間帯をはみ出してよい）
create or replace function public.slot_time_ok(s smallint, st time, en time)
returns boolean language sql immutable as $$
  select s is null
      or (st is null and en is null)
      or (st is not null and st >= slot_start(s) and st < slot_end(s) and (en is null or en > st));
$$;

-- 3) 予定の時間帯も、開始時刻から付け直す（「週で調整」の表に並べるため）
update public.events
set slot = case
  when start_time is null then null
  when start_time < time '06:00' then 6
  when start_time < time '12:00' then 1
  when start_time < time '15:00' then 2
  when start_time < time '18:00' then 3
  when start_time < time '21:00' then 4
  else 5 end
where slot is distinct from case
  when start_time is null then null
  when start_time < time '06:00' then 6
  when start_time < time '12:00' then 1
  when start_time < time '15:00' then 2
  when start_time < time '18:00' then 3
  when start_time < time '21:00' then 4
  else 5 end;
