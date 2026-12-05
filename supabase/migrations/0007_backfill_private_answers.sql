-- つどいカレンダー: 0006 で数え漏れた回答の引き継ぎ
-- 0001〜0006 のあとに、SQL Editor で実行します。
--
-- 0006 では、以前の回答のうち「その日程調整の相手に見せていたもの」だけを
-- 「その日程調整で答えた」として引き継いでいました。
-- 「自分だけ」や「人を選んで絞る」で答えた回答は日程調整との結びつきが残っていないため、漏れていました。
-- ここでは、その日程調整に答えた印があり、候補と同じ日・時間帯の空きが
-- どの日程調整にも見せていない（自分だけ・人を選んで）形で残っているものを、答えた候補として数えます。

insert into public.poll_answer_slots (poll_id, user_id, date, slot)
  select distinct pa.poll_id, pa.user_id, o.date, o.slot
  from public.poll_answers pa
  join public.poll_options o on o.poll_id = pa.poll_id and o.slot is not null
  join public.availability a on a.user_id = pa.user_id and a.date = o.date and a.slot = o.slot
  where not exists (select 1 from public.availability_share s where s.availability_id = a.id and s.poll_id is not null)
on conflict do nothing;
