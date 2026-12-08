'use client';
import { useState } from 'react';
import { supabase } from '@/lib/supabase/client';
import type { Circle, Data, MovieCard } from '@/lib/types';
import { canManage, errMsg, fmt, nameOf, off, roleIn } from '@/lib/util';
import { ArmButton, useApp } from './ctx';
import { EventForm, EventModal } from './EventParts';

/* ---------- カードの状態 ---------- */
type CardState = 'stock' | 'planned' | 'done';
const STATE_LABEL: Record<CardState, string> = { stock: 'まだ', planned: '上映予定', done: '上映済' };

export function cardEvents(data: Data, id: string) {
  return data.events.filter(e => e.movie_card_id === id).sort((a, b) => a.date.localeCompare(b.date));
}
export function cardState(data: Data, c: MovieCard): CardState {
  const t = off(0);
  const evs = cardEvents(data, c.id);
  if (c.screened || evs.some(e => e.date < t)) return 'done';
  if (evs.some(e => e.date >= t)) return 'planned';
  return 'stock';
}
const marksOf = (data: Data, id: string, kind: 'want' | 'seen') => data.cardMarks.filter(m => m.card_id === id && m.kind === kind);

function Stars({ n, label, hint }: { n: number | null; label: string; hint: string }) {
  if (!n) return null;
  return (
    <div className="mc-star"><span>{label}</span><b aria-label={`${label} 5段階で${n}`}>{'★'.repeat(n)}<i>{'★'.repeat(5 - n)}</i></b><small>{hint}</small></div>
  );
}

/* ---------- 1枚のカード ---------- */
export function CardView({ card, compact }: { card: MovieCard; compact?: boolean }) {
  const { data, reload, toast, open } = useApp();
  const [busy, setBusy] = useState(false);
  const st = cardState(data, card);
  const evs = cardEvents(data, card.id);
  const mgr = canManage(data, card);
  const want = marksOf(data, card.id, 'want');
  const seen = marksOf(data, card.id, 'seen');
  const meta = [card.year && `${card.year}年`, card.country].filter(Boolean).join('・');

  async function mark(kind: 'want' | 'seen') {
    if (busy) return;
    setBusy(true);
    const sb = supabase();
    const mine = data.cardMarks.some(m => m.card_id === card.id && m.user_id === data.meId && m.kind === kind);
    const { error } = mine
      ? await sb.from('movie_card_marks').delete().match({ card_id: card.id, user_id: data.meId, kind })
      : await sb.from('movie_card_marks').insert({ card_id: card.id, user_id: data.meId, kind });
    setBusy(false);
    if (error) return toast(errMsg(error));
    await reload();
  }
  async function setScreened(v: boolean) {
    const { error } = await supabase().from('movie_cards').update({ screened: v, updated_at: new Date().toISOString() }).eq('id', card.id);
    if (error) return toast(errMsg(error));
    await reload();
    toast(v ? '「上映済」に移しました' : '「まだ」に戻しました');
  }
  async function remove() {
    const { error } = await supabase().from('movie_cards').delete().eq('id', card.id);
    if (error) return toast(errMsg(error));
    await reload();
    toast('推しカードを削除しました');
  }
  const names = (xs: { user_id: string }[]) => xs.map(m => nameOf(data, m.user_id)).join('、');
  const mine = (xs: { user_id: string }[]) => xs.some(m => m.user_id === data.meId);

  return (
    <article className={`mcard ${st}`}>
      <header>
        <span className={`mc-state ${st}`}>{STATE_LABEL[st]}</span>
        <h3>{card.title}</h3>
        {meta && <small>（{meta}）</small>}
      </header>
      <div className="mc-tags">
        {card.genre && <span>{card.genre}</span>}
        {card.runtime && <span>約{card.runtime}分</span>}
        {card.where_to_watch && <span>📺 {card.where_to_watch}</span>}
      </div>
      <Stars n={card.fun} label="エンタメ度" hint="気軽に楽しめるか" />
      <Stars n={card.depth} label="歯ごたえ" hint="考えさせる・難解か" />
      {card.caution && <div className="mc-caution">⚠ {card.caution}</div>}
      {card.point && <p className="mc-point">{card.point}</p>}
      {card.for_whom && <p className="mc-for">こんな人に：{card.for_whom}</p>}
      <div className="mc-by">推した人：{nameOf(data, card.created_by)}・{fmt(card.created_at.slice(0, 10))}</div>
      {evs.length > 0 && (
        <div className="mc-evs">
          {evs.map(e => <button key={e.id} type="button" className="linkish" onClick={() => open(<EventModal id={e.id} />)}>🎬 {fmt(e.date)} {e.title}</button>)}
        </div>
      )}
      <div className="mc-marks">
        <button type="button" className={`btn sm ${mine(want) ? 'on' : ''}`} aria-pressed={mine(want)} disabled={busy} onClick={() => mark('want')} title={names(want)}>観たい {want.length || ''}</button>
        <button type="button" className={`btn sm ${mine(seen) ? 'on' : ''}`} aria-pressed={mine(seen)} disabled={busy} onClick={() => mark('seen')} title={names(seen)}>観たことある {seen.length || ''}</button>
      </div>
      {!compact && (want.length > 0 || seen.length > 0) && (
        <div className="mc-who">
          {want.length > 0 && <div>観たい：{names(want)}</div>}
          {seen.length > 0 && <div>観たことある：{names(seen)}</div>}
        </div>
      )}
      {!compact && mgr && (
        <div className="row mc-acts">
          <button type="button" className="btn sm primary" onClick={() => open(<EventForm circleId={card.circle_id} card={card} />)}>この作品で上映会を作る</button>
          {st !== 'done'
            ? <button type="button" className="btn sm" onClick={() => setScreened(true)}>上映済にする</button>
            : card.screened && <button type="button" className="btn sm" onClick={() => setScreened(false)}>「まだ」に戻す</button>}
          <button type="button" className="btn sm ghost" onClick={() => open(<CardForm circleId={card.circle_id} edit={card} />)}>直す</button>
          <ArmButton onConfirm={remove}>削除</ArmButton>
        </div>
      )}
    </article>
  );
}

