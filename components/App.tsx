'use client';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { supabase } from '@/lib/supabase/client';
import { keyKind, projectHost } from '@/lib/supabase/env';
import { loadData, migrationHint, signInWithDiscord } from '@/lib/load';
import type { Circle, Data } from '@/lib/types';
import {
  answerState, answered, busyOf, circleVar, clashes, fmt, myAnswerHere, myDraft, optionWhen, tm, errMsg, fmtDT, isFull, myCircles, myStatus, off, optionsOf, parse, roleIn,
  rsvpClosed, votingClosed, waitlist, yesCount,
} from '@/lib/util';
import { AppCtx, Avatar, useApp, type Ctx, type Tab, type View } from './ctx';
import { CalNav, MonthGrid, MonthList, monthItems, type Item } from './Calendar';
import { EventForm, EventModal } from './EventParts';
import { PollCard, PollForm } from './PollParts';
import { MembersTab, NotifyTab } from './CircleTabs';
import { CardModal, CardsTab } from './Cards';
import { ThemeModal, themesToVote } from './Themes';
import { PersonalForm, PersonalModal, SyncModal } from './Personal';
import WeekBoard from './WeekBoard';
import { NotifySettings, UpcomingBanner } from './NotifySettings';

function load<T>(k: string, d: T): T { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } }
function store(k: string, v: unknown) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* 保存できなくても動く */ } }

