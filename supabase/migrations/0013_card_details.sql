-- つどいカレンダー: 推しカードに「あらすじ」と作品データベース（TMDB）の情報を足す
-- 0012 のあとに、SQL Editor で実行します。

alter table public.movie_cards
  add column if not exists synopsis text not null default '' check (char_length(synopsis) <= 1200),
  add column if not exists poster_path text check (poster_path is null or poster_path ~ '^/[A-Za-z0-9_.-]{1,80}$'),
  add column if not exists tmdb_id int;
