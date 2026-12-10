'use client';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { supabase } from '@/lib/supabase/client';
import { SUPABASE_KEY, SUPABASE_URL, keyKind, projectHost } from '@/lib/supabase/env';
import { loadData, migrationHint, signInWithDiscord } from '@/lib/load';
import type { Circle, Data } from '@/lib/types';
import {
  answerState, answered, busyOf, circleVar, clashes, fmt, myAnswerHere, myDraft, optionWhen, tm, errMsg, fmtDT, isFull, myCircles, myStatus, optionsOf, parse, roleIn,
  rsvpClosed, rsvpPending, votingClosed, waitlist, yesCount,
} from '@/lib/util';
import { AppCtx, useApp, type Ctx, type Tab, type View } from './ctx';
import { CalNav, MonthGrid, MonthList, monthItems, type Item } from './Calendar';
import { EventForm, EventModal } from './EventParts';
import { PollCard, PollForm } from './PollParts';
import { MembersTab, NotifyTab } from './CircleTabs';
import { CardModal, CardsTab } from './Cards';
import { ThemeModal, themesToVote } from './Themes';
import { PersonalForm, PersonalModal, SyncModal } from './Personal';
import WeekBoard from './WeekBoard';
import { AnswerView, CreateSheet, HomeView, MoreView, TabBar, pendingItems } from './Shell';

function load<T>(k: string, d: T): T { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } }
function store(k: string, v: unknown) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* 保存できなくても動く */ } }

export default function App() {
  if (!SUPABASE_URL || !SUPABASE_KEY) {
    return (
      <div className="login"><div className="login-inner wrap"><section className="panel">
        <h2>接続先の設定がありません</h2>
        <p className="muted" style={{ margin: 0 }}>このURLの環境に、Supabaseにつなぐための設定（NEXT_PUBLIC_SUPABASE_URL・NEXT_PUBLIC_SUPABASE_ANON_KEY）が入っていません。管理者は Vercel の Settings → Environments で、この環境（本番なら Production、お試し用なら Preview）に設定してから、もう一度デプロイしてください。</p>
      </section></div></div>
    );
  }
  return <AppMain />;
}

