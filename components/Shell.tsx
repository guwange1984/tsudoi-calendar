'use client';
import { useEffect, useState } from 'react';
import type { Data } from '@/lib/types';
import { answerState, answered, isGuestIn, busyOf, circleVar, clashes, errMsg, fmt, fmtDT, myCircles, myStatus, off, optionsOf, rsvpClosed, rsvpPending, tm, votingClosed, waitlist } from '@/lib/util';
import { supabase } from '@/lib/supabase/client';
import { AnswerScreen } from './Answer';
import { Avatar, useApp, type View } from './ctx';
import { EventForm, EventModal } from './EventParts';
import { PollCard, PollForm } from './PollParts';
import { PersonalForm } from './Personal';
import { CardForm } from './Cards';
import { ThemeModal, phaseOf } from './Themes';
import { NotifySettings } from './NotifySettings';

/* ---------- 答えていないもの（全サークル） ---------- */
export function pendingItems(data: Data, onlyCircle?: string) {
  const mine = new Set(myCircles(data).map(c => c.id).filter(id => !onlyCircle || id === onlyCircle));
  const polls = data.polls.filter(p => mine.has(p.circle_id) && !votingClosed(p) && !answered(data, p));
  const events = rsvpPending(data).filter(e => mine.has(e.circle_id));
  const themes = data.themes.filter(t => mine.has(t.circle_id) && phaseOf(t) === 'vote'
    && !data.themeVotes.some(v => v.theme_id === t.id && v.user_id === data.meId)
    && data.themeEntries.some(e => e.theme_id === t.id));
  return { polls, events, themes, total: polls.length + events.length + themes.length };
}

const firstName = (n?: string) => (n || '').split(/[\s　]/)[0] || n || '';

/* ---------- 下のタブバー（PCでは上に並ぶ） ---------- */
export function TabBar({ view, onGo, onCreate, count, chat = 0, hidden }: { view: View; onGo: (v: View) => void; onCreate: () => void; count: number; chat?: number; hidden?: boolean }) {
  const item = (v: View, icon: string, label: string, badge?: number) => (
    <button type="button" data-v={v} className={`tb ${view === v ? 'on' : ''}`} onClick={() => onGo(v)} aria-current={view === v ? 'page' : undefined}>
      <span className="ic" aria-hidden>{icon}</span><span className="lb">{label}</span>
      {!!badge && <span className="bd" aria-label={`${badge}件`}>{badge}</span>}
    </button>
  );
  return (
    <nav className={`tabbar ${hidden ? 'room' : ''}`} aria-label="メニュー">
      <div className="tabbar-in">
        {item('home', '🏠', 'ホーム')}
        {item('my', '📅', '自分の予定')}
        <button type="button" className="tb make" onClick={onCreate}><span className="ic plus" aria-hidden>＋</span><span className="lb">作る</span></button>
        {item('answer', '✅', '回答', count)}
        {item('circle', '👥', 'みんなの予定')}
        {item('chat', '💬', 'チャット', chat)}
      </div>
    </nav>
  );
}

/* ---------- 「作る」を押したときの選択 ---------- */
export function CreateSheet({ circleId }: { circleId?: string }) {
  const { data, open } = useApp();
  // ゲストとして入っているサークルでは作れない
  const mine = myCircles(data).filter(c => !isGuestIn(data, c.id));
  const guestOnly = myCircles(data).length > 0 && mine.length === 0;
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
      {mine.length === 0 && <p className="note" style={{ margin: 0 }}>{guestOnly ? 'ゲストとして参加しているサークルでは、予定や「都合を聞く」は作れません（答えることはできます）。自分だけの予定は作れます。' : 'まだサークルに入っていません。右上の「…」→「サークルを追加」から参加・作成できます。'}</p>}
      {opt('📅', '日時が決まっている', '予定を作って、参加を聞きます', () => open(<EventForm circleId={cid} />), true)}
      {opt('🗳️', 'みんなの都合を聞く', '候補の日時から、行ける日を聞きます', () => open(<PollForm circleId={cid} initialKind="date" />), true)}
      <div className="sheet-more">
        {opt('🗳', '投票（アンケート）', '「どれがいい？」を聞きます', () => open(<PollForm circleId={cid} initialKind="choice" />))}
        {c?.use_cards && opt('🎬', '推しカード', 'おすすめの作品を箱に入れます', () => open(<CardForm circleId={cid} />))}
        {opt('🔒', '自分だけの予定', 'ほかの人には見えません', () => open(<PersonalForm />))}
      </div>
    </div>
  );
}