export default function App() {
  const [userId, setUserId] = useState<string | null | undefined>(undefined);
  const [data, setData] = useState<Data | null>(null);
  const [loadErr, setLoadErr] = useState('');
  const [modal, setModal] = useState<ReactNode>(null);
  const [toastMsg, setToastMsg] = useState('');
  const toastTimer = useRef<ReturnType<typeof setTimeout>>();
  const now = new Date();
  const [ui, setUi] = useState({ view: 'circle' as View, circleId: '', tab: 'cal' as Tab, y: now.getFullYear(), m: now.getMonth(), showMaybe: true, showPoll: true });

  useEffect(() => {
    const saved = load<{ view?: View; circleId?: string }>('tsudoi-ui', {});
    setUi(u => ({ ...u, ...saved }));
    const sb = supabase();
    sb.auth.getUser().then(({ data: d }) => setUserId(d.user?.id ?? null));
    const { data: sub } = sb.auth.onAuthStateChange((_e, s) => setUserId(s?.user?.id ?? null));
    return () => sub.subscription.unsubscribe();
  }, []);

  const reload = useCallback(async () => {
    if (!userId) return;
    try { setData(await loadData(userId)); setLoadErr(''); }
    catch (e) { setLoadErr(errMsg(e)); }
  }, [userId]);

  useEffect(() => { if (userId) reload(); else setData(null); }, [userId, reload]);
  useEffect(() => {
    const onFocus = () => { if (document.visibilityState === 'visible') reload(); };
    document.addEventListener('visibilitychange', onFocus);
    return () => document.removeEventListener('visibilitychange', onFocus);
  }, [reload]);
  useEffect(() => { store('tsudoi-ui', { view: ui.view, circleId: ui.circleId }); }, [ui.view, ui.circleId]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setModal(null); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const toast = useCallback((m: string) => {
    setToastMsg(m);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToastMsg(''), 2600);
  }, []);

  // Discordなどに貼ったリンク（/?theme=… /?card=…）から開いたとき、その画面を出す
  const linkDone = useRef(false);
  useEffect(() => {
    if (!data || linkDone.current) return;
    linkDone.current = true;
    const q = new URLSearchParams(window.location.search);
    const themeId = q.get('theme');
    const cardId = q.get('card');
    const eventId = q.get('event');
    const pollId = q.get('poll');
    if (!themeId && !cardId && !eventId && !pollId) return;
    window.history.replaceState(null, '', window.location.pathname);
    if (eventId || pollId) {
      const ecid = eventId ? data.events.find(e => e.id === eventId)?.circle_id : data.polls.find(p => p.id === pollId)?.circle_id;
      if (ecid) setUi(u => ({ ...u, circleId: ecid }));
      setModal(eventId ? <EventModal id={eventId} /> : <PollCard id={pollId!} showCircle inModal />);
      return;
    }
    const cid = themeId ? data.themes.find(t => t.id === themeId)?.circle_id : data.cards.find(c => c.id === cardId)?.circle_id;
    if (cid) setUi(u => ({ ...u, view: 'circle', circleId: cid, tab: 'card' }));
    setModal(themeId ? <ThemeModal id={themeId} /> : <CardModal id={cardId!} />);
  }, [data]);

  const ctx: Ctx | null = useMemo(() => data && ({
    data, reload, toast,
    open: (n: ReactNode) => setModal(n),
    close: () => setModal(null),
    go: (view: View, circleId?: string, tab?: Tab) => setUi(u => ({ ...u, view, circleId: circleId ?? u.circleId, tab: tab ?? (circleId ? 'cal' : u.tab) })),
    jump: (date: string) => { const d = parse(date); setUi(u => ({ ...u, y: d.getFullYear(), m: d.getMonth() })); },
    signOut: async () => { await supabase().auth.signOut(); setUserId(null); },
  }), [data, reload, toast]);

  if (userId === undefined) return <div className="loading">読み込み中…</div>;
  if (userId === null) return <Login next={typeof window !== 'undefined' ? window.location.pathname + window.location.search : '/'} />;
  const ctx0SignOut = async () => { await supabase().auth.signOut(); setUserId(null); };
  if (!data || !ctx) {
    if (!loadErr) return <div className="loading">読み込み中…</div>;
    return (
      <div className="login"><div className="login-inner wrap">
        <section className="panel">
          <h2>読み込めませんでした</h2>
          <div className="warn">{loadErr}</div>
          {migrationHint(loadErr) && (
            <p className="note" style={{ margin: 0 }}>
              データベースの更新がまだのようです。Supabase の SQL Editor で <b>supabase/migrations/{migrationHint(loadErr)}</b> を実行してから、「もう一度読み込む」を押してください。
              実行済みなら、SQL Editor で <code>notify pgrst, &apos;reload schema&apos;;</code> を実行してみてください。
            </p>
          )}
          <p className="hint">管理者向けの確認情報<br />接続先：{projectHost()}<br />キーの種類：{keyKind()}<br />表示日時：{fmtDT(new Date())}</p>
          <div className="row">
            <button className="btn primary" onClick={() => reload()}>もう一度読み込む</button>
            <button className="btn" onClick={ctx0SignOut}>ログアウト</button>
          </div>
        </section>
      </div></div>
    );
  }

  const mine = myCircles(data);
  let view = ui.view;
  let circle: Circle | undefined = mine.find(c => c.id === ui.circleId);
  if (view === 'circle' && !circle) { circle = mine[0]; if (!circle) view = 'my'; }
  const me = data.profiles[data.meId];
  const move = (d: number) => setUi(u => {
    if (d === 0) { const t = new Date(); return { ...u, y: t.getFullYear(), m: t.getMonth() }; }
    const n = new Date(u.y, u.m + d, 1);
    return { ...u, y: n.getFullYear(), m: n.getMonth() };
  });

  return (
    <AppCtx.Provider value={ctx}>
      <header className="top"><div className="wrap">
        <div className="brand">つどいカレンダー</div>
        <div className="who">
          <a className="btn sm ghost" href="/help">使い方</a>
          <button className="btn sm ghost" onClick={() => setModal(<NotifySettings />)} aria-label="通知の設定">🔔 通知</button>
          <Avatar p={me} /><span className="name">{me?.display_name}</span><button className="btn sm ghost" onClick={ctx.signOut}>ログアウト</button>
        </div>
      </div></header>
      <nav className="circlebar" aria-label="サークル"><div className="wrap">
        <button className={`cpill my ${view === 'my' ? 'on' : ''}`} onClick={() => ctx.go('my')}>🔒 マイカレンダー</button>
        <button className={`cpill my ${view === 'week' ? 'on' : ''}`} onClick={() => ctx.go('week')}>🗓 週で調整</button>
        {mine.map(c => (
          <button key={c.id} className={`cpill ${view === 'circle' && circle?.id === c.id ? 'on' : ''}`} style={circleVar(c.color)} onClick={() => ctx.go('circle', c.id)}>
            <span className="dot" />{c.name}{pending(data, c) && <span className="ping" title="未回答の予定・投票があります" />}
          </button>
        ))}
        <button className="cpill add" onClick={() => setModal(<AddCircle />)}>＋ サークルを追加</button>
      </div></nav>
      <main className="wrap">
        <PendingBanner data={data} onGo={() => { ctx.go('my'); setTimeout(() => document.getElementById('pending-list')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50); }} />
        <UpcomingBanner data={data} />
        {mine.length === 0 && view === 'my' && (
          <div className="alert" style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}>
            まだサークルに入っていません。招待リンクを押すか、「＋ サークルを追加」から参加・作成してください。
          </div>
        )}
        {view === 'my' ? <MyView ui={ui} setUi={setUi} move={move} /> : view === 'week' ? <WeekBoard /> : <CircleView circle={circle!} ui={ui} setUi={setUi} move={move} />}
      </main>
      <footer><div className="wrap"><span>つどいカレンダー</span><span>困ったときはサークルの管理者に相談してください</span></div></footer>
      {modal && (
        <div className="backdrop" onClick={e => { if (e.target === e.currentTarget) setModal(null); }}>
          <div className="modal" role="dialog" aria-modal="true">
            <button className="mclose" onClick={() => setModal(null)} aria-label="閉じる">×</button>
            {modal}
          </div>
        </div>
      )}
      {toastMsg && <div className="toast" role="status">{toastMsg}</div>}
    </AppCtx.Provider>
  );
}

