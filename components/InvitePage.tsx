'use client';
import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase/client';
import LoginHelp from './LoginHelp';
import { signInWithDiscord } from '@/lib/load';
import { circleVar, errMsg } from '@/lib/util';

type Info = { circle_id: string; name: string; color: number; member_count: number; admins: string | null; ok: boolean; reason: string | null };

export default function InvitePage({ code }: { code: string }) {
  const [info, setInfo] = useState<Info | null | undefined>(undefined);
  const [userId, setUserId] = useState<string | null | undefined>(undefined);
  const [isMember, setIsMember] = useState(false);
  const [err, setErr] = useState('');
  const [joining, setJoining] = useState(false);

  useEffect(() => {
    const sb = supabase();
    sb.rpc('invite_info', { p_code: code }).then(({ data }) => setInfo(((data as Info[]) || [])[0] ?? null));
    sb.auth.getUser().then(({ data }) => setUserId(data.user?.id ?? null));
  }, [code]);

  useEffect(() => {
    if (!userId || !info) return;
    // ゲストは、普通の招待リンクから入り直すとメンバーになれる
    supabase().from('circle_members').select('role').eq('circle_id', info.circle_id).eq('user_id', userId).maybeSingle()
      .then(({ data }) => setIsMember(!!data && (data as { role: string }).role !== 'guest'));
  }, [userId, info]);

  function openCircle(cid: string) {
    try { localStorage.setItem('tsudoi-ui', JSON.stringify({ view: 'circle', circleId: cid })); } catch { /* なくても動く */ }
    window.location.href = '/';
  }
  async function join() {
    setJoining(true);
    const { data, error } = await supabase().rpc('join_circle', { p_code: code });
    setJoining(false);
    if (error) return setErr(errMsg(error));
    openCircle(data as string);
  }

  let body;
  if (info === undefined || userId === undefined) body = <section className="panel inv-card"><p className="muted">読み込み中…</p></section>;
  else if (!info || !info.ok) {
    body = (
      <section className="panel inv-card">
        <h2>この招待リンクは使えません</h2>
        <p className="muted" style={{ margin: 0 }}>
          {info?.reason === 'expired' ? '有効期限が切れています。' : info?.reason === 'used_up' ? '使える回数の上限に達しています。' : '招待リンクが新しくなった可能性があります。'}
          サークルの管理者に新しいリンクをもらってください。
        </p>
        <a className="btn" href="/">トップに戻る</a>
      </section>
    );
  } else {
    body = (
      <section className="panel inv-card" style={circleVar(info.color)}>
        <div className="inv-dot">{info.name[0]}</div>
        <p className="eyebrow">サークルへの招待</p>
        <h2 className="big">{info.name}</h2>
        <p className="muted" style={{ margin: 0 }}>メンバー{info.member_count}人{info.admins ? `・管理者 ${info.admins}` : ''}</p>
        {isMember ? (
          <><p style={{ margin: 0 }}>あなたはすでにメンバーです。</p><button className="btn primary lg" onClick={() => openCircle(info.circle_id)}>カレンダーを開く</button></>
        ) : userId ? (
          <button className="btn primary lg" disabled={joining} onClick={join}>参加する</button>
        ) : (
          <>
            <LoginHelp />
            <button className="btn lg discord" onClick={() => signInWithDiscord(`/join/${code}`)}>Discordでログインして参加</button>
            <p className="muted" style={{ margin: 0, fontSize: 13 }}>ログインすると、名前とアイコンはDiscordのものが使われます。</p>
          </>
        )}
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