/* ---------- カードを書く・直す ---------- */
function StarInput({ label, hint, value, onChange }: { label: string; hint: string; value: number; onChange: (n: number) => void }) {
  return (
    <div className="starin" role="radiogroup" aria-label={label}>
      <span>{label}<small>{hint}</small></span>
      <div>
        {[1, 2, 3, 4, 5].map(n => (
          <button key={n} type="button" role="radio" aria-checked={value === n} className={n <= value ? 'on' : ''} onClick={() => onChange(value === n ? 0 : n)}>★</button>
        ))}
      </div>
    </div>
  );
}

export function CardForm({ circleId, edit }: { circleId: string; edit?: MovieCard }) {
  const { data, reload, toast, close } = useApp();
  const [f, setF] = useState({
    title: edit?.title || '', year: edit?.year ? String(edit.year) : '', country: edit?.country || '', genre: edit?.genre || '',
    runtime: edit?.runtime ? String(edit.runtime) : '', fun: edit?.fun || 0, depth: edit?.depth || 0,
    caution: edit?.caution || '', point: edit?.point || '', for_whom: edit?.for_whom || '', where_to_watch: edit?.where_to_watch || '',
  });
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);
  const set = (k: keyof typeof f) => (v: string | number) => setF(s => ({ ...s, [k]: v }));
  const c = data.circles.find(x => x.id === circleId)!;

  async function submit(ev: React.FormEvent) {
    ev.preventDefault();
    if (saving) return;
    const num = (s: string) => { const n = parseInt(s, 10); return n > 0 ? n : null; };
    const row = {
      title: f.title.trim(), year: num(f.year), country: f.country.trim(), genre: f.genre.trim(), runtime: num(f.runtime),
      fun: f.fun || null, depth: f.depth || null, caution: f.caution.trim(), point: f.point.trim(),
      for_whom: f.for_whom.trim(), where_to_watch: f.where_to_watch.trim(),
    };
    if (!row.title) return setErr('作品名を入れてください。');
    setSaving(true);
    const sb = supabase();
    const { error } = edit
      ? await sb.from('movie_cards').update({ ...row, updated_at: new Date().toISOString() }).eq('id', edit.id)
      : await sb.from('movie_cards').insert({ ...row, circle_id: circleId, created_by: data.meId });
    setSaving(false);
    if (error) return setErr(errMsg(error));
    close();
    await reload();
    toast(edit ? '推しカードを直しました' : '推しカードを箱に入れました');
  }

  return (
    <form onSubmit={submit}>
      <div className="mh"><h2>{edit ? '推しカードを直す' : '推しカードを書く'}</h2><span className="muted">{c.name}の「推しカード」に保管されます。いつ上映するかは、あとで決められます</span></div>
      <label>作品名<input type="text" required maxLength={80} autoFocus value={f.title} onChange={e => set('title')(e.target.value)} placeholder="例：パプリカ" /></label>
      <div className="g3">
        <label>公開年<input type="number" min={1870} max={2100} inputMode="numeric" value={f.year} onChange={e => set('year')(e.target.value)} placeholder="例：2006" /></label>
        <label>製作国<input type="text" maxLength={40} value={f.country} onChange={e => set('country')(e.target.value)} placeholder="例：日本" /></label>
        <label>上映時間（分）<input type="number" min={1} max={1000} inputMode="numeric" value={f.runtime} onChange={e => set('runtime')(e.target.value)} placeholder="例：120" /></label>
      </div>
      <div className="g2">
        <label>ジャンル<input type="text" maxLength={60} value={f.genre} onChange={e => set('genre')(e.target.value)} placeholder="SF／ホラー／ドラマ／アニメ など" /></label>
        <label>観られる場所<input type="text" maxLength={100} value={f.where_to_watch} onChange={e => set('where_to_watch')(e.target.value)} placeholder="例：配信サービス名、レンタルなど" /></label>
      </div>
      <StarInput label="エンタメ度" hint="気軽に楽しめるか" value={f.fun} onChange={set('fun')} />
      <StarInput label="歯ごたえ" hint="考えさせる・難解か" value={f.depth} onChange={set('depth')} />
      <label>注意点<input type="text" maxLength={200} value={f.caution} onChange={e => set('caution')(e.target.value)} placeholder="例：流血・ホラー描写あり／字幕のみ" /></label>
      <label>推しポイント<textarea maxLength={400} value={f.point} onChange={e => set('point')(e.target.value)} placeholder="ひとことで「ここを観てほしい」" /></label>
      <label>こんな人に<input type="text" maxLength={200} value={f.for_whom} onChange={e => set('for_whom')(e.target.value)} placeholder="例：〇〇が好きな人には刺さるはず" /></label>
      <p className="muted" style={{ margin: 0, fontSize: 12 }}>ネタバレは書かないようにしましょう。</p>
      <div className="err">{err}</div>
      <div className="fa">
        <button type="button" className="btn ghost" onClick={close}>キャンセル</button>
        <button className="btn primary" disabled={saving}>{edit ? '保存する' : '箱に入れる'}</button>
      </div>
    </form>
  );
}

