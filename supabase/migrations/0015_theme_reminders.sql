-- つどいカレンダー: お題募集のリマインドと、Discordから飛べるリンク、推しカードをDiscordに出す
-- 0014 のあとに、SQL Editor で実行します。

-------------------------------------------------------------------------------
-- サイトのURL（管理者が通知の準備をしたときに保存されたもの）からリンクを作る
-------------------------------------------------------------------------------
create or replace function public.app_link(p_path text)
returns text language sql stable security definer set search_path = public as $$
  select case when app_url is null or app_url = '' then '' else rtrim(app_url, '/') || p_path end
  from app_secrets where id = 1;
$$;
revoke execute on function public.app_link(text) from public, anon, authenticated;

-- 新しい推しカード・お題のお知らせにリンクを付ける
create or replace function public.on_card_created()
returns trigger language plpgsql security definer set search_path = public as $$
declare link text := coalesce(app_link('/?card=' || new.id), '');
begin
  if (select notify_new_event from circles where id = new.circle_id) then
    perform queue_notification(new.circle_id,
      '🎬 推しカードが届きました：「' || new.title || '」'
      || case when new.genre <> '' then '（' || new.genre || '）' else '' end
      || '　推した人：' || first_name(new.created_by)
      || case when new.point <> '' then E'\n' || new.point else '' end
      || case when link <> '' then E'\n👉 ' || link else '' end);
  end if;
  return new;
end $$;

create or replace function public.on_theme_changed()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  c circles;
  link text := coalesce(app_link('/?theme=' || new.id), '');
begin
  select * into c from circles where id = new.circle_id;
  if not c.notify_new_poll then return new; end if;
  if tg_op = 'INSERT' then
    perform queue_notification(new.circle_id,
      '🎞 お題「' || new.title || '」で作品を募集します！' || E'\n'
      || '候補の締め切り：' || jp_date((new.submit_until at time zone 'Asia/Tokyo')::date) || ' ' || to_char(new.submit_until at time zone 'Asia/Tokyo', 'HH24:MI')
      || '／投票の締め切り：' || jp_date((new.vote_until at time zone 'Asia/Tokyo')::date) || ' ' || to_char(new.vote_until at time zone 'Asia/Tokyo', 'HH24:MI')
      || case when new.description <> '' then E'\n' || new.description else '' end
      || case when link <> '' then E'\n👉 候補を出す：' || link else '' end);
  elsif new.decided_card_id is not null and old.decided_card_id is distinct from new.decided_card_id then
    perform queue_notification(new.circle_id,
      '🎬 お題「' || new.title || '」の上映作品は「' || (select title from movie_cards where id = new.decided_card_id) || '」に決まりました！'
      || case when new.screening_date is not null then '（上映：' || jp_date(new.screening_date) || '）' else '' end
      || case when link <> '' then E'\n👉 ' || coalesce(app_link('/?card=' || new.decided_card_id), '') else '' end,
      'theme-decided:' || new.id || ':' || new.decided_card_id);
  end if;
  return new;
end $$;

-------------------------------------------------------------------------------
-- 推しカード・お題をDiscordのチャンネルに投稿する（メンバーが画面のボタンから）
-- 文面は画面で作る。同じものは10分に1回まで。お知らせ先がなければ false を返す
-------------------------------------------------------------------------------
create or replace function public.share_to_discord(p_kind text, p_id uuid, p_text text)
returns boolean language plpgsql security definer set search_path = public as $$
declare cid uuid;
begin
  if p_kind = 'card' then select circle_id into cid from movie_cards where id = p_id;
  elsif p_kind = 'theme' then select circle_id into cid from card_themes where id = p_id;
  else raise exception '共有できない種類です'; end if;
  if cid is null or not is_member(cid) then raise exception '共有できません'; end if;
  if coalesce(char_length(p_text), 0) = 0 or char_length(p_text) > 1800 then raise exception '文面が長すぎます'; end if;
  if (select webhook_url from circle_secrets where circle_id = cid) is null then return false; end if;
  perform queue_notification(cid, p_text || E'\n（共有：' || first_name(auth.uid()) || '）',
    'share:' || p_kind || ':' || p_id || ':' || to_char(now(), 'YYYYMMDDHH24') || ':' || (extract(minute from now())::int / 10));
  return true;
end $$;
grant execute on function public.share_to_discord(text, uuid, text) to authenticated;

-------------------------------------------------------------------------------
-- お題募集のリマインド（Discord と、一人ひとりへのプッシュ通知）
--  Discord：候補募集の締め切り24時間前／投票の開始／投票の締め切り24時間前／締め切り後に企画担当へ
--  プッシュ：投票の開始と、まだ投票していない人への締め切り24時間前、企画担当への決定のお願い
--            （通知の設定の「回答の締め切り前」がオンの人だけ）
-------------------------------------------------------------------------------
create or replace function public.generate_theme_reminders()
returns void language plpgsql security definer set search_path = public as $$
declare
  t record;
  link text;
  n int;
  dl text;
