'use client';
import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase/client';
import type { CardTheme, Circle, Data } from '@/lib/types';
import { canManage, errMsg, fmt, fmtDT, iso, nameOf, off, parse } from '@/lib/util';
import { ArmButton, useApp } from './ctx';
import { TimeSelect } from './Calendar';
import { CardForm, CardView } from './Cards';
import { EventForm } from './EventParts';
import { ShareButtons } from './Share';
import { themeShareText } from '@/lib/share';

/* ---------- お題の段階 ---------- */
export type Phase = 'submit' | 'vote' | 'tally' | 'decided';
const PHASE_LABEL: Record<Phase, string> = { submit: '候補募集中', vote: '投票中', tally: '集計・決定待ち', decided: '決定' };
export function phaseOf(t: CardTheme, now = new Date()): Phase {
  if (t.decided_card_id) return 'decided';
  if (now < new Date(t.submit_until)) return 'submit';
  if (now < new Date(t.vote_until)) return 'vote';
  return 'tally';
}
const entriesOf = (data: Data, id: string) => data.themeEntries.filter(e => e.theme_id === id);
const myVotesOf = (data: Data, id: string) => data.themeVotes.filter(v => v.theme_id === id && v.user_id === data.meId);

/** 投票中で、まだ1票も入れていないお題の数（タブの数字に使う） */
export function themesToVote(data: Data, circleId: string) {
  return data.themes.filter(t => t.circle_id === circleId && phaseOf(t) === 'vote' && myVotesOf(data, t.id).length === 0 && entriesOf(data, t.id).length > 0).length;
}

/* ---------- 推しカードのタブの上に出す「お題募集」 ---------- */
export function ThemesSection({ circle }: { circle: Circle }) {
  const { data, open } = useApp();
  const [showPast, setShowPast] = useState(false);
  const all = data.themes.filter(t => t.circle_id === circle.id);
  const active = all.filter(t => phaseOf(t) !== 'decided');
  const past = all.filter(t => phaseOf(t) === 'decided');
  if (!all.length) {
    return (
      <section className="panel themes">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <div><h2>お題募集</h2><p className="muted" style={{ margin: 0, fontSize: 13 }}>お題を決めて推しカードを募り、投票で上映作品を1本選びます。</p></div>
          <button className="btn" onClick={() => open(<ThemeForm circleId={circle.id} />)}>＋ お題で募集する</button>
        </div>
      </section>
    );
  }
  const shown = showPast ? [...active, ...past] : [...active, ...past.slice(0, active.length ? 0 : 1)];
  return (
    <section className="panel themes">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h2>お題募集</h2>
        <button className="btn" onClick={() => open(<ThemeForm circleId={circle.id} />)}>＋ お題で募集する</button>
      </div>
      <div className="tlist">
        {shown.map(t => <ThemeRow key={t.id} t={t} />)}
      </div>
      {past.length > (active.length ? 0 : 1) && (
        <button className="btn sm ghost" onClick={() => setShowPast(v => !v)}>{showPast ? '過去のお題を隠す' : `過去のお題を見る（${past.length}件）`}</button>
      )}
    </section>
  );
}

function ThemeRow({ t }: { t: CardTheme }) {
  const { data, open } = useApp();
  const ph = phaseOf(t);
  const n = entriesOf(data, t.id).length;
  const mine = myVotesOf(data, t.id).length;
  const decided = t.decided_card_id ? data.cards.find(c => c.id === t.decided_card_id) : null;
  const when = ph === 'submit' ? `候補の締め切り ${fmtDT(new Date(t.submit_until))}`
    : ph === 'vote' ? `投票の締め切り ${fmtDT(new Date(t.vote_until))}`
    : ph === 'decided' ? `決定：「${decided?.title || '（削除されたカード）'}」` : '企画担当が決めるのを待っています';
  return (
    <button type="button" className={`trow ${ph}`} onClick={() => open(<ThemeModal id={t.id} />)}>
      <span className={`tphase ${ph}`}>{PHASE_LABEL[ph]}</span>
      <span className="tmain">
        <b>{t.title}</b>
        <small>{when}{t.screening_date ? `・上映 ${fmt(t.screening_date)}` : ''}</small>
      </span>
      <span className="tside">
        <small>候補 {n}本</small>
        {ph === 'vote' && (mine ? <span className="st yes">投票済み {mine}/{t.votes_per_person}</span> : n > 0 && <span className="st todo">未投票</span>)}
      </span>
    </button>
  );
}

