'use client';
import { Fragment, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { supabase } from '@/lib/supabase/client';
import { useChatLive } from '@/lib/chatLive';
import { canManage, circleVar, errMsg, fmt, iso, nameOf, tm, yesCount } from '@/lib/util';
import { Avatar, useApp, type ChatSum } from './ctx';
import { EventModal } from './EventParts';

export const MSG_STAMPS = ['👍', '🎉', '😂', '🙏', '👀', '🔥'];
const MAX_LEN = 2000;

export type ChatMsg = { id: string; event_id: string; user_id: string; body: string; created_at: string; reply_to?: string | null; image_path?: string | null; image_expired?: boolean; edited_at?: string | null };
type Reaction = { comment_id: string; user_id: string; emoji: string };

const hhmm = (s: string) => { const d = new Date(s); return `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`; };
const dayOf = (s: string) => iso(new Date(s));

/** 最後の書き込みの時刻：今日なら時刻、それ以外は日付 */
export function whenShort(s: string) {
  const d = new Date(s);
  return dayOf(s) === iso(new Date()) ? hhmm(s) : `${d.getMonth() + 1}/${d.getDate()}`;
}

/** 本文の中のURLを押せるリンクにする（改行はそのまま） */
export function Linkify({ text }: { text: string }) {
  const parts = text.split(/(https?:\/\/[^\s<>「」、。）)]+)/g);
  return <>{parts.map((p, i) => (i % 2 ? <a key={i} href={p} target="_blank" rel="noopener noreferrer">{p}</a> : <Fragment key={i}>{p}</Fragment>))}</>;
}

export function previewText(body: string | null | undefined, image?: boolean | string | null) {
  const b = (body || '').replace(/\s+/g, ' ').trim();
  return b || (image ? '📷 画像' : '');
}

/* ---------- 画像の大きさの上限 ---------- */
const MB = 1024 * 1024;
/** 選べる元の画像の上限（これより大きいものは選んだ時点で断る） */
const MAX_PICK = 20 * MB;
/** GIFは縮められないので、元の大きさで上限をかける */
const MAX_GIF = 2 * MB;
/** 縮めたあとの目標（これを超えたら画質と大きさを下げて作り直す） */
const TARGET = 1 * MB;
/** 送れる上限（データベース側の上限と同じ。0024で設定） */
const MAX_SEND = 2 * MB;
/** 一度に選べる枚数 */
const MAX_FILES = 10;
const mbText = (n: number) => `${(n / MB).toFixed(1)}MB`;

/** 画像を小さくしてから送る（長い辺を1600pxに。1MBを超えたら画質と大きさを下げて作り直す。GIFはそのまま） */
async function shrink(file: File): Promise<Blob> {
  if (file.type === 'image/gif') return file;
  try {
    const url = URL.createObjectURL(file);
    const img = await new Promise<HTMLImageElement>((ok, ng) => { const i = new Image(); i.onload = () => ok(i); i.onerror = ng; i.src = url; });
    URL.revokeObjectURL(url);
    let best: Blob | null = null;
    for (const [side, q] of [[1600, 0.85], [1600, 0.72], [1280, 0.7], [1024, 0.65]] as const) {
      const k = Math.min(1, side / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
      const g = c.getContext('2d')!;
      g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); // 透明な部分を白に（JPEGで黒くならないように）
      g.drawImage(img, 0, 0, c.width, c.height);
      const out = await new Promise<Blob | null>(ok => c.toBlob(ok, 'image/jpeg', q));
      if (!out) break;
      best = out;
      if (out.size <= TARGET) break;
    }
    return best || file;
  } catch { return file; }
}