function pending(data: Data, c: Circle) {
  const t = off(0);
  return data.events.some(e => e.circle_id === c.id && e.date >= t && !myStatus(data, e.id) && !rsvpClosed(e))
    || data.polls.some(p => p.circle_id === c.id && !votingClosed(p) && !answered(data, p));
}

function stBadge(data: Data, eventId: string, closed: boolean) {
  const v = myStatus(data, eventId);
  if (v === 'yes') return <span className="st yes">参加</span>;
  if (v === 'maybe') return <span className="st maybe">未定</span>;
  if (v === 'no') return <span className="st no">不参加</span>;
  if (v === 'wait') return <span className="st wait">キャンセル待ち {waitlist(data, eventId).indexOf(data.meId) + 1}番目</span>;
  return closed ? <span className="st none">締め切り</span> : <span className="st none">未回答</span>;
}

type UI = { view: View; circleId: string; tab: Tab; y: number; m: number; showMaybe: boolean; showPoll: boolean };
type ViewProps = { ui: UI; setUi: React.Dispatch<React.SetStateAction<UI>>; move: (d: number) => void };

function pollCandidates(data: Data, polls: Data['polls'], withSub: boolean, open: (n: ReactNode) => void): Item[] {
  const busy = busyOf(data);
  const out: Item[] = [];
  for (const p of polls.filter(x => x.kind === 'date' && !votingClosed(x))) {
    const c = data.circles.find(x => x.id === p.circle_id)!;
    for (const o of optionsOf(data, p.id)) {
      const w = optionWhen(o);
      out.push({
        // 「翌1–3時」の候補も、カレンダーでは前日の夜に並べる
        key: `${p.id}-${o.id}`, date: o.date!, start: w.start, end: null, title: '候補：' + p.title, cls: 'poll',
        sub: withSub ? c.name : undefined, clash: clashes({ date: w.date, start: w.start, end: w.end }, busy),
        status: <>{!p.audience_all && <span className="st wait">🔒 限定</span>}{candidateStatus(data, p.id, o)}</>,
        onOpen: () => open(<PollCard id={p.id} showCircle inModal />),
      });
    }
  }
  return out;
}