function AppMain() {
  const [userId, setUserId] = useState<string | null | undefined>(undefined);
  const [data, setData] = useState<Data | null>(null);
  const [loadErr, setLoadErr] = useState('');
  const [modal, setModal] = useState<ReactNode>(null);
  const [toastMsg, setToastMsg] = useState('');
  const toastTimer = useRef<ReturnType<typeof setTimeout>>();
  const now = new Date();
  const [ui, setUi] = useState({ view: 'home' as View, circleId: '', tab: 'cal' as Tab, y: now.getFullYear(), m: now.getMonth(), showMaybe: true, showPoll: true });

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
    if (!themeId && !cardId) return;
    window.history.replaceState(null, '', window.location.pathname);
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
  if (!circle) circle = mine[0];
  if ((view === 'circle' || view === 'settings') && !circle) view = 'home';
  const goView = (v: View) => { setUi(u => ({ ...u, view: v, tab: v === 'circle' && (u.tab === 'news' || u.tab === 'mem') ? 'cal' : u.tab })); window.scrollTo({ top: 0 }); };
  const openCreate = () => setModal(<CreateSheet circleId={circle?.id} />);
  const pend = pendingItems(data).total;
  const move = (d: number) => setUi(u => {
    if (d === 0) { const t = new Date(); return { ...u, y: t.getFullYear(), m: t.getMonth() }; }
    const n = new Date(u.y, u.m + d, 1);
    return { ...u, y: n.getFullYear(), m: n.getMonth() };
  });

  return (
    <AppCtx.Provider value={ctx}>
      <header className="top"><div className="wrap">
        <div className="brand">つどいカレンダー</div>
        {mine.length > 0 && (
          <label className="cswitch" style={circle ? circleVar(circle.color) : undefined}>
            <span className="dot" aria-hidden />
            <select aria-label="サークルを切り替える" value={circle?.id || ''} onChange={e => setUi(u => ({ ...u, circleId: e.target.value, view: u.view === 'home' || u.view === 'my' || u.view === 'answer' || u.view === 'more' ? 'circle' : u.view }))}>
              {mine.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
        )}
        <a className="qbtn" href="/help" aria-label="使い方">？</a>
      </div></header>
      <TabBar view={view} onGo={goView} onCreate={openCreate} count={pend} />
      <main className="wrap">
        {mine.length === 0 && (view === 'my' || view === 'home') && (
          <div className="alert" style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}>
            まだサークルに入っていません。招待リンクを押すか、「その他」→「サークルを追加」から参加・作成してください。
          </div>
        )}
        {view === 'home' ? <HomeView circle={circle} onGo={goView} onCreate={openCreate} />
          : view === 'my' ? <MyView ui={ui} setUi={setUi} move={move} />
          : view === 'week' ? <WeekBoard />
          : view === 'answer' ? <AnswerView />
          : view === 'more' ? <MoreView circle={circle} onGo={goView} onAddCircle={() => setModal(<AddCircle />)} onSettings={() => setUi(u => ({ ...u, view: 'settings', tab: 'mem' }))} />
          : view === 'settings' ? <SettingsView circle={circle!} tab={ui.tab === 'news' ? 'news' : 'mem'} setTab={t => setUi(u => ({ ...u, tab: t }))} onBack={() => goView('more')} />
          : <CircleView circle={circle!} ui={ui} setUi={setUi} move={move} />}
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
        <div><span className="eyebrow">みんなの予定</span><h1>{circle.name}</h1><p className="muted">メンバー{data.members.filter(m => m.circle_id === circle.id).length}人・あなたは{role === 'admin' ? '管理者' : 'メンバー'}です</p></div>
        <div className="actions">
          <button className="btn primary" onClick={() => open(<EventForm circleId={circle.id} />)}>＋ 予定を作る</button>
          <button className="btn" onClick={() => open(<PollForm circleId={circle.id} onCreated={() => setTab('poll')} />)}>＋ みんなの都合を聞く</button>
        </div>
      </section>
      <div className="tabs" role="tablist">
        <button className={tab === 'cal' ? 'on' : ''} onClick={() => setTab('cal')}>カレンダー</button>
        <button className={tab === 'poll' ? 'on' : ''} onClick={() => setTab('poll')}>みんなの都合を聞く{unans > 0 && <span className="count">{unans}</span>}</button>
        {circle.use_cards && <button className={tab === 'card' ? 'on' : ''} onClick={() => setTab('card')}>🎬 推しカード{themesToVote(data, circle.id) > 0 && <span className="count">{themesToVote(data, circle.id)}</span>}</button>}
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
        <div><h1>自分の予定<span className="lock">🔒 あなただけに表示</span></h1><p className="muted">自分の予定と、「参加」と答えたサークルの予定がまとめて表示されます。</p></div>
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

export function AddCircle() {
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
    close(); await reload(); go('settings', cid as string, 'mem'); toast('サークルを作成しました。招待リンクをメンバーに伝えてください');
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

/** サークルの設定（「その他」から）：メンバー・招待／Discordお知らせ */
function SettingsView({ circle, tab, setTab, onBack }: { circle: Circle; tab: 'mem' | 'news'; setTab: (t: Tab) => void; onBack: () => void }) {
  const { data } = useApp();
  const admin = roleIn(data, circle.id) === 'admin';
  return (
    <>
      <section className="headrow">
        <div><button className="btn sm ghost back" onClick={onBack}>‹ その他</button><h1>{admin ? 'サークルの設定' : 'メンバー・招待'}</h1><p className="muted">{circle.name}</p></div>
      </section>
      <div className="seg" role="radiogroup" aria-label="設定の種類">
        <label><input type="radio" name="st" checked={tab === 'mem'} onChange={() => setTab('mem')} /><span>メンバー・招待</span></label>
        <label><input type="radio" name="st" checked={tab === 'news'} onChange={() => setTab('news')} /><span>Discordお知らせ</span></label>
      </div>
      {tab === 'news' ? <NotifyTab circle={circle} /> : <MembersTab circle={circle} />}
    </>
  );
}
