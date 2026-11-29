-- つどいカレンダー: ログインした人がテーブルと関数を使えるようにする
-- 0001・0002 のあとに、SQL Editor で実行します。
-- 誰がどの行を見られるかは、0001 の行単位のアクセス制御（RLS）で決まります。
-- ここでは「どの操作を試せるか」だけを、必要な分に絞って許可します。

grant usage on schema public to anon, authenticated;

-- テーブル（ログインした人だけ。ログイン前の人には何も見せない）
grant select, update                 on public.profiles        to authenticated;
grant select, update, delete         on public.circles         to authenticated;
grant select, delete                 on public.circle_members  to authenticated;
grant select, update                 on public.circle_secrets  to authenticated;
grant select, insert, update, delete on public.events          to authenticated;
grant select                         on public.event_responses to authenticated;
grant select, insert, delete         on public.event_reactions to authenticated;
grant select, insert, delete         on public.event_comments  to authenticated;
grant select, insert, delete         on public.event_payments  to authenticated;
grant select, insert, update, delete on public.polls           to authenticated;
grant select, insert                 on public.poll_options    to authenticated;
grant select                         on public.poll_votes      to authenticated;
grant select, insert, update, delete on public.personal_events to authenticated;
grant select, insert, update         on public.calendar_feeds  to authenticated;
grant select                         on public.notifications   to authenticated;

-- アクセス制御の中で使う判定用の関数
grant execute on function
  public.is_member(uuid), public.is_admin(uuid), public.shares_circle(uuid),
  public.event_circle(uuid), public.can_manage_event(uuid),
  public.poll_circle(uuid), public.can_manage_poll(uuid), public.poll_open(uuid)
to authenticated;

-- 画面から呼ぶ操作
grant execute on function
  public.create_circle(text), public.join_circle(text), public.regen_invite(uuid),
  public.set_invite_limits(uuid, int, int), public.set_member_role(uuid, uuid, text),
  public.kick_member(uuid, uuid), public.set_rsvp(uuid, text),
  public.vote_date(uuid, text), public.vote_choice(uuid), public.decide_poll(uuid, uuid),
  public.reset_calendar_token()
to authenticated;

-- ログイン前でも使うもの（招待画面と、外部カレンダーの購読）
grant execute on function public.invite_info(text), public.calendar_feed(text) to anon, authenticated;
