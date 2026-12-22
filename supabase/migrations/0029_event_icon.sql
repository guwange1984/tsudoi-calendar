-- 0029：予定のアイコンを選べるようにする
-- 空のときは、ボイスチャットなら🎧、推しカードの上映会なら🎬、それ以外は⭐ を出します（画面側で決める）
alter table public.events add column if not exists icon text
  check (icon is null or char_length(icon) between 1 and 16);