/* ---------- お題の詳しい画面 ---------- */
export function ThemeModal({ id }: { id: string }) {
  const { data, reload, toast, open, close } = useApp();
  const t = data.themes.find(x => x.id === id);
  const [results, setResults] = useState<Record<string, number> | null>(null);
  const [voters, setVoters] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const ph = t ? phaseOf(t) : 'submit';

  useEffect(() => {
    if (!t) return;
    const sb = supabase();
    sb.rpc('theme_voters', { p_theme: id }).then(({ data: n }) => setVoters(typeof n === 'number' ? n : null));
    if (ph === 'tally' || ph === 'decided') {
      sb.rpc('theme_results', { p_theme: id }).then(({ data: rows }) => {
        const m: Record<string, number> = {};
        for (const r of (rows || []) as { card_id: string; votes: number }[]) m[r.card_id] = r.votes;
        setResults(m);
      });
    }
  }, [id, ph, data]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!t) return <p className="muted">このお題は削除されました。</p>;
  const mgr = canManage(data, t);
  const entries = entriesOf(data, t.id);
  const cards = entries.map(e => ({ e, card: data.cards.find(c => c.id === e.card_id) })).filter(x => x.card);
  const mine = myVotesOf(data, t.id);
  const left = t.votes_per_person - mine.length;
  const max = results ? Math.max(0, ...Object.values(results)) : 0;
  const top = results ? cards.filter(x => (results[x.card!.id] || 0) === max && max > 0) : [];
  const sorted = results ? [...cards].sort((a, b) => (results[b.card!.id] || 0) - (results[a.card!.id] || 0)) : cards;
  const reopen = () => open(<ThemeModal id={id} />);

  async function vote(cardId: string) {
    if (busy) return;
    setBusy(true);
    const sb = supabase();
    const has = mine.some(v => v.card_id === cardId);
    const { error } = has
      ? await sb.from('theme_votes').delete().match({ theme_id: id, card_id: cardId, user_id: data.meId })
      : await sb.from('theme_votes').insert({ theme_id: id, card_id: cardId, user_id: data.meId });
    setBusy(false);
    if (error) return toast(errMsg(error));
    await reload();
  }
  async function withdraw(cardId: string) {
    const { error } = await supabase().from('theme_entries').delete().match({ theme_id: id, card_id: cardId });
    if (error) return toast(errMsg(error));
    await reload();
    toast('候補から外しました（推しカードの箱には残っています）');
  }
  async function decide(cardId: string | null) {
    const { error } = await supabase().from('card_themes').update({ decided_card_id: cardId }).eq('id', id);
    if (error) return toast(errMsg(error));
    await reload();
    toast(cardId ? '上映作品を決めました' : '決定を取り消しました');
  }
  async function remove() {
    const { error } = await supabase().from('card_themes').delete().eq('id', id);
    if (error) return toast(errMsg(error));
    close();
    await reload();
    toast('お題を削除しました（候補の推しカードは箱に残っています）');
  }
  const decidedCard = t.decided_card_id ? data.cards.find(c => c.id === t.decided_card_id) : null;
  const hasEvent = decidedCard && data.events.some(e => e.movie_card_id === decidedCard.id && e.date >= (t.screening_date || off(0)));

  return (
    <>
      <div className="mh">
        <div className="row" style={{ gap: 6 }}><span className={`tphase ${ph}`}>{PHASE_LABEL[ph]}</span><span className="muted" style={{ fontSize: 13 }}>企画担当：{nameOf(data, t.created_by)}</span></div>
        <h2>お題「{t.title}」</h2>
      </div>
      {t.description && <p className="desc" style={{ margin: 0 }}>{t.description}</p>}
      <ol className="tsteps">
        <li className={ph === 'submit' ? 'on' : ''}><b>候補募集</b><span>〜{fmtDT(new Date(t.submit_until))}</span></li>
        <li className={ph === 'vote' ? 'on' : ''}><b>投票（1人{t.votes_per_person}票まで）</b><span>〜{fmtDT(new Date(t.vote_until))}</span></li>
        <li className={ph === 'tally' || ph === 'decided' ? 'on' : ''}><b>決定・上映</b><span>{t.screening_date ? fmt(t.screening_date) : '日にちは未定'}</span></li>
      </ol>

      {ph === 'submit' && (
        <div className="note">候補を募集しています。お題に合う作品を推しカードにして出してください。投票は {fmtDT(new Date(t.submit_until))} から始まります。
          <div className="row" style={{ marginTop: 8 }}>
            <button className="btn primary sm" onClick={() => open(<CardForm circleId={t.circle_id} themeId={t.id} onDone={reopen} />)}>＋ 新しく書いて出す</button>
            <button className="btn sm" onClick={() => open(<PickFromBox themeId={t.id} />)}>推しカードの箱から選んで出す</button>
          </div>
        </div>
      )}
      {ph === 'vote' && (
        <div className="note">
          投票中です。観たい作品に投票してください（あと <b>{left}</b> 票）。誰が何に入れたかは、ほかの人には見えません。票数は締め切り後に公開されます。
          {voters !== null && <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>これまでに {voters}人 が投票しました</div>}
        </div>
      )}
      {ph === 'tally' && (
        <div className="note">
          投票が締め切られました（{voters ?? '-'}人が投票）。{top.length > 1 ? <b>同票です。企画担当が決めます。</b> : top.length === 1 ? <>いちばん多かったのは「<b>{top[0].card!.title}</b>」です。</> : '票が入りませんでした。企画担当が決めます。'}
          {!mgr && ' 企画担当が決めるまでお待ちください。'}
        </div>
      )}
      {ph === 'decided' && decidedCard && (
        <div className="note good">🎬 上映作品は「<b>{decidedCard.title}</b>」に決まりました！
          {mgr && (
            <div className="row" style={{ marginTop: 8 }}>
              {!hasEvent && <button className="btn primary sm" onClick={() => open(<EventForm circleId={t.circle_id} card={decidedCard} date={t.screening_date || undefined} />)}>上映会の予定を作る</button>}
              <ArmButton className="btn sm ghost" armedLabel="もう一度押すと取り消し" onConfirm={() => decide(null)}>決定を取り消す</ArmButton>
            </div>
          )}
        </div>
      )}

      <section className="sec">
        <h3>候補（{cards.length}本）</h3>
        {cards.length === 0 && <p className="muted" style={{ margin: 0, fontSize: 13 }}>まだ候補はありません。</p>}
        <div className="tentries">
          {sorted.map(({ e, card }) => {
            const voted = mine.some(v => v.card_id === card!.id);
            const n = results ? results[card!.id] || 0 : null;
            return (
              <div key={card!.id} className={`tentry ${voted ? 'voted' : ''} ${t.decided_card_id === card!.id ? 'won' : ''}`}>
                <CardView card={card!} compact />
                <div className="tent-foot">
                  <small className="muted">出した人：{nameOf(data, e.added_by)}</small>
                  {n !== null && <span className="tvotes">{n}票</span>}
                  {ph === 'vote' && (
                    <button className={`btn sm ${voted ? 'on' : 'primary'}`} disabled={busy || (!voted && left <= 0)} aria-pressed={voted} onClick={() => vote(card!.id)}>
                      {voted ? '✓ 投票済み（取り消す）' : 'この作品に投票'}
                    </button>
                  )}
                  {ph === 'submit' && (e.added_by === data.meId || mgr) && <button className="btn sm ghost" onClick={() => withdraw(card!.id)}>候補から外す</button>}
                  {mgr && ph === 'tally' && (
                    <ArmButton className="btn sm primary" armedLabel="もう一度押すと決定" onConfirm={() => decide(card!.id)}>この作品に決める</ArmButton>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <section className="sec">
        <h3>Discordで知らせる</h3>
        <ShareButtons kind="theme" id={t.id} text={themeShareText(data, t, typeof window !== 'undefined' ? window.location.origin : '')} />
      </section>
      {mgr && (
        <div className="row mc-acts">
          <button className="btn sm" onClick={() => open(<ThemeForm circleId={t.circle_id} copyFrom={t} />)}>次回分を作る（2週間後）</button>
          <button className="btn sm ghost" onClick={() => open(<ThemeForm circleId={t.circle_id} edit={t} />)}>お題を直す</button>
          <ArmButton onConfirm={remove}>削除</ArmButton>
        </div>
      )}
    </>
  );
}

/* ---------- 箱から選んで候補に出す ---------- */
function PickFromBox({ themeId }: { themeId: string }) {
  const { data, reload, toast, open } = useApp();
  const t = data.themes.find(x => x.id === themeId)!;
  const inTheme = new Set(entriesOf(data, themeId).map(e => e.card_id));
  const box = data.cards.filter(c => c.circle_id === t.circle_id && !inTheme.has(c.id));
  async function add(cardId: string) {
    const { error } = await supabase().from('theme_entries').insert({ theme_id: themeId, card_id: cardId, added_by: data.meId });
    if (error) return toast(errMsg(error));
    await reload();
    toast('候補に出しました');
    open(<ThemeModal id={themeId} />);
  }
  return (
    <>
      <div className="mh"><h2>推しカードの箱から選ぶ</h2><span className="muted">お題「{t.title}」の候補に出すカードを選んでください</span></div>
      {box.length === 0 && <p className="muted">出せるカードがありません。</p>}
      <div className="hits">
        {box.map(c => (
          <button key={c.id} type="button" className="hit" onClick={() => add(c.id)}>
            {c.poster_path ? <img src={`https://image.tmdb.org/t/p/w92${c.poster_path}`} alt="" loading="lazy" /> : <span className="noimg">🎬</span>}
            <span><b>{c.title}</b>{c.year && <small>（{c.year}年）</small>}<small className="orig">推した人：{nameOf(data, c.created_by)}{c.genre ? `・${c.genre}` : ''}</small></span>
          </button>
        ))}
      </div>
      <div className="fa"><button className="btn ghost" onClick={() => open(<ThemeModal id={themeId} />)}>戻る</button></div>
    </>
  );
}

/* ---------- お題を作る・直す・次回分を作る ---------- */
const hmOf = (d: Date) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
function shift(isoStr: string, days: number) { const d = new Date(isoStr); d.setDate(d.getDate() + days); return d; }

export function ThemeForm({ circleId, edit, copyFrom }: { circleId: string; edit?: CardTheme; copyFrom?: CardTheme }) {
  const { data, reload, toast, close, open } = useApp();
  const base = edit || copyFrom;
  const days = copyFrom ? 14 : 0;
  const d0 = new Date();
  const defSubmit = base ? shift(base.submit_until, days) : (() => { const x = new Date(d0); x.setDate(x.getDate() + 4); x.setHours(23, 0, 0, 0); return x; })();
  const defVote = base ? shift(base.vote_until, days) : (() => { const x = new Date(d0); x.setDate(x.getDate() + 7); x.setHours(23, 0, 0, 0); return x; })();
  const defScreen = base?.screening_date ? (() => { const x = parse(base.screening_date!); x.setDate(x.getDate() + days); return iso(x); })() : base ? '' : off(14);
  const [f, setF] = useState({
    title: edit?.title || '', desc: edit?.description || (copyFrom?.description ?? ''),
    sDate: iso(defSubmit), sTime: hmOf(defSubmit), vDate: iso(defVote), vTime: hmOf(defVote),
    screen: defScreen, votes: String(base?.votes_per_person || 2),
  });
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);
  const set = (k: keyof typeof f) => (v: string) => setF(s => ({ ...s, [k]: v }));
  const voted = edit ? data.themeEntries.some(e => e.theme_id === edit.id) : false;

  async function submit(ev: React.FormEvent) {
    ev.preventDefault();
    if (saving) return;
    const su = new Date(`${f.sDate}T${f.sTime || '23:00'}`);
    const vu = new Date(`${f.vDate}T${f.vTime || '23:00'}`);
    if (!f.title.trim()) return setErr('お題を入れてください。');
    if (!(vu > su)) return setErr('投票の締め切りは、候補の締め切りより後にしてください。');
    if (f.screen && parse(f.screen) < new Date(new Date(vu).setHours(0, 0, 0, 0))) return setErr('上映日は、投票の締め切りより後にしてください。');
    const row = {
      title: f.title.trim(), description: f.desc.trim(), submit_until: su.toISOString(), vote_until: vu.toISOString(),
      screening_date: f.screen || null, votes_per_person: parseInt(f.votes, 10) || 2,
    };
    setSaving(true);
    const sb = supabase();
    const res = edit
      ? await sb.from('card_themes').update(row).eq('id', edit.id).select('id').single()
      : await sb.from('card_themes').insert({ ...row, circle_id: circleId, created_by: data.meId }).select('id').single();
    setSaving(false);
    if (res.error) return setErr(errMsg(res.error));
    await reload();
    toast(edit ? 'お題を直しました' : 'お題で募集を始めました');
    const nid = (res.data as { id: string }).id;
    if (nid) open(<ThemeModal id={nid} />); else close();
  }

  return (
    <form onSubmit={submit}>
      <div className="mh"><h2>{edit ? 'お題を直す' : copyFrom ? '次回のお題を作る' : 'お題で募集する'}</h2><span className="muted">お題に合う推しカードを募り、投票で上映作品を1本選びます</span></div>
      <label>お題<input type="text" required maxLength={60} autoFocus value={f.title} onChange={e => set('title')(e.target.value)} placeholder={copyFrom ? `前回：${copyFrom.title}` : '例：雨が印象的な映画'} /></label>
      <label>説明（任意）<textarea maxLength={500} value={f.desc} onChange={e => set('desc')(e.target.value)} placeholder="お題の補足や、候補の条件など（例：配信で観られる作品に限る）" /></label>
      <div className="g2">
        <label>候補の締め切り<input type="date" required value={f.sDate} onChange={e => set('sDate')(e.target.value)} /></label>
        <TimeSelect id="t-st" label="時刻" value={f.sTime} onChange={set('sTime')} empty="23:00" />
      </div>
      <div className="g2">
        <label>投票の締め切り<input type="date" required value={f.vDate} onChange={e => set('vDate')(e.target.value)} /></label>
        <TimeSelect id="t-vt" label="時刻" value={f.vTime} onChange={set('vTime')} empty="23:00" />
      </div>
      <div className="g2">
        <label>上映日（任意）<input type="date" value={f.screen} onChange={e => set('screen')(e.target.value)} /></label>
        <label>1人の票数
          <select value={f.votes} onChange={e => set('votes')(e.target.value)}>{[1, 2, 3, 4, 5].map(n => <option key={n} value={n}>{n}票まで</option>)}</select>
        </label>
      </div>
      {edit && voted && <p className="muted" style={{ margin: 0, fontSize: 12 }}>締め切りを変えると、投票できる期間も変わります。</p>}
      <div className="err">{err}</div>
      <div className="fa">
        <button type="button" className="btn ghost" onClick={() => (edit ? open(<ThemeModal id={edit.id} />) : close())}>キャンセル</button>
        <button className="btn primary" disabled={saving}>{edit ? '保存する' : '募集を始める'}</button>
      </div>
    </form>
  );
}
