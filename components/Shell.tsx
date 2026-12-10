'use client';
import { useState } from 'react';
import type { Circle, Data } from '@/lib/types';
import { answered, circleVar, fmt, myCircles, myStatus, off, roleIn, rsvpClosed, rsvpPending, tm, votingClosed, waitlist } from '@/lib/util';
import { Avatar, useApp, type View } from './ctx';
import { EventForm, EventModal } from './EventParts';
import { PollCard, PollForm } from './PollParts';
import { PersonalForm } from './Personal';
import { CardForm } from './Cards';
import { ThemeModal, phaseOf } from './Themes';
import { NotifySettings } from './NotifySettings';

/* ---------- 答えていないもの（全サークル） ---------- */
export function pendingItems(data: Data) {
  const mine = new Set(myCircles(data).map(c => c.id));
  const polls = data.polls.filter(p => mine.has(p.circle_id) && !votingClosed(p) && !answered(data, p));
  const events = rsvpPending(data);
  const themes = data.themes.filter(t => mine.has(t.circle_id) && phaseOf(t) === 'vote'
    && !data.themeVotes.some(v => v.theme_id === t.id && v.user_id === data.meId)
    && data.themeEntries.some(e => e.theme_id === t.id));
  return { polls, events, themes, total: polls.length + events.length + themes.length };
}

const firstName = (n?: string) => (n || '').split(/[\s　]/)[0] || n || '';

/* ---------- 下のタブバー（PCでは上に並ぶ） ---------- */
export function TabBar({ view, onGo, onCreate, count }: { view: View; onGo: (v: View) => void; onCreate: () => void; count: number }) {
  const item = (v: View, icon: string, label: string, badge?: number) => (
    <button type="button" className={`tb ${view === v ? 'on' : ''}`} onClick={() => onGo(v)} aria-current={view === v ? 'page' : undefined}>
      <span className="ic" aria-hidden>{icon}</span><span className="lb">{label}</span>
      {!!badge && <span className="bd" aria-label={`${badge}件`}>{badge}</span>}
    </button>
  );
  return (
    <nav className="tabbar" aria-label="メニュー">
      <div className="tabbar-in">
        {item('home', '🏠', 'ホーム')}
        {item('my', '📅', '自分の予定')}
        <button type="button" className="tb make" onClick={onCreate}><span className="ic plus" aria-hidden>＋</span><span className="lb">作る</span></button>
        {item('answer', '💬', '回答', count)}
        {item('more', '⋯', 'その他')}
      </div>
    </nav>
  );
}

