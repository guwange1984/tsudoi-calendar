'use client';
import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase/client';
import LoginHelp from './LoginHelp';
import { signInWithDiscord } from '@/lib/load';
import { circleVar, errMsg, fmt, tm } from '@/lib/util';

type Info = { event_id: string; title: string; date: string; start_time: string | null; end_time: string | null; place: string; circle_id: string; circle_name: string; color: number; parts: number; my_role: string | null };

/** 予定ごとにゲストを招待するリンク（/e/コード）から開く画面 */
export default function EventInvitePage({ code }: { code: string }) {
  const [info, setInfo] = useState<Info | null | undefined>(undefined);
  const [userId, setUserId] = useState<string | null | undefined>(undefined);
  const [err, setErr] = useState('');
  const [joining, setJoining] = useState(false);

  useEffect(() => {
    supabase().auth.getUser().then(({ data }) => setUserId(data.user?.id ?? null));
  }, []);
  useEffect(() => {
    if (userId === undefined) return;
    supabase().rpc('event_invite_info', { p_code: code }).then(({ data }) => setInfo(((data as Info[]) || [])[0] ?? null));
  }, [code, userId]);

  async function join() {
    setJoining(true);
    const { data, error } = await supabase().rpc('join_event', { p_code: code });
    setJoining(false);
    if (error) return setErr(errMsg(error));
    window.location.href = `/?event=${data as string}`;
  }

  let body;
  if (info === undefined || userId === undefined) body = <section className="panel inv-card"><p className="muted">読み込み中…</p></section>;
  else if (!info) {
    body = (
      <section className="panel inv-card">
        <h2>この招待リンクは使えません</h2>
        <p className="muted" style={{ margin: 0 }}>リンクが新しくなったか、予定が削除された可能性があります。誘ってくれた人に、新しいリンクをもらってください。</p>
        <a className="btn" href="/">トップに戻る</a>
      </section>
    );
  } else {
    const member = info.my_role === 'admin' || info.my_role === 'member';
    const more = info.parts > 1 ? `（二次会など、つづきの会${info.parts - 1}件も）` : '';
    body = (
      <section className="panel inv-card" style={circleVar(info.color)}>
        <div className="inv-dot">{info.title[0]}</div>
        <p className="eyebrow">予定への招待</p>
        <h2 className="big">{info.title}</h2>
        <p className="muted" style={{ margin: 0 }}>{fmt(info.date)} {info.start_time ? tm(info.start_time, info.end_time) : '時間未定'}{info.place ? `・${info.place}` : ''}</p>
        <p className="muted" style={{ margin: 0, fontSize: 13 }}>サークル「{info.circle_name}」の予定</p>
        {!member && (
          <div className="note" style={{ fontSize: 14, textAlign: 'left' }}>
            <b>ゲスト</b>として参加します。
            <ul style={{ margin: '6px 0 0', paddingLeft: '1.2em' }}>
              <li>見えるのは、この予定{more}だけです</li>
              <li>出欠を答えたり、この予定のチャットに書き込んだりできます</li>
            </ul>
          </div>
        )}
        {userId ? (
          <button className="btn primary lg" disabled={joining} onClick={join}>
            {member ? 'この予定を開く' : 'この予定にゲストとして参加する'}
          </button>
        ) : (
          <>
            <LoginHelp />
            <button className="btn lg discord" onClick={() => signInWithDiscord(`/e/${code}`)}>Discordでログインして参加</button>
            <p className="muted" style={{ margin: 0, fontSize: 13 }}>ログインすると、名前とアイコンはDiscordのものが使われます。</p>
          </>
        )}
        {member && <p className="muted" style={{ margin: 0, fontSize: 13 }}>あなたはすでにサークルのメンバーです。メンバーのまま、この予定を開きます。</p>}
        {err && <div className="err">{err}</div>}
        <p className="hint"><a href="/help" target="_blank" rel="noopener">はじめての方へ：使い方マニュアル</a></p>
      </section>
    );
  }
  return (
    <div className="login"><div className="login-inner wrap">
      <div className="logo" style={{ textAlign: 'center' }}>つどいカレンダー</div>
      {body}
    </div></div>
  );
}