begin
  for t in
    select th.*, c.notify_new_poll, c.notify_nudge
    from card_themes th join circles c on c.id = th.circle_id
    where th.decided_card_id is null and th.vote_until > now() - interval '2 days'
  loop
    link := coalesce(app_link('/?theme=' || t.id), '');
    select count(*) into n from theme_entries where theme_id = t.id;

    -- 候補募集の締め切り24時間前
    if t.notify_nudge and now() < t.submit_until and now() >= t.submit_until - interval '24 hours' then
      dl := jp_date((t.submit_until at time zone 'Asia/Tokyo')::date) || ' ' || to_char(t.submit_until at time zone 'Asia/Tokyo', 'HH24:MI');
      perform queue_notification(t.circle_id,
        '⏰ お題「' || t.title || '」の候補募集は ' || dl || ' までです（いま候補' || n || '本）'
        || case when link <> '' then E'\n👉 候補を出す：' || link else '' end,
        'theme-s24:' || t.id || ':' || t.submit_until);
    end if;

    -- 投票の開始
    if now() >= t.submit_until and now() < t.vote_until and n > 0 then
      dl := jp_date((t.vote_until at time zone 'Asia/Tokyo')::date) || ' ' || to_char(t.vote_until at time zone 'Asia/Tokyo', 'HH24:MI');
      if t.notify_new_poll then
        perform queue_notification(t.circle_id,
          '🗳 お題「' || t.title || '」の投票が始まりました！候補' || n || '本・1人' || t.votes_per_person || '票まで。締め切りは ' || dl || ' です'
          || case when link <> '' then E'\n👉 投票する：' || link else '' end,
          'theme-v0:' || t.id || ':' || t.submit_until);
      end if;
      insert into push_queue (user_id, title, body, url, dedupe_key)
      select m.user_id, '投票が始まりました', 'お題「' || t.title || '」（' || dl || 'まで）', '/?theme=' || t.id,
             'tv0:' || t.id || ':' || m.user_id || ':' || t.submit_until
      from circle_members m join reminder_prefs pr on pr.user_id = m.user_id
      where m.circle_id = t.circle_id and pr.push_enabled and pr.poll_deadline
        and exists (select 1 from push_subscriptions s where s.user_id = m.user_id)
      on conflict do nothing;
    end if;

    -- 投票の締め切り24時間前
    if now() >= t.submit_until and now() < t.vote_until and now() >= t.vote_until - interval '24 hours' and n > 0 then
      dl := jp_date((t.vote_until at time zone 'Asia/Tokyo')::date) || ' ' || to_char(t.vote_until at time zone 'Asia/Tokyo', 'HH24:MI');
      if t.notify_nudge then
        perform queue_notification(t.circle_id,
          '⏰ お題「' || t.title || '」の投票は ' || dl || ' までです（いま' || (select count(distinct user_id) from theme_votes where theme_id = t.id) || '人が投票）'
          || case when link <> '' then E'\n👉 投票する：' || link else '' end,
          'theme-v24:' || t.id || ':' || t.vote_until);
      end if;
      insert into push_queue (user_id, title, body, url, dedupe_key)
      select m.user_id, '投票の締め切りが近づいています', 'お題「' || t.title || '」（' || dl || 'まで）', '/?theme=' || t.id,
             'tv24:' || t.id || ':' || m.user_id || ':' || t.vote_until
      from circle_members m join reminder_prefs pr on pr.user_id = m.user_id
      where m.circle_id = t.circle_id and pr.push_enabled and pr.poll_deadline
        and exists (select 1 from push_subscriptions s where s.user_id = m.user_id)
        and not exists (select 1 from theme_votes v where v.theme_id = t.id and v.user_id = m.user_id)
      on conflict do nothing;
    end if;

    -- 締め切り後：企画担当に決定をお願いする
    if now() >= t.vote_until then
      if t.notify_nudge then
        perform queue_notification(t.circle_id,
          '📊 お題「' || t.title || '」の投票が締め切られました。企画担当の ' || first_name(t.created_by) || ' さん、上映作品の決定をお願いします'
          || case when link <> '' then E'\n👉 結果を見る：' || link else '' end,
          'theme-tally:' || t.id || ':' || t.vote_until);
      end if;
      insert into push_queue (user_id, title, body, url, dedupe_key)
      select t.created_by, '上映作品を決めてください', 'お題「' || t.title || '」の投票が締め切られました', '/?theme=' || t.id,
             'tt:' || t.id || ':' || t.vote_until
      where exists (select 1 from reminder_prefs pr where pr.user_id = t.created_by and pr.push_enabled)
        and exists (select 1 from push_subscriptions s where s.user_id = t.created_by)
      on conflict do nothing;
    end if;
  end loop;
end $$;
revoke execute on function public.generate_theme_reminders() from public, anon, authenticated;

-- 5分ごとの定期実行に、お題のリマインドを足す
do $$
begin
  perform cron.unschedule('tsudoi-notify');
exception when others then null;
end $$;
select cron.schedule('tsudoi-notify', '*/5 * * * *',
  $$select public.generate_reminders(); select public.generate_theme_reminders(); select public.dispatch_notifications(); select public.generate_push(); select public.dispatch_push();$$);