/* ---------- ホーム ---------- */
export function HomeView({ onGo }: { onGo: (v: View) => void }) {
  const { data, open, tour, chats, openChat } = useApp();
  const me = data.profiles[data.meId];
  const p = pendingItems(data);
  useEffect(() => {
    tour('home', [
      { sel: p.total ? '.todo-band' : '.tb[data-v="answer"]', text: '回答待ちはここ。答えていない予定や「みんなの都合を聞く」があると、ここに出ます。' },
      { sel: '.tb.make', text: '予定を作るのはここ。日時が決まっていれば「予定を作る」、まだなら「みんなの都合を聞く」を選びます。' },
      { sel: '.qbtn', text: '困ったら右上の「？」へ。使い方ガイドや、この案内をもう一度見ることができます。' },
    ]);
  }, [tour]); // eslint-disable-line react-hooks/exhaustive-deps
  const mine = new Set(myCircles(data).map(c => c.id));
  const t = off(0), horizon = off(30);
  const seen = new Set<string>();
  const upcoming = data.events
    .filter(e => mine.has(e.circle_id) && e.date >= t && e.date <= horizon)
    .filter(e => { const v = myStatus(data, e.id); return v === 'yes' || v === 'maybe' || v === 'wait'; })
    .sort((a, b) => (a.date + (a.start_time || '')).localeCompare(b.date + (b.start_time || '')))
    // 毎週の予定などは、次の1回だけ出す
    .filter(e => { const k = e.series_id || e.id; if (seen.has(k)) return false; seen.add(k); return true; })
    .slice(0, 3);

  return (
    <div className="home">
      <h1 className="hello">こんにちは、{firstName(me?.display_name)}さん</h1>
      {p.total > 0 && (
        <div className="todo-band" role="status">
          <span className="ic" aria-hidden>✅</span>
          <div><b>答えていない予定が {p.total}件 あります</b></div>
          <button className="btn primary" onClick={() => onGo('answer')}>回答する</button>
        </div>
      )}
      <section className="home-up">
        <h2>📅 もうすぐの予定</h2>
        {upcoming.length === 0 && <p className="muted empty">参加する予定はまだありません。「みんなの予定」でサークルの予定を見たり、「＋ 作る」から作ったりできます。</p>}
        {upcoming.map(e => {
          const c = data.circles.find(x => x.id === e.circle_id)!;
          const v = myStatus(data, e.id);
          return (
            <div key={e.id} className="up-item">
            <button type="button" className="up-row" onClick={() => open(<EventModal id={e.id} />)}>
              <span className="up-ic" aria-hidden>{e.type === 'vc' ? '🎧' : '🎬'}</span>
              <span className="what"><b>{e.title}</b><small>{fmt(e.date)} {e.start_time ? tm(e.start_time, e.end_time) : '時間未定'}・<i className="dot" style={circleVar(c.color)} />{c.name}{e.series_id ? `・${e.repeat_label || '繰り返し'}` : ''}</small></span>
              {v === 'yes' ? <span className="st yes">○ 参加</span> : v === 'maybe' ? <span className="st maybe">△ 未定</span> : <span className="st wait">待ち {waitlist(data, e.id).indexOf(data.meId) + 1}番目</span>}
            </button>
            {chats !== null && (
              <button type="button" className="up-chat" onClick={() => openChat(e.id)} aria-label={`${e.title}のチャット`}>
                <span aria-hidden>💬</span><small>チャット</small>
                {(chats[e.id]?.unread || 0) > 0 && <span className="chat-bd">{chats[e.id].unread}</span>}
              </button>
            )}
            </div>
          );
        })}
      </section>
    </div>
  );
}

