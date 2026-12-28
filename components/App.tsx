'use client';
import LoginHelp from './LoginHelp';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { supabase } from '@/lib/supabase/client';
import { SUPABASE_KEY, SUPABASE_URL, keyKind, projectHost } from '@/lib/supabase/env';
import { loadData, migrationHint, signInWithDiscord } from '@/lib/load';
import { emptyChatTrash } from '@/lib/chatTrash';
import { startChatLive, useChatLive } from '@/lib/chatLive';
import type { Circle, Data } from '@/lib/types';
import {
  answered, busyOf, circleVar, clashes, myAnswerHere, myDraft, optionWhen, errMsg, fmtDT, myCircles, myStatus, optionsOf, parse, roleIn,
  rsvpClosed, votingClosed, waitlist,
} from '@/lib/util';
import { AppCtx, useApp, type ChatSum, type Ctx, type Tab, type View } from './ctx';
import { ChatList, ChatRoom } from './Chat';
import { CalNav, MonthGrid, MonthList, monthItems, type Item } from './Calendar';
import { EventModal } from './EventParts';
import { PollCard } from './PollParts';
import { MembersTab, NotifyTab } from './CircleTabs';
import { CardModal, CardsTab } from './Cards';
import { ThemeModal, themesToVote } from './Themes';
import { PersonalForm, PersonalModal, SyncModal } from './Personal';
import WeekBoard from './WeekBoard';
import { CircleMonth, MyList } from './Everyone';
import { TourHost, type Tour, type TourStep } from './Tour';
import { AnswerView, CreateSheet, HelpMenu, HomeView, MoreView, TabBar, pendingItems } from './Shell';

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
  // 閉じる前の確認（送っていない回答があるときなど）
  const guard = useRef<(() => boolean) | null>(null);
  // チュートリアル：見たものはアカウントに記録（0017 がまだなら端末に記録）
  const [seenTips, setSeenTips] = useState<string[] | null>(null);
  const [activeTour, setActiveTour] = useState<Tour | null>(null);
  const tourBusy = useRef(false);
  const [homeKey, setHomeKey] = useState(0);
  const requestClose = useCallback(() => {
    if (guard.current && !guard.current()) return;
    guard.current = null;
    setModal(null);
  }, []);
  const now = new Date();
  const [ui, setUi] = useState({ chatEvent: '', answerCircle: '', view: 'home' as View, circleId: '', tab: 'cal' as Tab, y: now.getFullYear(), m: now.getMonth(), showMaybe: true, showPoll: true });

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
  // 前に消しきれなかったチャット画像を、ログインのたびに片付ける
  useEffect(() => { if (userId) void emptyChatTrash(); }, [userId]);
  // チャットの未読（1分ごと・画面に戻ったとき）
  const [chats, setChats] = useState<Record<string, ChatSum> | null>({});
  const refreshChats = useCallback(async () => {
    if (!userId) return;
    const { data: rows, error } = await supabase().rpc('my_chats');
    if (error) { if (/my_chats|schema cache|does not exist|Could not find/i.test(error.message)) setChats(null); return; }
    setChats(Object.fromEntries(((rows as ChatSum[]) || []).map(r => [r.event_id, r])));
  }, [userId]);
  // チャットの新着をすぐ受け取り、未読の数とチャット一覧を読み直す
  useEffect(() => { if (userId) return startChatLive(); }, [userId]);
  useChatLive(null, () => { if (userId) refreshChats(); }, 800);
  useEffect(() => {
    if (!userId) return;
    refreshChats();
    const t = setInterval(() => { if (document.visibilityState === 'visible') refreshChats(); }, 60000);
    const onVis = () => { if (document.visibilityState === 'visible') refreshChats(); };
    document.addEventListener('visibilitychange', onVis);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', onVis); };
  }, [userId, refreshChats]);
  useEffect(() => {
    const onFocus = () => { if (document.visibilityState === 'visible') reload(); };
    document.addEventListener('visibilitychange', onFocus);
    return () => document.removeEventListener('visibilitychange', onFocus);
  }, [reload]);
  useEffect(() => { store('tsudoi-ui', { view: ui.view, circleId: ui.circleId }); }, [ui.view, ui.circleId]);
  // スマホの「戻る」（Discordの中のブラウザの「＜」など）で、開いている画面を閉じられるようにする
  const histPushed = useRef(false);
  const hasModal = !!modal;
  useEffect(() => {
    if (hasModal && !histPushed.current) {
      histPushed.current = true;
      window.history.pushState({ tsudoiModal: true }, '');
    } else if (!hasModal && histPushed.current) {
      histPushed.current = false;
      if (window.history.state?.tsudoiModal) window.history.back();
    }
  }, [hasModal]);
  useEffect(() => {
    const onPop = () => {
      if (!histPushed.current) return;
      histPushed.current = false;
      if (guard.current && !guard.current()) {
        // 閉じない（送っていない回答の確認など）ときは、戻る前の状態に戻す
        histPushed.current = true;
        window.history.pushState({ tsudoiModal: true }, '');
        return;
      }
      guard.current = null;
      setModal(null);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') requestClose(); };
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
    const chatId = q.get('chat');
    if (!themeId && !cardId && !eventId && !pollId && !chatId) return;
    window.history.replaceState(null, '', window.location.pathname);
    if (chatId) { setUi(u => ({ ...u, view: 'chat', chatEvent: chatId })); return; }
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

  useEffect(() => {
    if (!data || seenTips) return;
    setSeenTips(data.tips ?? load<string[]>('tsudoi-tips', []));
  }, [data, seenTips]);
  const saveTips = useCallback(async (next: string[]) => {
    setSeenTips(next);
    store('tsudoi-tips', next);
    if (data?.tips !== null && userId) {
      await supabase().from('tutorial_seen').upsert({ user_id: userId, seen: next, updated_at: new Date().toISOString() }, { onConflict: 'user_id' });
    }
  }, [data?.tips, userId]);
  const endTour = useCallback((id: string) => {
    setActiveTour(null);
    tourBusy.current = false;
    saveTips([...new Set([...(seenTips || []), id])]);
  }, [seenTips, saveTips]);

  const ctx: Ctx | null = useMemo(() => data && ({
    data, reload, toast,
    open: (n: ReactNode) => { guard.current = null; setModal(n); },
    close: () => { guard.current = null; setModal(null); },
    setCloseGuard: (fn: (() => boolean) | null) => { guard.current = fn; },
    tour: (id: string, steps: TourStep[]) => {
      if (!seenTips || seenTips.includes(id) || tourBusy.current) return;
      tourBusy.current = true;
      setTimeout(() => setActiveTour({ id, steps }), 350);
    },
    resetTips: async () => { await saveTips([]); },
    go: (view: View, circleId?: string, tab?: Tab) => setUi(u => ({ ...u, view, circleId: circleId ?? u.circleId, tab: tab ?? (circleId ? 'cal' : u.tab) })),
    jump: (date: string) => { const d = parse(date); setUi(u => ({ ...u, y: d.getFullYear(), m: d.getMonth() })); },
    signOut: async () => { await supabase().auth.signOut(); setUserId(null); },
    chats, refreshChats,
    openChat: (eventId: string) => { setUi(u => ({ ...u, view: 'chat', chatEvent: eventId })); window.scrollTo({ top: 0 }); },
  }), [data, reload, toast, seenTips, saveTips, chats, refreshChats]);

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
  const goView = (v: View) => { setUi(u => ({ ...u, view: v, answerCircle: '', chatEvent: '', tab: v === 'circle' && (u.tab === 'news' || u.tab === 'mem') ? 'cal' : u.tab })); window.scrollTo({ top: 0 }); };
  const openCreate = (cid?: string) => setModal(<CreateSheet circleId={cid || circle?.id} />);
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
        <div className="hd-right">
          <button type="button" className="qbtn" onClick={() => setModal(<HelpMenu onReplay={() => { setUi(u => ({ ...u, view: 'home' })); setHomeKey(k => k + 1); }} />)} aria-label="使い方">？</button>
          <button type="button" className={`morebtn ${view === 'more' || view === 'settings' ? 'on' : ''}`} onClick={() => goView('more')} aria-label="その他（通知・設定・ログアウト）">⋯</button>
        </div>
      </div></header>
      <TabBar view={view} onGo={goView} onCreate={() => openCreate()} count={pend} chat={chats ? Object.values(chats).reduce((s, c) => s + c.unread, 0) : 0} hidden={view === 'chat' && !!ui.chatEvent} />
      <main className={`wrap ${view === 'chat' && ui.chatEvent ? 'in-room' : ''}`}>
        {mine.length === 0 && (view === 'my' || view === 'home') && (
          <div className="alert" style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}>
            まだサークルに入っていません。招待リンクを押すか、右上の「…」→「サークルを追加」から参加・作成してください。
          </div>
        )}
        {view === 'home' ? <HomeView key={homeKey} onGo={goView} />
          : view === 'my' ? <MyView ui={ui} setUi={setUi} move={move} />
          : view === 'week' ? <WeekBoard />
          : view === 'chat' ? (ui.chatEvent
            ? <ChatRoom key={ui.chatEvent} eventId={ui.chatEvent} onBack={() => { setUi(u => ({ ...u, chatEvent: '' })); refreshChats(); }} />
            : <ChatList onOpen={id => { setUi(u => ({ ...u, chatEvent: id })); window.scrollTo({ top: 0 }); }} />)
          : view === 'answer' ? <AnswerView circleId={ui.answerCircle || undefined} onClear={() => setUi(u => ({ ...u, answerCircle: '' }))} />
          : view === 'more' ? <MoreView onGo={goView} onAddCircle={() => setModal(<AddCircle />)} />
          : view === 'settings' ? <SettingsView circle={circle!} tab={ui.tab === 'news' ? 'news' : 'mem'} setTab={t => setUi(u => ({ ...u, tab: t }))} onBack={() => goView('circle')} />
          : <CircleView circle={circle!} ui={ui} setUi={setUi} move={move} onCreate={openCreate} />}
      </main>
      <footer><div className="wrap"><span>つどいカレンダー</span><span>困ったときはサークルの管理者に相談してください</span></div></footer>
      {modal && (
        <div className="backdrop" onClick={e => { if (e.target === e.currentTarget) requestClose(); }}>
          <div className="modal" role="dialog" aria-modal="true">
            <button className="mclose" onClick={requestClose} aria-label="閉じる">×</button>
            {modal}
          </div>
        </div>
      )}
      {toastMsg && <div className="toast" role="status">{toastMsg}</div>}
      {activeTour && <TourHost tour={activeTour} onEnd={endTour} />}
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

type UI = { chatEvent: string; answerCircle: string; view: View; circleId: string; tab: Tab; y: number; m: number; showMaybe: boolean; showPoll: boolean };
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

/** 候補ひとつごとの自分の回答：この「都合を聞く」で答えた／ほかの「都合を聞く」で答えた空き／未回答 */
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

function CircleView({ circle, ui, setUi, move, onCreate }: ViewProps & { circle: Circle; onCreate: (cid?: string) => void }) {
  const ctx = useApp();
  const { data } = ctx;
  const role = roleIn(data, circle.id);
  const cps = data.polls.filter(p => p.circle_id === circle.id);
  const unans = cps.filter(p => !votingClosed(p) && !answered(data, p)).length;
  const tab = ui.tab;
  const setTab = (t: Tab) => setUi(u => ({ ...u, tab: t }));
  const [pollView, setPollView] = useState<'list' | 'cal'>(() => load<'list' | 'cal'>('tsudoi-pollview', 'list'));
  const choosePollView = (v: 'list' | 'cal') => { setPollView(v); store('tsudoi-pollview', v); };
  let body: ReactNode;
  if (tab === 'cal' || tab === 'news' || tab === 'mem') {
    body = <CircleMonth circle={circle} y={ui.y} m={ui.m} onMove={move} />;
  } else if (tab === 'poll' && pollView === 'cal') {
    body = <WeekBoard circleId={circle.id} embedded />;
  } else if (tab === 'poll') {
    const ps = [...cps].sort((a, b) => Number(votingClosed(a)) - Number(votingClosed(b)));
    body = <div className="polls">{ps.length ? ps.map(p => <PollCard key={p.id} id={p.id} />)
      : <div className="panel"><p className="muted" style={{ margin: 0 }}>都合を聞く・投票はまだありません。「このサークルで予定を作る」→「みんなの都合を聞く」から作れます。</p></div>}</div>;
  } else body = circle.use_cards ? <CardsTab circle={circle} /> : <CircleMonth circle={circle} y={ui.y} m={ui.m} onMove={move} />;

  return (
    <>
      <section className="panel circle-card">
        <label className="csel" style={circleVar(circle.color)}>
          <span className="ic" aria-hidden>👥</span>
          <select aria-label="サークルを選ぶ" value={circle.id} onChange={e => setUi(u => ({ ...u, circleId: e.target.value }))}>
            {myCircles(data).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        <div className="cmeta-row">
          <p className="muted cmeta">{role === 'guest' ? 'あなたはゲストです（招待された予定・グループ向けの予定だけが見えます）' : <>メンバー{data.members.filter(m => m.circle_id === circle.id && m.role !== 'guest').length}人{data.members.some(m => m.circle_id === circle.id && m.role === 'guest') ? `・ゲスト${data.members.filter(m => m.circle_id === circle.id && m.role === 'guest').length}人` : ''}・あなたは{role === 'admin' ? '管理者' : 'メンバー'}です</>}</p>
          <button className="btn sm ghost" onClick={() => setUi(u => ({ ...u, view: 'settings', tab: 'mem' }))}>⚙ {role === 'admin' ? 'サークルの設定' : role === 'guest' ? 'メンバー' : 'メンバー・招待'}</button>
        </div>
        <div className="cc-actions">
          {role !== 'guest' && <button className="btn primary" onClick={() => onCreate(circle.id)}>＋ このサークルで予定を作る</button>}
          <button className="btn" onClick={() => setUi(u => ({ ...u, view: 'answer', answerCircle: circle.id }))}>✅ このサークルの回答（{pendingItems(data, circle.id).total}件）</button>
        </div>
      </section>
      <div className="tabs" role="tablist">
        <button className={tab === 'cal' ? 'on' : ''} onClick={() => setTab('cal')}>カレンダー</button>
        <button className={tab === 'poll' ? 'on' : ''} onClick={() => setTab('poll')}>みんなの都合を聞く{unans > 0 && <span className="count">{unans}</span>}</button>
        {circle.use_cards && role !== 'guest' && <button className={tab === 'card' ? 'on' : ''} onClick={() => setTab('card')}>🎬 推しカード{themesToVote(data, circle.id) > 0 && <span className="count">{themesToVote(data, circle.id)}</span>}</button>}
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
  const [mode, setMode] = useState<'list' | 'week' | 'month'>(() => load<'list' | 'week' | 'month'>('tsudoi-myview', 'list'));
  const chooseMode = (m: 'list' | 'week' | 'month') => { setMode(m); store('tsudoi-myview', m); };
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
      <div className="seg" role="radiogroup" aria-label="表示">
        {(['list', 'week', 'month'] as const).map(k => (
          <label key={k}><input type="radio" name="myv" checked={mode === k} onChange={() => chooseMode(k)} /><span>{k === 'list' ? 'リスト' : k === 'week' ? '週' : '月'}</span></label>
        ))}
      </div>
      {mode === 'month' ? (
        <>
          <CalNav y={ui.y} m={ui.m} onMove={move} />
          {monthClash > 0 && <div className="alert">⚠ この月に、時間が重なっている予定が{monthClash}件あります。赤い枠の予定を確かめてください。</div>}
          <div className="legend">
            <span><i style={{ background: 'var(--fg)' }} />自分の予定（非公開）</span>
            {mine.map(c => <span key={c.id}><i style={{ background: `var(--c${c.color % 6})` }} />{c.name}</span>)}
            <span><i style={{ border: '1.5px dashed var(--muted)' }} />都合を聞く候補</span>
            <span><i className="cl" />時間が重なっている</span>
            <label className="check"><input type="checkbox" checked={ui.showMaybe} onChange={() => setUi(u => ({ ...u, showMaybe: !u.showMaybe }))} />「未定」「キャンセル待ち」も表示</label>
            <label className="check"><input type="checkbox" checked={ui.showPoll} onChange={() => setUi(u => ({ ...u, showPoll: !u.showPoll }))} />候補日を表示</label>
          </div>
          <MonthGrid y={ui.y} m={ui.m} items={items} onAdd={d => open(<PersonalForm date={d} />)} />
          <MonthList y={ui.y} m={ui.m} items={items} title="この月のあなたの予定" />
        </>
      ) : (
        <>
          <label className="check" style={{ fontSize: 13 }}><input type="checkbox" checked={ui.showMaybe} onChange={() => setUi(u => ({ ...u, showMaybe: !u.showMaybe }))} />「未定」「キャンセル待ち」も表示</label>
          <MyList items={items.filter(i => i.cls !== 'poll')} mode={mode} />
        </>
      )}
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
  return (
    <div className="login"><div className="login-inner wrap">
      <div className="logo">つどいカレンダー<small>Discordのサークル向け、会員制の予定共有カレンダー</small></div>
      <section className="panel">
        <h2>ログイン</h2>
        <p className="muted" style={{ margin: 0, fontSize: 14 }}>Discordのアカウントでログインします。名前とアイコンはDiscordのものが使われます。</p>
        <LoginHelp />
        <button className="btn lg discord" onClick={() => signInWithDiscord(next)}>Discordでログイン</button>
        <p className="hint">サークルに参加するには、管理者から届いた招待リンクを押してください。</p>
        <p className="hint"><a href="/help">はじめての方へ：使い方マニュアル</a></p>
      </section>
    </div></div>
  );
}

/** サークルの設定（右上の「…」から）：メンバー・招待／Discordお知らせ */
function SettingsView({ circle, tab, setTab, onBack }: { circle: Circle; tab: 'mem' | 'news'; setTab: (t: Tab) => void; onBack: () => void }) {
  const { data } = useApp();
  const admin = roleIn(data, circle.id) === 'admin';
  return (
    <>
      <section className="headrow">
        <div><button className="btn sm ghost back" onClick={onBack}>‹ みんなの予定</button><h1>{admin ? 'サークルの設定' : roleIn(data, circle.id) === 'guest' ? 'メンバー' : 'メンバー・招待'}</h1><p className="muted">「{circle.name}」の設定です</p></div>
      </section>
      {roleIn(data, circle.id) !== 'guest' && (
        <div className="seg" role="radiogroup" aria-label="設定の種類">
          <label><input type="radio" name="st" checked={tab === 'mem'} onChange={() => setTab('mem')} /><span>メンバー・招待</span></label>
          <label><input type="radio" name="st" checked={tab === 'news'} onChange={() => setTab('news')} /><span>Discordお知らせ</span></label>
        </div>
      )}
      {tab === 'news' && roleIn(data, circle.id) !== 'guest' ? <NotifyTab circle={circle} /> : <MembersTab circle={circle} />}
    </>
  );
}