/** 候補ひとつごとの自分の回答：この日程調整で答えた／ほかの日程調整で答えた空き／未回答 */
function candidateStatus(data: Data, pollId: string, o: Data['options'][number]) {
  const M = { o: '○', t: '△', x: '×', pick: '✓' } as const;
  if (!o.slot) {
    const v = data.votes.find(x => x.option_id === o.id && x.user_id === data.meId)?.value;
    return v ? <span className="st none">回答済み {M[v]}</span> : <span className="st todo">未回答</span>;
  }
  const v = myAnswerHere(data, pollId, o.date!, o.slot);
  if (v) return <span className="st none">回答済み {M[v]}</span>;
  const d = myDraft(data, pollId, o.date!, o.slot);
  if (d) return <span className="st maybe">下書き {M[d]}</span>;
  return <span className="st todo">未回答</span>;
}

function CircleView({ circle, ui, setUi, move }: ViewProps & { circle: Circle }) {
  const ctx = useApp();
  const { data, open } = ctx;
  const role = roleIn(data, circle.id);
  const busy = busyOf(data);
  const cps = data.polls.filter(p => p.circle_id === circle.id);
  const unans = cps.filter(p => !votingClosed(p) && !answered(data, p)).length;
  const tab = ui.tab;
  const setTab = (t: Tab) => setUi(u => ({ ...u, tab: t }));
  const [pollView, setPollView] = useState<'list' | 'cal'>(() => load<'list' | 'cal'>('tsudoi-pollview', 'list'));
  const choosePollView = (v: 'list' | 'cal') => { setPollView(v); store('tsudoi-pollview', v); };
  let body: ReactNode;
  if (tab === 'cal') {
    const items: Item[] = data.events.filter(e => e.circle_id === circle.id).map(e => ({
      key: e.id, date: e.date, start: e.start_time, end: e.end_time, title: e.title, cls: e.type === 'vc' ? 'vc' : 'ev',
      k: e.type === 'vc' ? 'VC' : undefined, full: isFull(data, e), style: circleVar(circle.color),
      sub: e.repeat_label ? `${e.repeat_label}の予定` : undefined,
      status: <>{!e.audience_all && <span className="st wait">🔒 限定</span>}{e.capacity ? (isFull(data, e) ? <span className="st clash">満員</span> : <span className="st none">{yesCount(data, e.id)}/{e.capacity}人</span>) : null}{stBadge(data, e.id, rsvpClosed(e))}</>,
      clash: clashes({ date: e.date, start: e.start_time, end: e.end_time }, busy, e.id),
      onOpen: () => open(<EventModal id={e.id} />),
    }));
    if (ui.showPoll) items.push(...pollCandidates(data, cps, false, open));
    body = (
      <>
        <CalNav y={ui.y} m={ui.m} onMove={move} />
        <div className="legend">
          <span><i style={{ background: `color-mix(in srgb,var(--c${circle.color % 6}) 25%,var(--surface))` }} />イベント</span>
          <span><i style={{ border: `1.5px solid var(--c${circle.color % 6})` }} />ボイスチャット</span>
          <span><i style={{ border: '1.5px dashed var(--muted)' }} />日程調整の候補日</span>
          <span><i className="cl" />あなたの予定と重なる</span>
          <label className="check"><input type="checkbox" checked={ui.showPoll} onChange={() => setUi(u => ({ ...u, showPoll: !u.showPoll }))} />候補日を表示</label>
        </div>
        <MonthGrid y={ui.y} m={ui.m} items={items} onAdd={d => open(<EventForm circleId={circle.id} date={d} />)} />
        <MonthList y={ui.y} m={ui.m} items={items} title="この月の予定" />
      </>
    );
  } else if (tab === 'poll' && pollView === 'cal') {
    body = <WeekBoard circleId={circle.id} embedded />;
  } else if (tab === 'poll') {
    const ps = [...cps].sort((a, b) => Number(votingClosed(a)) - Number(votingClosed(b)));
    body = <div className="polls">{ps.length ? ps.map(p => <PollCard key={p.id} id={p.id} />)
      : <div className="panel"><p className="muted" style={{ margin: 0 }}>日程調整・投票はまだありません。「＋ 日程調整・投票」から作れます。</p></div>}</div>;
  } else if (tab === 'card' && circle.use_cards) body = <CardsTab circle={circle} />;
  else if (tab === 'news') body = <NotifyTab circle={circle} />;
  else body = <MembersTab circle={circle} />;

  return (
    <>
      <section className="headrow">
        <div><h1>{circle.name}</h1><p className="muted">メンバー{data.members.filter(m => m.circle_id === circle.id).length}人・あなたは{role === 'admin' ? '管理者' : 'メンバー'}です</p></div>
        <div className="actions">
          <button className="btn primary" onClick={() => open(<EventForm circleId={circle.id} />)}>＋ 予定を作る</button>
          <button className="btn" onClick={() => open(<PollForm circleId={circle.id} onCreated={() => setTab('poll')} />)}>＋ 日程調整・投票</button>
        </div>
      </section>
      <div className="tabs" role="tablist">
        <button className={tab === 'cal' ? 'on' : ''} onClick={() => setTab('cal')}>カレンダー</button>
        <button className={tab === 'poll' ? 'on' : ''} onClick={() => setTab('poll')}>日程調整・投票{unans > 0 && <span className="count">{unans}</span>}</button>
        {circle.use_cards && <button className={tab === 'card' ? 'on' : ''} onClick={() => setTab('card')}>🎬 推しカード{themesToVote(data, circle.id) > 0 && <span className="count">{themesToVote(data, circle.id)}</span>}</button>}
        <button className={tab === 'news' ? 'on' : ''} onClick={() => setTab('news')}>Discordお知らせ</button>
        <button className={tab === 'mem' ? 'on' : ''} onClick={() => setTab('mem')}>メンバー・招待</button>
      </div>
      {tab === 'poll' && (
        <div className="seg" role="radiogroup" aria-label="表示">
          <label><input type="radio" name="pv" checked={pollView === 'list'} onChange={() => choosePollView('list')} /><span>一覧</span></label>
          <label><input type="radio" name="pv" checked={pollView === 'cal'} onChange={() => choosePollView('cal')} /><span>カレンダー</span></label>
        </div>
      )}
      {body}
    </>
  );
}