/* ---------- サークルの「推しカード」タブ ---------- */
type Filter = CardState | 'all';

export function CardsTab({ circle }: { circle: Circle }) {
  const { data, open } = useApp();
  const [filter, setFilter] = useState<Filter>('stock');
  const [unseen, setUnseen] = useState(false);
  const [sort, setSort] = useState<'new' | 'want'>('new');
  const all = data.cards.filter(c => c.circle_id === circle.id);
  const count = (s: CardState) => all.filter(c => cardState(data, c) === s).length;
  const iSaw = (id: string) => data.cardMarks.some(m => m.card_id === id && m.user_id === data.meId && m.kind === 'seen');
  const list = all
    .filter(c => filter === 'all' || cardState(data, c) === filter)
    .filter(c => !unseen || !iSaw(c.id))
    .sort((a, b) => sort === 'want'
      ? marksOf(data, b.id, 'want').length - marksOf(data, a.id, 'want').length || b.created_at.localeCompare(a.created_at)
      : b.created_at.localeCompare(a.created_at));
  const tabs: [Filter, string][] = [['stock', `まだ（${count('stock')}）`], ['planned', `上映予定（${count('planned')}）`], ['done', `上映済（${count('done')}）`], ['all', `すべて（${all.length}）`]];

  return (
    <div className="cards-tab">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <p className="muted" style={{ margin: 0, fontSize: 13 }}>観てほしい作品を「推しカード」にして保管しておく場所です。上映会を作ると「上映予定」、終わると「上映済」に移ります。</p>
        <button className="btn primary" onClick={() => open(<CardForm circleId={circle.id} />)}>＋ 推しカードを書く</button>
      </div>
      <div className="seg" role="radiogroup" aria-label="表示するカード">
        {tabs.map(([k, l]) => <label key={k}><input type="radio" name="cf" checked={filter === k} onChange={() => setFilter(k)} /><span>{l}</span></label>)}
      </div>
      <div className="row" style={{ fontSize: 13 }}>
        <label className="check"><input type="checkbox" checked={unseen} onChange={e => setUnseen(e.target.checked)} />自分が観たことのないものだけ</label>
        <label className="check"><input type="checkbox" checked={sort === 'want'} onChange={e => setSort(e.target.checked ? 'want' : 'new')} />「観たい」が多い順</label>
      </div>
      {list.length ? <div className="mcards">{list.map(c => <CardView key={c.id} card={c} />)}</div>
        : <div className="panel"><p className="muted" style={{ margin: 0 }}>{all.length ? 'この条件に合うカードはありません。' : 'まだ推しカードはありません。「＋ 推しカードを書く」から入れられます。'}</p></div>}
    </div>
  );
}

/* ---------- 管理者：推しカードを使うかどうか ---------- */
export function CardsToggle({ circle }: { circle: Circle }) {
  const { data, reload, toast } = useApp();
  if (roleIn(data, circle.id) !== 'admin' || circle.use_cards === undefined) return null;
  async function save(v: boolean) {
    const { error } = await supabase().from('circles').update({ use_cards: v }).eq('id', circle.id);
    if (error) return toast(errMsg(error));
    await reload();
    toast(v ? '「推しカード」のタブを表示しました' : '「推しカード」のタブを隠しました');
  }
  return (
    <section className="panel">
      <h2>使う機能</h2>
      <label className="check"><input type="checkbox" checked={!!circle.use_cards} onChange={e => save(e.target.checked)} />推しカード（おすすめの作品をカードにして保管・閲覧する）</label>
      <p className="muted" style={{ margin: 0, fontSize: 13 }}>オンにすると、サークルの画面に「推しカード」のタブが出ます。映画・本・ゲームなど、作品をすすめ合うサークル向けです。</p>
    </section>
  );
}