/* ---------- チャットの一覧（下のメニューの「チャット」） ---------- */
export function ChatList({ onOpen }: { onOpen: (eventId: string) => void }) {
  const { data, chats } = useApp();
  if (chats === null) {
    return (
      <section className="panel">
        <h1 style={{ margin: 0 }}>チャット</h1>
        <p className="note" style={{ margin: 0 }}>チャットを使うには、データベースの更新（supabase/migrations/0022_event_chat.sql）が必要です。管理者に伝えてください。</p>
      </section>
    );
  }
  const rows = Object.values(chats)
    .map(c => ({ c, e: data.events.find(x => x.id === c.event_id) }))
    .filter((r): r is { c: ChatSum; e: NonNullable<typeof r.e> } => !!r.e);
  const today = iso(new Date());
  const byLast = (a: (typeof rows)[number], b: (typeof rows)[number]) => (b.c.unread > 0 ? 1 : 0) - (a.c.unread > 0 ? 1 : 0) || (b.c.last_at || '').localeCompare(a.c.last_at || '');
  // 書き込みがある予定：これからの予定と、終わった予定（終わったものはたたんでおく。未読があるものは上に出す）
  const withMsg = rows.filter(r => r.c.total > 0 && (r.e.date >= today || r.c.unread > 0)).sort(byLast);
  const past = rows.filter(r => r.c.total > 0 && r.e.date < today && r.c.unread === 0).sort(byLast);
  // 書き込みがまだの予定：毎週の予定などは、次の1回だけ
  const seen = new Set<string>();
  const quiet = rows.filter(r => r.c.total === 0 && r.e.date >= today)
    .sort((a, b) => (a.e.date + (a.e.start_time || '')).localeCompare(b.e.date + (b.e.start_time || '')))
    .filter(r => { const k = r.e.series_id || r.e.id; if (seen.has(k)) return false; seen.add(k); return true; });
  const row = ({ c, e }: (typeof rows)[number]) => {
    const circle = data.circles.find(x => x.id === e.circle_id);
    return (
      <button key={e.id} type="button" className={`chat-row ${c.unread ? 'unread' : ''}`} onClick={() => onOpen(e.id)}>
        <span className="chat-ic" aria-hidden>{e.type === 'vc' ? '🎧' : '🎬'}</span>
        <span className="chat-what">
          <span className="chat-t"><b>{e.title}</b>{c.last_at && <small>{whenShort(c.last_at)}</small>}</span>
          <small className="chat-sub">{fmt(e.date)} {e.start_time ? tm(e.start_time, e.end_time) : ''}・<i className="dot" style={circle ? circleVar(circle.color) : undefined} />{circle?.name}</small>
          <span className="chat-last">{c.total ? <>{nameOf(data, c.last_user).split(/[\s　]/)[0]}：{previewText(c.last_body, c.last_image)}</> : <span className="muted">まだ書き込みはありません</span>}</span>
        </span>
        {c.unread > 0 && <span className="chat-bd" aria-label={`未読${c.unread}件`}>{c.unread}</span>}
      </button>
    );
  };
  return (
    <>
      <section className="headrow"><div><h1>チャット</h1><p className="muted">参加する予定と、最近書き込みがあった予定のチャットです。</p></div></section>
      {withMsg.length === 0 && quiet.length === 0 && past.length === 0 && <p className="muted empty-box">まだチャットはありません。予定を開いて「チャットを開く」から書き込めます。</p>}
      {withMsg.length > 0 && <div className="chat-list">{withMsg.map(row)}</div>}
      {quiet.length > 0 && (
        <details className="chat-fold" open={withMsg.length === 0}>
          <summary>書き込みがまだの予定（{quiet.length}）</summary>
          <div className="chat-list">{quiet.map(row)}</div>
        </details>
      )}
      {past.length > 0 && (
        <details className="chat-fold">
          <summary>終わった予定（{past.length}）</summary>
          <div className="chat-list">{past.map(row)}</div>
        </details>
      )}
    </>
  );
}