/* ---------- 回答（答えていないものをまとめて） ---------- */
export function AnswerView({ circleId, onClear }: { circleId?: string; onClear?: () => void }) {
  const { data, open } = useApp();
  const p = pendingItems(data, circleId);
  const [showDone, setShowDone] = useState(false);
  const mine = new Set(myCircles(data).map(c => c.id).filter(id => !circleId || id === circleId));
  const only = circleId ? data.circles.find(c => c.id === circleId) : undefined;
  const done = data.polls.filter(x => mine.has(x.circle_id) && !votingClosed(x) && answered(data, x));
  // 候補を募集中のお題（答えなくてもよいので、数字には入れない）
  const recruiting = data.themes.filter(t => mine.has(t.circle_id) && phaseOf(t) === 'submit')
    .sort((a, b) => a.submit_until.localeCompare(b.submit_until));
  return (
    <div className="answer">
      <section className="headrow"><div><h1>回答</h1><p className="muted">{only ? <>「{only.name}」の答えていないものだけを出しています。<button className="linkish" onClick={onClear}>すべてのサークルを見る</button></> : '答えていない予定や、みんなの都合を聞くものが、すべてのサークル分まとめて出ます。'}</p></div></section>
      {p.total === 0 && <div className="panel"><p style={{ margin: 0 }}>🎉 いま答えていないものはありません。{recruiting.length > 0 && '（下の「お題の候補を募集中」は、出したい人だけで大丈夫です）'}</p></div>}
      {p.polls.length > 0 && (
        <section className="ans-group">
          <h3 className="sh">🗳️ みんなの都合を聞く・投票<small>{p.polls.length}件</small></h3>
          {p.polls.map(x => x.kind === 'date' ? <PollAnswerRow key={x.id} id={x.id} /> : <PollCard key={x.id} id={x.id} showCircle />)}
        </section>
      )}
      {p.events.length > 0 && (
        <section className="ans-group">
          <h3 className="sh">📅 予定の出欠<small>{p.events.length}件</small></h3>
          {p.events.map(e => <RsvpRow key={e.id} id={e.id} />)}
        </section>
      )}
      {p.themes.length > 0 && (
        <section className="ans-group">
          <h3 className="sh">🎞 お題の投票<small>{p.themes.length}件</small></h3>
          {p.themes.map(t => {
            const c = data.circles.find(x => x.id === t.circle_id)!;
            return (
              <button key={t.id} className="ans-row" onClick={() => open(<ThemeModal id={t.id} />)}>
                <span className="tx"><small><i className="dot" style={circleVar(c.color)} />{c.name}・お題募集</small><b>{t.title}</b></span>
                <span className="btn sm primary">投票する</span>
              </button>
            );
          })}
        </section>
      )}
      {recruiting.length > 0 && (
        <section className="ans-group optional">
          <h3 className="sh">🎞 お題の候補を募集中<small className="opt-tag">出したい人だけ</small></h3>
          {recruiting.map(t => {
            const c = data.circles.find(x => x.id === t.circle_id)!;
            const n = data.themeEntries.filter(e => e.theme_id === t.id).length;
            const minePut = data.themeEntries.some(e => e.theme_id === t.id && e.added_by === data.meId);
            return (
              <button key={t.id} className="ans-row" onClick={() => open(<ThemeModal id={t.id} />)}>
                <span className="tx">
                  <small><i className="dot" style={circleVar(c.color)} />{c.name}・候補 {n}本・締め切り {fmtDT(new Date(t.submit_until))}</small>
                  <b>{t.title}</b>
                  {minePut && <small className="part">✓ あなたも候補を出しています</small>}
                </span>
                <span className="btn sm">候補を見る・出す</span>
              </button>
            );
          })}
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
export function MoreView({ onGo, onAddCircle }: { onGo: (v: View) => void; onAddCircle: () => void }) {
  const { data, open, signOut } = useApp();
  const me = data.profiles[data.meId];
  const row = (icon: string, label: string, onClick: () => void, badge?: React.ReactNode) => (
    <button type="button" className="more-row" onClick={onClick}><span className="ic" aria-hidden>{icon}</span><b>{label}</b>{badge}<span className="chev" aria-hidden>›</span></button>
  );
  return (
    <div className="more">
      <section className="more-me"><Avatar p={me} size={48} /><div><b>{me?.display_name}さん</b><small>参加しているサークル：{myCircles(data).map(c => c.name).join('、') || 'なし'}</small></div></section>
      <div className="more-list">
        {row('🔔', '通知の設定', () => open(<NotifySettings />), <span className={`st ${data.prefs.push_enabled ? 'yes' : 'none'}`}>{data.prefs.push_enabled ? 'オン' : 'オフ'}</span>)}
        {row('📖', '使い方ガイドを見る', () => { window.location.href = '/help'; })}
        {row('🗓', 'カレンダーで重ねて見る（上級）', () => onGo('week'))}
        <p className="muted" style={{ margin: '0 4px', fontSize: 12.5 }}>サークルのメンバー・招待・Discordお知らせの設定は、「みんなの予定」でサークルを選んで「⚙」から開けます。</p>
        {row('➕', 'サークルを追加', onAddCircle)}
        {row('🚪', 'ログアウト', signOut)}
      </div>
    </div>
  );
}

/* ---------- 回答の一覧の1行 ---------- */
function PollAnswerRow({ id }: { id: string }) {
  const { data, open } = useApp();
  const p = data.polls.find(x => x.id === id)!;
  const c = data.circles.find(x => x.id === p.circle_id)!;
  const a = answerState(data, p);
  const opts = optionsOf(data, p.id);
  return (
    <div className="ans-row">
      <span className="tx">
        <small><i className="dot" style={circleVar(c.color)} />{c.name}・候補{opts.length}つ{p.deadline ? `・締め切り ${fmtDT(new Date(p.deadline))}` : ''}</small>
        <b>{p.title}</b>
        {a.state === 'partial' && <small className="part">途中（{a.answered}/{a.total}）</small>}
      </span>
      <button className="btn primary" onClick={() => open(<AnswerScreen pollId={p.id} />)}>{a.state === 'partial' ? '続きを答える' : '回答する'}</button>
    </div>
  );
}

/** 予定の出欠をその場で答える */
function RsvpRow({ id }: { id: string }) {
  const { data, reload, toast, open, tour } = useApp();
  const askNotify = () => notifyTour(data.prefs.push_enabled, tour, open);
  const [busy, setBusy] = useState(false);
  const e = data.events.find(x => x.id === id)!;
  const c = data.circles.find(x => x.id === e.circle_id)!;
  const cl = clashes({ date: e.date, start: e.start_time, end: e.end_time }, busyOf(data), e.id);
  async function rsvp(v: 'yes' | 'maybe' | 'no') {
    if (busy) return;
    setBusy(true);
    const { data: res, error } = await supabase().rpc('set_rsvp', { p_event: e.id, p_status: v });
    setBusy(false);
    if (error) return toast(errMsg(error));
    askNotify();
    toast(res === 'wait' ? '満員のため、キャンセル待ちで登録しました' : v === 'yes' ? '「参加」で答えました' : v === 'maybe' ? '「未定」で答えました' : '「不参加」で答えました');
    await reload();
  }
  return (
    <div className="ans-row rsvp">
      <button type="button" className="tx linkish" onClick={() => open(<EventModal id={e.id} />)}>
        <small><i className="dot" style={circleVar(c.color)} />{c.name}・{fmt(e.date)} {e.start_time ? tm(e.start_time, e.end_time) : '時間未定'}</small>
        <b>{e.title} <span className="chev">›</span></b>
        {cl.length > 0 && <small className="warn-t">⚠ あなたの予定「{cl[0].title}」と重なっています</small>}
      </button>
      <div className="rsvp-btns" role="group" aria-label="出欠">
        <button className="ab ab-o" disabled={busy || rsvpClosed(e)} onClick={() => rsvp('yes')}><span className="mk">○</span>参加</button>
        <button className="ab ab-t" disabled={busy || rsvpClosed(e)} onClick={() => rsvp('maybe')}><span className="mk">△</span>未定</button>
        <button className="ab ab-x" disabled={busy || rsvpClosed(e)} onClick={() => rsvp('no')}><span className="mk">×</span>不参加</button>
      </div>
    </div>
  );
}

/** 初めて答えたあとに、通知を使うか聞く（使っていない人だけ） */
export function notifyTour(pushOn: boolean, tour: (id: string, s: { sel?: string; text: string; action?: { label: string; run: () => void } }[]) => void, open: (n: React.ReactNode) => void) {
  if (pushOn) return;
  tour('notify', [{ text: '🔔 予定や締め切りの前に、スマホやPCに通知しますか？（あとから右上の「…」→「通知の設定」でも変えられます）', action: { label: '通知を設定する', run: () => open(<NotifySettings />) } }]);
}

/** 右上の「？」：使い方ガイドと、案内をもう一度見る */
export function HelpMenu({ onReplay }: { onReplay: () => void }) {
  const { resetTips, close, toast } = useApp();
  return (
    <div className="sheet">
      <div className="mh"><h2>使い方</h2></div>
      <button type="button" className="sheet-opt" onClick={() => { window.location.href = '/help'; }}>
        <span className="ic" aria-hidden>📖</span><span><b>使い方ガイドを見る</b><small>画面ごとの説明をまとめて読めます</small></span><span className="chev" aria-hidden>›</span>
      </button>
      <button type="button" className="sheet-opt" onClick={async () => { await resetTips(); close(); onReplay(); toast('案内をもう一度出します'); }}>
        <span className="ic" aria-hidden>🔁</span><span><b>チュートリアルをもう一度見る</b><small>ホームから順に、短い案内が出ます</small></span><span className="chev" aria-hidden>›</span>
      </button>
      <p className="muted" style={{ margin: 0, fontSize: 13 }}>困ったときは、サークルの管理者に相談してください。</p>
    </div>
  );
}