/* ---------- 「作る」を押したときの選択 ---------- */
export function CreateSheet({ circleId }: { circleId?: string }) {
  const { data, open } = useApp();
  const mine = myCircles(data);
  const [cid, setCid] = useState(circleId && mine.some(c => c.id === circleId) ? circleId : mine[0]?.id || '');
  const c = mine.find(x => x.id === cid);
  const opt = (icon: string, title: string, sub: string, onClick: () => void, big = false) => (
    <button type="button" className={`sheet-opt ${big ? 'big' : ''}`} onClick={onClick} disabled={!c && title !== '自分だけの予定'}>
      <span className="ic" aria-hidden>{icon}</span><span><b>{title}</b><small>{sub}</small></span><span className="chev" aria-hidden>›</span>
    </button>
  );
  return (
    <div className="sheet">
      <div className="mh"><h2>何を作りますか？</h2></div>
      {mine.length > 1 && (
        <label>どのサークル？
          <select value={cid} onChange={e => setCid(e.target.value)}>{mine.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
        </label>
      )}
      {mine.length === 0 && <p className="note" style={{ margin: 0 }}>まだサークルに入っていません。「その他」→「サークルを追加」から参加・作成できます。</p>}
      {opt('📅', '日時が決まっている', '予定を作って、参加を聞きます', () => open(<EventForm circleId={cid} />), true)}
      {opt('💬', 'みんなの都合を聞く', '候補の日時から、行ける日を聞きます', () => open(<PollForm circleId={cid} initialKind="date" />), true)}
      <div className="sheet-more">
        {opt('🗳', '投票（アンケート）', '「どれがいい？」を聞きます', () => open(<PollForm circleId={cid} initialKind="choice" />))}
        {c?.use_cards && opt('🎬', '推しカード', 'おすすめの作品を箱に入れます', () => open(<CardForm circleId={cid} />))}
        {opt('🔒', '自分だけの予定', 'ほかの人には見えません', () => open(<PersonalForm />))}
      </div>
    </div>
  );
}

/* ---------- ホーム ---------- */
export function HomeView({ circle, onGo, onCreate }: { circle?: Circle; onGo: (v: View) => void; onCreate: () => void }) {
  const { data, open } = useApp();
  const me = data.profiles[data.meId];
  const p = pendingItems(data);
  const mine = new Set(myCircles(data).map(c => c.id));
  const t = off(0), horizon = off(30);
  const upcoming = data.events
    .filter(e => mine.has(e.circle_id) && e.date >= t && e.date <= horizon)
    .filter(e => { const v = myStatus(data, e.id); return v === 'yes' || v === 'maybe' || v === 'wait'; })
    .sort((a, b) => (a.date + (a.start_time || '')).localeCompare(b.date + (b.start_time || '')))
    .slice(0, 5);
  const weekCount = data.events.filter(e => mine.has(e.circle_id) && e.date >= t && e.date <= off(6) && myStatus(data, e.id) === 'yes').length
    + data.personal.filter(x => x.date >= t && x.date <= off(6)).length;

  return (
    <div className="home">
      <h1 className="hello">こんにちは、{firstName(me?.display_name)}さん</h1>
      {p.total > 0 && (
        <div className="todo-band" role="status">
          <span className="ic" aria-hidden>💬</span>
          <div><b>答えていない予定が {p.total}件 あります</b></div>
          <button className="btn primary" onClick={() => onGo('answer')}>回答する</button>
        </div>
      )}
      <div className="home-cards">
        <button type="button" className="hcard" onClick={() => onGo('my')}><span className="ic" aria-hidden>📅</span><b>自分の予定を見る</b><small>{weekCount ? `今週 ${weekCount}件` : '今週の予定を確認'}</small></button>
        <button type="button" className="hcard" onClick={onCreate}><span className="ic" aria-hidden>✏️</span><b>予定を作る</b><small>新しく決める</small></button>
        <button type="button" className="hcard" onClick={() => onGo('answer')}><span className="ic" aria-hidden>💬</span><b>回答する</b><small>{p.total ? `${p.total}件` : 'いまはありません'}</small></button>
        <button type="button" className="hcard" onClick={() => onGo('circle')} disabled={!circle}><span className="ic" aria-hidden>👥</span><b>みんなの予定</b><small>{circle ? circle.name : 'サークルの予定'}</small></button>
      </div>
      <section className="home-up">
        <h2>もうすぐの予定</h2>
        {upcoming.length === 0 && <p className="muted empty">まだ予定はありません。「＋ 作る」から作れます。</p>}
        {upcoming.map(e => {
          const c = data.circles.find(x => x.id === e.circle_id)!;
          const v = myStatus(data, e.id);
          return (
            <button key={e.id} type="button" className="up-row" onClick={() => open(<EventModal id={e.id} />)}>
              <span className="when"><b>{fmt(e.date)}</b><small>{e.start_time ? tm(e.start_time, e.end_time) : '時間未定'}</small></span>
              <span className="what"><b>{e.title}</b><small><i className="dot" style={circleVar(c.color)} />{c.name}</small></span>
              {v === 'yes' ? <span className="st yes">○ 参加</span> : v === 'maybe' ? <span className="st maybe">△ 未定</span> : <span className="st wait">待ち {waitlist(data, e.id).indexOf(data.meId) + 1}番目</span>}
            </button>
          );
        })}
      </section>
    </div>
  );
}

/* ---------- 回答（答えていないものをまとめて） ---------- */
export function AnswerView() {
  const { data, open } = useApp();
  const p = pendingItems(data);
  const [showDone, setShowDone] = useState(false);
  const mine = new Set(myCircles(data).map(c => c.id));
  const done = data.polls.filter(x => mine.has(x.circle_id) && !votingClosed(x) && answered(data, x));
  return (
    <div className="answer">
      <section className="headrow"><div><h1>回答</h1><p className="muted">答えていない予定や、みんなの都合を聞くものがまとめて出ます。</p></div></section>
      {p.total === 0 && <div className="panel"><p style={{ margin: 0 }}>🎉 いま答えていないものはありません。</p></div>}
      {p.events.length > 0 && (
        <section className="list">
          <h3>予定の出欠<small>{p.events.length}件</small></h3>
          {p.events.map(e => {
            const c = data.circles.find(x => x.id === e.circle_id)!;
            return (
              <button key={e.id} className="li pr" onClick={() => open(<EventModal id={e.id} />)}>
                <span className="ti"><span className="sw" style={circleVar(c.color)} /><span><span className="sub">{c.name}・{fmt(e.date)} {tm(e.start_time, e.end_time)}</span><br />{e.title}</span></span>
                <span className="sts"><span className="st todo">{rsvpClosed(e) ? '締め切り' : '出欠を答える'}</span></span>
              </button>
            );
          })}
        </section>
      )}
      {p.themes.length > 0 && (
        <section className="list">
          <h3>お題の投票<small>{p.themes.length}件</small></h3>
          {p.themes.map(t => {
            const c = data.circles.find(x => x.id === t.circle_id)!;
            return (
              <button key={t.id} className="li pr" onClick={() => open(<ThemeModal id={t.id} />)}>
                <span className="ti"><span className="sw" style={circleVar(c.color)} /><span><span className="sub">{c.name}・お題募集</span><br />{t.title}</span></span>
                <span className="sts"><span className="st todo">投票する</span></span>
              </button>
            );
          })}
        </section>
      )}
      {p.polls.length > 0 && (
        <section className="answer-polls">
          <h3 className="sh">みんなの都合を聞く・投票<small>{p.polls.length}件</small></h3>
          <div className="polls">{p.polls.map(x => <PollCard key={x.id} id={x.id} showCircle />)}</div>
        </section>
      )}
      {done.length > 0 && (
        <section>
          <button className="btn sm ghost" onClick={() => setShowDone(v => !v)}>{showDone ? '答えたものを隠す' : `答えたもの（締め切り前）を見る（${done.length}件）`}</button>
          {showDone && <div className="polls" style={{ marginTop: 10 }}>{done.map(x => <PollCard key={x.id} id={x.id} showCircle />)}</div>}
        </section>
      )}
    </div>
  );
}

/* ---------- その他 ---------- */
export function MoreView({ circle, onGo, onAddCircle, onSettings }: { circle?: Circle; onGo: (v: View) => void; onAddCircle: () => void; onSettings: () => void }) {
  const { data, open, signOut } = useApp();
  const me = data.profiles[data.meId];
  const admin = circle && roleIn(data, circle.id) === 'admin';
  const row = (icon: string, label: string, onClick: () => void, badge?: React.ReactNode) => (
    <button type="button" className="more-row" onClick={onClick}><span className="ic" aria-hidden>{icon}</span><b>{label}</b>{badge}<span className="chev" aria-hidden>›</span></button>
  );
  return (
    <div className="more">
      <section className="more-me"><Avatar p={me} size={48} /><div><b>{me?.display_name}さん</b><small>{circle ? circle.name : 'サークル未参加'}</small></div></section>
      <div className="more-list">
        {row('🔔', '通知の設定', () => open(<NotifySettings />), <span className={`st ${data.prefs.push_enabled ? 'yes' : 'none'}`}>{data.prefs.push_enabled ? 'オン' : 'オフ'}</span>)}
        {row('📖', '使い方ガイドを見る', () => { window.location.href = '/help'; })}
        {circle && row('⚙️', admin ? 'サークルの設定' : 'メンバー・招待', onSettings, admin ? <span className="st wait">管理者</span> : undefined)}
        {row('🗓', 'カレンダーで重ねて見る（上級）', () => onGo('week'))}
        {row('➕', 'サークルを追加', onAddCircle)}
        {row('🚪', 'ログアウト', signOut)}
      </div>
    </div>
  );
}
