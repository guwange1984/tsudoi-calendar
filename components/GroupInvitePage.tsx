'use client';
import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase/client';
import LoginHelp from './LoginHelp';
import { signInWithDiscord } from '@/lib/load';
import { circleVar, errMsg } from '@/lib/util';

type Info = { circle_id: string; circle_name: string; color: number; group_id: string; group_name: string; group_size: number; my_role: string | null };

/** グループだけに招待するリンク（/g/コード）から開く画面 */
export default function GroupInvitePage({ code }: { code: string }) {
  const [info, setInfo] = useState<Info | null | undefined>(undefined);
  const [userId, setUserId] = useState<string | null | undefined>(undefined);
  const [err, setErr] = useState('');
  const [joining, setJoining] = useState(false);

  useEffect(() => {
    const sb = supabase();
    sb.auth.getUser().then(({ data }) => setUserId(data.user?.id ?? null));
  }, []);
  useEffect(() => {
    if (userId === undefined) return;
    supabase().rpc('group_invite_info', { p_code: code }).then(({ data }) => setInfo(((data as Info[]) || [])[0] ?? null));
  }, [code, userId]);

  function openCircle(cid: string) {
    try { localStorage.setItem('tsudoi-ui', JSON.stringify({ view: 'circle', circleId: cid })); } catch { /* なくても動く */ }
    window.location.href = '/';
  }
  async function join() {
    setJoining(true);
    const { data, error } = await supabase().rpc('join_group', { p_code: code });
    setJoining(false);
    if (error) return setErr(errMsg(error));
    openCircle(data as string);
  }

  let body;
  if (info === undefined || userId === undefined) body = <section className="panel inv-card"><p className="muted">読み込み中…</p></section>;
  else if (!info) {
    body = (
      <section className="panel inv-card">
        <h2>この招待リンクは使えません</h2>
        <p className="muted" style={{ margin: 0 }}>リンクが新しくなった可能性があります。誘ってくれた人に、新しいリンクをもらってください。</p>
        <a className="btn" href="/">トップに戻る</a>
      </section>
    );
  } else {
    const member = info.my_role === 'admin' || info.my_role === 'member';
    body = (
      <section className="panel inv-card" style={circleVar(info.color)}>
        <div className="inv-dot">{info.group_name[0]}</div>
        <p className="eyebrow">グループへの招待</p>
        <h2 className="big">{info.group_name}</h2>
        <p className="muted" style={{ margin: 0 }}>サークル「{info.circle_name}」のグループ・{info.group_size}人</p>
        {!member && (
          <div className="note" style={{ fontSize: 14, textAlign: 'left' }}>
            <b>ゲスト</b>として参加します。
            <ul style={{ margin: '6px 0 0', paddingLeft: '1.2em' }}>
              <li>見えるのは「{info.group_name}」向けの予定・「都合を聞く」だけです</li>
              <li>出欠や都合（○△×）を答えられます</li>
            </ul>
          </div>
        )}
        {userId ? (
          <button className="btn primary lg" disabled={joining} onClick={join}>
            {member ? `「${info.group_name}」に加わる` : info.my_role === 'guest' ? `「${info.group_name}」にも加わる` : 'ゲストとして参加する'}
          </button>
        ) : (
          <>
            <LoginHelp />
            <button className="btn lg discord" onClick={() => signInWithDiscord(`/g/${code}`)}>Discordでログインして参加</button>
            <p className="muted" style={{ margin: 0, fontSize: 13 }}>ログインすると、名前とアイコンはDiscordのものが使われます。</p>
          </>
        )}
        {member && <p className="muted" style={{ margin: 0, fontSize: 13 }}>あなたはすでにサークルのメンバーです。グループに加わっても、メンバーのままです。</p>}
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
