-- 0020：割り勘の会費に「参加見込みの人数」を入れられるようにする
-- 予定を作った直後（参加1人）に、1人あたりの金額が高く出てしまうのを防ぐため。
-- 見込み人数が入っているときは「見込み人数」と「いまの参加人数」の多いほうで割ります。
alter table public.events add column if not exists fee_expect int
  check (fee_expect is null or (fee_expect between 1 and 500));