/** これからの予定のうち、自分に見えていて出欠をまだ答えていないもの */
function rsvpPending(data: Data) {
  const mine = new Set(myCircles(data).map(c => c.id));
  const t = off(0);
  return data.events.filter(e => mine.has(e.circle_id) && e.date >= t && !myStatus(data, e.id) && !rsvpClosed(e))
    .sort((a, b) => (a.date + (a.start_time || '')).localeCompare(b.date + (b.start_time || '')));
}

/** 画面の上に出す「未回答があります」のお知らせ */
function PendingBanner({ data, onGo }: { data: Data; onGo: () => void }) {
  const mine = new Set(myCircles(data).map(c => c.id));
  const polls = data.polls.filter(p => mine.has(p.circle_id) && !votingClosed(p) && !answered(data, p)).length;
  const events = rsvpPending(data).length;
  if (!polls && !events) return null;
  const parts = [polls ? `日程調整・投票 ${polls}件` : '', events ? `予定の出欠 ${events}件` : ''].filter(Boolean).join('・');
  return (
    <div className="banner" role="status">
      <span><b>未回答の日程があります！</b>（{parts}）</span>
      <button className="btn sm primary" onClick={onGo}>回答する</button>
    </div>
  );
}

function MyView({ ui, setUi, move }: ViewProps) {
  const { data, open } = useApp();
  const mine = myCircles(data);
  const ids = new Set(mine.map(c => c.id));
  const busy = busyOf(data);
  const items: Item[] = data.personal.map(p => ({
    key: p.id, date: p.date, start: p.start_time, end: p.end_time, title: p.title, cls: 'mine' as const, sub: '自分の予定',
    status: <span className="st none">非公開</span>, onOpen: () => open(<PersonalModal id={p.id} />),
  }));
  for (const e of data.events.filter(x => ids.has(x.circle_id))) {
    const v = myStatus(data, e.id);
    if (v === 'yes' || ((v === 'maybe' || v === 'wait') && ui.showMaybe)) {
      const c = data.circles.find(x => x.id === e.circle_id)!;
      items.push({
        key: e.id, date: e.date, start: e.start_time, end: e.end_time, title: e.title, cls: v === 'yes' ? 'ev' : 'maybe',
        k: e.type === 'vc' ? 'VC' : undefined, style: circleVar(c.color), sub: c.name, status: stBadge(data, e.id, rsvpClosed(e)),
        onOpen: () => open(<EventModal id={e.id} />),
      });
    }
  }
  items.forEach(i => { i.clash = clashes(i, busy, i.key); });
  const ops = data.polls.filter(p => ids.has(p.circle_id) && !votingClosed(p)).sort((a, b) => Number(answered(data, a)) - Number(answered(data, b)));
  if (ui.showPoll) items.push(...pollCandidates(data, ops, true, open));
  const unans = ops.filter(p => !answered(data, p)).length;
  const rsvpTodo = rsvpPending(data);
  const monthClash = monthItems(items, ui.y, ui.m).filter(i => i.cls !== 'poll' && i.clash?.length).length;
  return (
    <>
      <section className="headrow">
        <div><h1>マイカレンダー<span className="lock">🔒 あなただけに表示</span></h1><p className="muted">自分の予定と、「参加」と答えたサークルの予定がまとめて表示されます。</p></div>
        <div className="actions">
          <button className="btn primary" onClick={() => open(<PersonalForm />)}>＋ 自分の予定</button>
          <button className="btn" onClick={() => open(<SyncModal />)}>外部カレンダーと連携</button>
        </div>
      </section>
      <CalNav y={ui.y} m={ui.m} onMove={move} />
      {monthClash > 0 && <div className="alert">⚠ この月に、時間が重なっている予定が{monthClash}件あります。赤い枠の予定を確かめてください。</div>}
      <div className="legend">
        <span><i style={{ background: 'var(--fg)' }} />自分の予定（非公開）</span>
        {mine.map(c => <span key={c.id}><i style={{ background: `var(--c${c.color % 6})` }} />{c.name}</span>)}
        <span><i style={{ border: '1.5px dashed var(--muted)' }} />日程調整の候補日</span>
        <span><i className="cl" />時間が重なっている</span>
        <label className="check"><input type="checkbox" checked={ui.showMaybe} onChange={() => setUi(u => ({ ...u, showMaybe: !u.showMaybe }))} />「未定」「キャンセル待ち」も表示</label>
        <label className="check"><input type="checkbox" checked={ui.showPoll} onChange={() => setUi(u => ({ ...u, showPoll: !u.showPoll }))} />候補日を表示</label>
      </div>
      <MonthGrid y={ui.y} m={ui.m} items={items} onAdd={d => open(<PersonalForm date={d} />)} />
      <section className="list" id="pending-list">
        <h3>回答待ち{unans + rsvpTodo.length > 0 && <small>未回答 {unans + rsvpTodo.length}件</small>}</h3>
        {rsvpTodo.map(e => {
          const c = data.circles.find(x => x.id === e.circle_id)!;
          return (
            <button key={e.id} className="li pr" onClick={() => open(<EventModal id={e.id} />)}>
              <span className="ti"><span className="sw" style={circleVar(c.color)} />
                <span><span className="sub">{c.name}・予定の出欠・{fmt(e.date)} {tm(e.start_time, e.end_time)}</span><br />{e.title}</span>
              </span>
              <span className="sts"><span className="st todo">出欠を回答</span></span>
            </button>
          );
        })}
        {ops.length ? ops.map(p => {
          const c = data.circles.find(x => x.id === p.circle_id)!;
          return (
            <button key={p.id} className="li pr" onClick={() => open(<PollCard id={p.id} showCircle inModal />)}>
              <span className="ti"><span className="sw" style={circleVar(c.color)} />
                <span><span className="sub">{c.name}・{p.kind === 'choice' ? '投票' : '日程調整'}{p.deadline ? `・締め切り${fmtDT(new Date(p.deadline))}` : ''}</span><br />{p.title}</span>
              </span>
              <span className="sts">{(() => { const a = answerState(data, p); return a.state === 'done' ? <span className="st none">回答済み</span> : a.state === 'partial' ? <span className="st maybe">途中 {a.answered}/{a.total}</span> : <span className="st todo">回答する</span>; })()}</span>
            </button>
          );
        }) : rsvpTodo.length ? null : <div className="empty">回答待ちの日程調整・投票・予定はありません。</div>}
      </section>
      <MonthList y={ui.y} m={ui.m} items={items} title="この月のあなたの予定" />
    </>
  );
}