/* ---------- イベントのチャット ---------- */
export function ChatRoom({ eventId, onBack }: { eventId: string; onBack: () => void }) {
  const { data, toast, open, refreshChats, tour, chats } = useApp();
  const e = data.events.find(x => x.id === eventId);
  const [msgs, setMsgs] = useState<ChatMsg[] | null>(null);
  const [reacts, setReacts] = useState<Reaction[]>([]);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [text, setText] = useState('');
  const [replyTo, setReplyTo] = useState<ChatMsg | null>(null);
  const [editing, setEditing] = useState<ChatMsg | null>(null);
  const [files, setFiles] = useState<{ f: File; url: string }[]>([]);
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);
  const [sending, setSending] = useState(false);
  const [menu, setMenu] = useState<ChatMsg | null>(null);
  const [flash, setFlash] = useState('');
  const endRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const lastCount = useRef(0);
  const urlsRef = useRef<Record<string, string>>({});
  const fileIn = useRef<HTMLInputElement>(null);
  const press = useRef<ReturnType<typeof setTimeout>>();
  const taRef = useRef<HTMLTextAreaElement>(null);
  const ready = chats !== null;

  const load = useCallback(async () => {
    const sb = supabase();
    const { data: rows, error } = await sb.from('event_comments').select('*').eq('event_id', eventId).order('created_at');
    if (error) { toast(errMsg(error)); return; }
    const list = (rows || []) as ChatMsg[];
    setMsgs(list);
    if (ready && list.length) {
      const r = await sb.from('comment_reactions').select('comment_id,user_id,emoji').in('comment_id', list.map(m => m.id));
      if (!r.error) setReacts(r.data as Reaction[]);
    }
    const need = list.map(m => m.image_path).filter((p): p is string => !!p && !urlsRef.current[p]);
    if (need.length) {
      const s = await sb.storage.from('chat').createSignedUrls(need, 60 * 60 * 6);
      if (!s.error && s.data) {
        const next = { ...urlsRef.current };
        for (const x of s.data) if (x.path && x.signedUrl) next[x.path] = x.signedUrl;
        urlsRef.current = next;
        setUrls(next);
      }
    }
    if (list.length !== lastCount.current) {
      const nearBottom = !listRef.current || window.innerHeight + window.scrollY >= document.body.scrollHeight - 160;
      const first = lastCount.current === 0;
      lastCount.current = list.length;
      if (ready) { await sb.rpc('mark_chat_read', { p_event: eventId }); refreshChats(); }
      if (first || nearBottom) setTimeout(() => endRef.current?.scrollIntoView({ block: 'end' }), 30);
    }
  }, [eventId, ready, toast, refreshChats]);

  useEffect(() => {
    lastCount.current = 0;
    load();
    // Realtime が使えないときのための定期的な読み込み・画面に戻ったときもすぐ読み直す
    const t = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 10000);
    const onVis = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', onVis);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', onVis); };
  }, [load]);
  // 新しい書き込み・編集・削除・スタンプがあったら、すぐ読み直す
  useChatLive(eventId, () => { if (document.visibilityState === 'visible') load(); });

  useEffect(() => {
    if (!msgs) return;
    tour('chat', [
      { sel: '.chat-compose', text: 'ここから書き込みます。改行もできます。左のボタンで画像も送れます。' },
      ...(msgs.length ? [{ sel: '.chat-msg', text: '書き込みを長押し（パソコンは右クリック）すると、スタンプ・返信・編集・コピー・削除ができます。' }] : []),
    ]);
  }, [msgs === null]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!e) return <section className="panel"><p className="muted">この予定は削除されました。</p><button className="btn" onClick={onBack}>‹ チャット一覧</button></section>;
  const circle = data.circles.find(c => c.id === e.circle_id);
  const byId = new Map((msgs || []).map(m => [m.id, m]));
  const canDelete = (m: ChatMsg) => m.user_id === data.meId || canManage(data, e);

  function pick(ev: React.ChangeEvent<HTMLInputElement>) {
    const list = Array.from(ev.target.files || []);
    ev.target.value = '';
    addFiles(list);
  }
  /** パソコンでドラッグ＆ドロップ・貼り付け（Ctrl+V）した画像も、同じように入れる */
  const hasFiles = (ev: React.DragEvent) => Array.from(ev.dataTransfer?.types || []).includes('Files');
  const onDragEnter = (ev: React.DragEvent) => { if (!hasFiles(ev) || editing) return; ev.preventDefault(); dragDepth.current += 1; setDragging(true); };
  const onDragOver = (ev: React.DragEvent) => { if (!hasFiles(ev) || editing) return; ev.preventDefault(); ev.dataTransfer.dropEffect = 'copy'; };
  const onDragLeave = (ev: React.DragEvent) => { if (!hasFiles(ev)) return; dragDepth.current = Math.max(0, dragDepth.current - 1); if (!dragDepth.current) setDragging(false); };
  const onDrop = (ev: React.DragEvent) => {
    if (!hasFiles(ev)) return;
    ev.preventDefault(); dragDepth.current = 0; setDragging(false);
    if (editing) return toast('書き込みを直している間は、画像を入れられません');
    addFiles(Array.from(ev.dataTransfer.files || []));
  };
  const onPaste = (ev: React.ClipboardEvent) => {
    const imgs = Array.from(ev.clipboardData?.files || []).filter(f => /^image\//.test(f.type));
    if (!imgs.length || editing) return;
    ev.preventDefault();
    addFiles(imgs);
  };
  function addFiles(list: File[]) {
    if (!list.length) return;
    const ok: File[] = [];
    const skipped: string[] = [];
    for (const f of list) {
      if (!/^image\//.test(f.type)) skipped.push(`${f.name}（画像ではありません）`);
      else if (f.size > MAX_PICK) skipped.push(`${f.name}（${mbText(f.size)}・${mbText(MAX_PICK)}まで）`);
      else if (f.type === 'image/gif' && f.size > MAX_GIF) skipped.push(`${f.name}（GIFは${mbText(MAX_GIF)}まで）`);
      else ok.push(f);
    }
    const room = MAX_FILES - files.length;
    const add = ok.slice(0, Math.max(0, room));
    const over = ok.length - add.length;
    if (add.length) setFiles(cur => [...cur, ...add.map(f => ({ f, url: URL.createObjectURL(f) }))]);
    const notes = [
      skipped.length ? `入れられない画像がありました：${skipped.join('、')}` : '',
      over > 0 ? `一度に送れるのは${MAX_FILES}枚までです（${over}枚は入れませんでした）` : '',
    ].filter(Boolean);
    if (notes.length) toast(notes.join('／'));
  }
  function dropFile(i: number) {
    setFiles(cur => { const x = cur[i]; if (x) URL.revokeObjectURL(x.url); return cur.filter((_, j) => j !== i); });
  }
  function clearFiles() {
    setFiles(cur => { cur.forEach(x => URL.revokeObjectURL(x.url)); return []; });
  }
  async function saveEdit() {
    if (!editing || sending) return;
    const body = text.replace(/\s+$/, '');
    if (!body.trim() && !editing.image_path && !editing.image_expired) return toast('文章を入れてください（消したいときは「削除する」を使ってください）');
    if (body.length > MAX_LEN) return toast(`${MAX_LEN}文字までです（いま${body.length}文字）`);
    setSending(true);
    const { error } = await supabase().from('event_comments').update({ body }).eq('id', editing.id);
    setSending(false);
    if (error) return toast(/permission denied/i.test(error.message) ? '書き込みの編集は、データベースの更新（supabase/migrations/0023_chat_edit_push.sql）のあとで使えます' : errMsg(error));
    setEditing(null); setText('');
    if (taRef.current) taRef.current.style.height = '';
    toast('直しました');
    load();
  }
  function startEdit(m: ChatMsg) {
    setMenu(null); setReplyTo(null);
    clearFiles();
    setEditing(m); setText(m.body);
    setTimeout(() => {
      const ta = taRef.current;
      if (ta) { ta.focus(); ta.style.height = ''; ta.style.height = `${Math.min(ta.scrollHeight, 160)}px`; }
    }, 50);
  }
  /** 画像を1枚アップロードして、置き場所を返す（失敗したら理由を出して null） */
  async function upload(f: File): Promise<string | null> {
    const sb = supabase();
    const blob = await shrink(f);
    if (blob.size > MAX_SEND) { toast(`画像が大きすぎて送れません（小さくしても${mbText(blob.size)}。${mbText(MAX_SEND)}まで）`); return null; }
    const ext = blob.type === 'image/gif' ? 'gif' : blob.type === 'image/png' ? 'png' : blob.type === 'image/webp' ? 'webp' : 'jpg';
    const path = `${eventId}/${crypto.randomUUID()}.${ext}`;
    const up = await sb.storage.from('chat').upload(path, blob, { contentType: blob.type || 'image/jpeg' });
    if (up.error) { toast(/exceeded|too large|payload/i.test(up.error.message) ? `画像が大きすぎて送れません（${mbText(MAX_SEND)}まで）` : `画像を送れませんでした：${errMsg(up.error)}`); return null; }
    return path;
  }
  /**
   * 送る。画像が複数のときは1枚ずつ別の書き込みにする（文章と返信は1枚目に付ける）。
   * 途中で失敗したら、送れなかった画像は入力欄に残す。
   */
  async function send() {
    if (editing) return saveEdit();
    const body = text.replace(/\s+$/, '');
    if ((!body.trim() && !files.length) || sending) return;
    if (body.length > MAX_LEN) return toast(`${MAX_LEN}文字までです（いま${body.length}文字）`);
    if (!ready && (files.length || replyTo || body.length > 200)) return toast('画像・返信・長い文章は、データベースの更新（0022）のあとで使えます');
    setSending(true);
    const sb = supabase();
    const queue = files.slice();
    let sent = 0;
    try {
      const total = Math.max(1, queue.length);
      for (let i = 0; i < total; i++) {
        const item = queue[i];
        const image_path = item ? await upload(item.f) : null;
        if (item && !image_path) break;
        const row: Record<string, unknown> = { event_id: eventId, user_id: data.meId, body: i === 0 ? body : '' };
        if (image_path) row.image_path = image_path;
        if (i === 0 && replyTo) row.reply_to = replyTo.id;
        const { error } = await sb.from('event_comments').insert(row);
        if (error) {
          if (image_path) await sb.storage.from('chat').remove([image_path]);
          toast(errMsg(error));
          break;
        }
        sent++;
        if (i === 0) { setText(''); setReplyTo(null); if (taRef.current) taRef.current.style.height = ''; }
        if (item) { URL.revokeObjectURL(item.url); setFiles(cur => cur.filter(x => x !== item)); }
      }
      if (queue.length > 1 && sent > 0 && sent < queue.length) toast(`${queue.length}枚のうち${sent}枚を送りました。残りは入力欄に残っています`);
      if (sent > 0) {
        await load();
        setTimeout(() => endRef.current?.scrollIntoView({ block: 'end' }), 30);
      }
    } finally { setSending(false); }
  }
  async function stamp(m: ChatMsg, emoji: string) {
    setMenu(null);
    if (!ready) return toast('スタンプは、データベースの更新（0022）のあとで使えます');
    const sb = supabase();
    const mine = reacts.some(r => r.comment_id === m.id && r.user_id === data.meId && r.emoji === emoji);
    const { error } = mine
      ? await sb.from('comment_reactions').delete().match({ comment_id: m.id, user_id: data.meId, emoji })
      : await sb.from('comment_reactions').insert({ comment_id: m.id, user_id: data.meId, emoji });
    if (error) toast(errMsg(error));
    load();
  }
  async function remove(m: ChatMsg) {
    setMenu(null);
    const sb = supabase();
    const { error } = await sb.from('event_comments').delete().eq('id', m.id);
    if (error) return toast(errMsg(error));
    if (m.image_path) await sb.storage.from('chat').remove([m.image_path]);
    toast('削除しました');
    lastCount.current = -1;
    load();
  }
  async function copy(m: ChatMsg) {
    setMenu(null);
    try { await navigator.clipboard.writeText(m.body); toast('コピーしました'); }
    catch { window.prompt('コピーしてください', m.body); }
  }
  function jumpTo(id: string) {
    const el = document.getElementById(`m-${id}`);
    if (!el) return toast('その書き込みは削除されました');
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    setFlash(id); setTimeout(() => setFlash(''), 1400);
  }
  const holdStart = (m: ChatMsg) => (ev: React.TouchEvent) => {
    if ((ev.target as HTMLElement).closest('a,button,img')) return;
    press.current = setTimeout(() => { setMenu(m); navigator.vibrate?.(15); }, 450);
  };
  const holdEnd = () => clearTimeout(press.current);

  let lastDay = '';
  const body: ReactNode[] = [];
  for (const m of msgs || []) {
    const d = dayOf(m.created_at);
    if (d !== lastDay) { lastDay = d; body.push(<div key={`d-${d}`} className="chat-day"><span>{fmt(d)}</span></div>); }
    const quoted = m.reply_to ? byId.get(m.reply_to) : undefined;
    const rs = reacts.filter(r => r.comment_id === m.id);
    const groups = MSG_STAMPS.concat([...new Set(rs.map(r => r.emoji))].filter(x => !MSG_STAMPS.includes(x)))
      .map(em => ({ em, us: rs.filter(r => r.emoji === em).map(r => r.user_id) })).filter(g => g.us.length);
    body.push(
      <div key={m.id} id={`m-${m.id}`} className={`chat-msg ${m.user_id === data.meId ? 'me' : ''} ${flash === m.id ? 'flash' : ''}`}
        onTouchStart={holdStart(m)} onTouchEnd={holdEnd} onTouchMove={holdEnd}
        onContextMenu={ev => { ev.preventDefault(); setMenu(m); }}>
        <Avatar p={data.profiles[m.user_id]} size={36} />
        <div className="bubble">
          <div className="who"><b>{nameOf(data, m.user_id)}</b><small>{hhmm(m.created_at)}{m.edited_at ? '（編集済み）' : ''}</small>
            <button type="button" className="mbtn" aria-label="スタンプ・返信など" onClick={() => setMenu(m)}>⋯</button>
          </div>
          {m.reply_to !== undefined && m.reply_to !== null && (
            <button type="button" className="quote" onClick={() => jumpTo(m.reply_to!)}>
              {quoted ? <><b>{nameOf(data, quoted.user_id)}</b><span>{previewText(quoted.body, quoted.image_path || quoted.image_expired) || ' '}</span></> : <span className="muted">削除された書き込み</span>}
            </button>
          )}
          {m.body && <p className="txt"><Linkify text={m.body} /></p>}
          {m.image_path && (urls[m.image_path]
            ? <a href={urls[m.image_path]} target="_blank" rel="noopener noreferrer" className="pic"><img src={urls[m.image_path]} alt="添付された画像" loading="lazy" /></a>
            : <div className="pic loading">画像を読み込み中…</div>)}
          {!m.image_path && m.image_expired && <div className="pic expired">🖼 画像は保存期間（予定の日から90日）が過ぎたため削除されました</div>}
          {groups.length > 0 && (
            <div className="mreacts">
              {groups.map(g => (
                <button key={g.em} type="button" className={g.us.includes(data.meId) ? 'on' : ''} onClick={() => stamp(m, g.em)} title={g.us.map(u => nameOf(data, u)).join('、')}>
                  {g.em}<span>{g.us.length}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>,
    );
  }

  return (
    <div className={`chat-room ${dragging ? 'dragging' : ''}`} onDragEnter={onDragEnter} onDragOver={onDragOver} onDragLeave={onDragLeave} onDrop={onDrop}>
      {dragging && <div className="chat-drop" aria-hidden><span>🖼️ ここに画像を落とすと、送る画像に入ります（{MAX_FILES}枚まで）</span></div>}
      <button className="btn sm ghost back" onClick={onBack}>‹ チャット一覧</button>
      <section className="chat-head" style={circle ? circleVar(circle.color) : undefined}>
        <div>
          <b>{e.title}</b>
          <small>{fmt(e.date)} {e.start_time ? tm(e.start_time, e.end_time) : '時間未定'}</small>
          <small>参加 {yesCount(data, e.id)}人・<i className="dot" />{circle?.name}</small>
        </div>
        <button className="btn" onClick={() => open(<EventModal id={e.id} />)}>予定の詳細</button>
      </section>
      <div className="chat-body" ref={listRef}>
        {msgs === null ? <p className="muted">読み込み中…</p>
          : msgs.length === 0 ? <p className="muted chat-empty">まだ書き込みはありません。最初のひとことをどうぞ。</p>
          : body}
        <div ref={endRef} />
      </div>

      <div className="chat-compose">
        {editing && (
          <div className="cbar edit">
            <span>✏️ 書き込みを直しています</span>
            <button type="button" aria-label="編集をやめる" onClick={() => { setEditing(null); setText(''); if (taRef.current) taRef.current.style.height = ''; }}>×</button>
          </div>
        )}
        {replyTo && (
          <div className="cbar">
            <span>↩ <b>{nameOf(data, replyTo.user_id)}</b> への返信：{previewText(replyTo.body, replyTo.image_path || replyTo.image_expired).slice(0, 40)}</span>
            <button type="button" aria-label="返信をやめる" onClick={() => setReplyTo(null)}>×</button>
          </div>
        )}
        {files.length > 0 && (
          <div className="cbar cfiles">
            <div className="thumbs">
              {files.map((x, i) => (
                <span className="tw" key={x.url}>
                  <img src={x.url} alt="" className="thumb" />
                  <button type="button" aria-label={`${i + 1}枚目をやめる`} onClick={() => dropFile(i)} disabled={sending}>×</button>
                </span>
              ))}
            </div>
            <span className="muted">{files.length > 1 ? `${files.length}枚を1枚ずつ送ります` : 'この画像を送ります'}</span>
            <button type="button" aria-label="画像をすべてやめる" onClick={clearFiles} disabled={sending}>×</button>
          </div>
        )}
        <div className="crow">
          <button type="button" className="cimg" aria-label="画像を添付" onClick={() => fileIn.current?.click()} disabled={sending || !!editing || files.length >= MAX_FILES}>🖼️</button>
          <input ref={fileIn} type="file" accept="image/*" multiple hidden onChange={pick} />
          <textarea onPaste={onPaste} ref={taRef} rows={1} placeholder="メッセージを書く" value={text} maxLength={MAX_LEN}
            onChange={ev => { setText(ev.target.value); ev.target.style.height = ''; ev.target.style.height = `${Math.min(ev.target.scrollHeight, 160)}px`; }}
            onKeyDown={ev => { if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) { ev.preventDefault(); send(); } }} />
          <button type="button" className="csend" aria-label="送信" onClick={send} disabled={sending || (!text.trim() && !files.length && !editing?.image_path)}>{sending ? '…' : editing ? '✓' : '➤'}</button>
        </div>
      </div>

      {menu && (
        <div className="sheet-bg" onClick={ev => { if (ev.target === ev.currentTarget) setMenu(null); }}>
          <div className="sheet" role="dialog" aria-label="書き込みの操作">
            <div className="sheet-stamps">{MSG_STAMPS.map(s => <button key={s} type="button" onClick={() => stamp(menu, s)} aria-label={`スタンプ ${s}`}>{s}</button>)}</div>
            <button type="button" className="sheet-row" onClick={() => { setEditing(null); if (editing) setText(''); setReplyTo(menu); setMenu(null); setTimeout(() => taRef.current?.focus(), 50); }}>↩ 返信する</button>
            {menu.user_id === data.meId && <button type="button" className="sheet-row" onClick={() => startEdit(menu)}>✏️ 編集する</button>}
            {menu.body && <button type="button" className="sheet-row" onClick={() => copy(menu)}>⧉ コピーする</button>}
            {canDelete(menu) && <button type="button" className="sheet-row danger" onClick={() => remove(menu)}>🗑 削除する<small>{menu.user_id === data.meId ? '' : '（管理者・作成者として）'}</small></button>}
            <button type="button" className="sheet-row muted" onClick={() => setMenu(null)}>キャンセル</button>
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------- 予定の詳細に出す「チャット」の枠 ---------- */
export function ChatBox({ eventId, comments }: { eventId: string; comments: ChatMsg[] }) {
  const { data, chats, openChat, close } = useApp();
  const unread = chats?.[eventId]?.unread || 0;
  const last = comments.slice(-2);
  return (
    <section className="chat-box">
      <div className="cb-h"><b>💬 チャット</b>{unread > 0 ? <span className="chat-bd">{unread}</span> : <small className="muted">{comments.length}件</small>}</div>
      {last.length === 0 ? <p className="muted" style={{ margin: 0, fontSize: 13 }}>まだ書き込みはありません。参加する人どうしで連絡に使えます。</p> : last.map(m => (
        <div className="cb-m" key={m.id}>
          <Avatar p={data.profiles[m.user_id]} size={28} />
          <div><small><b>{nameOf(data, m.user_id).split(/[\s　]/)[0]}</b> {whenShort(m.created_at)}</small><span>{previewText(m.body, m.image_path || m.image_expired)}</span></div>
        </div>
      ))}
      <button type="button" className="btn primary" onClick={() => { close(); openChat(eventId); }}>チャットを開く</button>
    </section>
  );
}