function AddCircle() {
  const { reload, toast, close, go } = useApp();
  const [codeIn, setCodeIn] = useState('');
  const [name, setName] = useState('');
  const [err, setErr] = useState('');
  async function join(e: React.FormEvent) {
    e.preventDefault();
    const raw = codeIn.trim();
    const code = raw.includes('/join/') ? raw.split('/join/')[1].split(/[?#]/)[0] : raw;
    const { data: cid, error } = await supabase().rpc('join_circle', { p_code: code });
    if (error) return setErr(errMsg(error));
    close(); await reload(); go('circle', cid as string); toast('サークルに参加しました');
  }
  async function create(e: React.FormEvent) {
    e.preventDefault();
    const { data: cid, error } = await supabase().rpc('create_circle', { p_name: name });
    if (error) return toast(errMsg(error));
    close(); await reload(); go('circle', cid as string, 'mem'); toast('サークルを作成しました。招待リンクをメンバーに伝えてください');
  }
  return (
    <>
      <div className="mh"><h2>サークルを追加</h2></div>
      <section className="sec"><h3>招待コードで参加する</h3>
        <form className="row" style={{ flexWrap: 'nowrap' }} onSubmit={join}>
          <input type="text" className="mono" placeholder="XXXX-XXXX" required style={{ flex: 1 }} autoComplete="off" value={codeIn} onChange={e => setCodeIn(e.target.value)} />
          <button className="btn primary">参加</button>
        </form>
        <div className="err">{err}</div>
        <p className="hint">招待リンクをもらった場合は、リンクを押すだけで参加できます。</p>
      </section>
      <section className="sec" style={{ borderTop: '1px solid var(--line)', paddingTop: 14 }}><h3>新しいサークルを作る</h3>
        <form className="row" style={{ flexWrap: 'nowrap' }} onSubmit={create}>
          <input type="text" placeholder="サークル名" required maxLength={24} style={{ flex: 1 }} value={name} onChange={e => setName(e.target.value)} />
          <button className="btn">作成</button>
        </form>
        <p className="muted" style={{ fontSize: 13, margin: 0 }}>作った人が管理者になり、招待リンクが発行されます。</p>
      </section>
    </>
  );
}

export function Login({ next = '/' }: { next?: string }) {
  const err = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('login_error');
  return (
    <div className="login"><div className="login-inner wrap">
      <div className="logo">つどいカレンダー<small>Discordのサークル向け、会員制の予定共有カレンダー</small></div>
      <section className="panel">
        <h2>ログイン</h2>
        <p className="muted" style={{ margin: 0, fontSize: 14 }}>Discordのアカウントでログインします。名前とアイコンはDiscordのものが使われます。</p>
        {err && <div className="warn">ログインできませんでした。もう一度お試しください。</div>}
        <button className="btn lg discord" onClick={() => signInWithDiscord(next)}>Discordでログイン</button>
        <p className="hint">サークルに参加するには、管理者から届いた招待リンクを押してください。</p>
        <p className="hint"><a href="/help">はじめての方へ：使い方マニュアル</a></p>
      </section>
    </div></div>
  );
}
