'use client';
import { useState } from 'react';
import { supabase } from '@/lib/supabase/client';
import type { Poll } from '@/lib/types';
import {
  answered, busyOf, canManage, circleVar, clashes, errMsg, firstName, fmt, fmtDT, hm, left, nameOf, off, optionsOf,
  pollPast, votingClosed,
} from '@/lib/util';
import { ArmButton, useApp } from './ctx';
import { TimeSelect } from './Calendar';
import { EventModal } from './EventParts';

function Deadline({ p }: { p: Poll }) {
  if (!p.deadline) return null;
  const x = new Date(p.deadline);
  const past = x <= new Date();
  const soon = !past && x.getTime() - Date.now() < 36e5 * 48;
  return <div className={`dline ${soon ? 'soon' : ''}`}>回答の締め切り：<b>{fmtDT(x)}</b>（{left(x)}）</div>;
}

export function PollCard({ id, showCircle, inModal }: { id: string; showCircle?: boolean; inModal?: boolean }) {
  const { data, reload, toast, open, close } = useApp();
  const p = data.polls.find(x => x.id === id);
  const [busy, setBusy] = useState(false);
  if (!p) return <p className="muted">この日程調整・投票は削除されました。</p>;
  const c = data.circles.find(x => x.id === p.circle_id)!;
  const opts = optionsOf(data, p.id);
  const votes = data.votes.filter(v => v.poll_id === p.id);
  const voters = [...new Set(votes.map(v => v.user_id))];
  const mgr = canManage(data, p);
  const closed = votingClosed(p);
  const members = data.members.filter(m => m.circle_id === c.id);

  async function call(fn: string, args: Record<string, unknown>) {
    if (busy) return;
    setBusy(true);
    const { error } = await supabase().rpc(fn, args);
    setBusy(false);
    if (error) toast(errMsg(error));
    await reload();
  }
  async function remove() {
    const { error } = await supabase().from('polls').delete().eq('id', p!.id);
    if (error) return toast(errMsg(error));
    if (inModal) close();
    await reload();
    toast('削除しました');
  }
  async function toggleClosed() {
    const { error } = await supabase().from('polls').update({ closed: !p!.closed }).eq('id', p!.id);
    if (error) return toast(errMsg(error));
    await reload();
    toast(p!.closed ? '投票を再開しました' : '投票を締め切りました');
  }
  async function decide(optionId: string) {
    if (busy) return;
    setBusy(true);
    const { data: eid, error } = await supabase().rpc('decide_poll', { p_poll: p!.id, p_option: optionId });
    setBusy(false);
    if (error) return toast(errMsg(error));
    await reload();
    const o = opts.find(x => x.id === optionId)!;
    toast(`${fmt(o.date!)}に決定し、カレンダーに追加しました`);
    void eid;
  }

  const kindLabel = p.kind === 'choice' ? (p.multi ? '投票（複数選択）' : '投票') : '日程調整';
  const head = (state: React.ReactNode, showDeadline = true) => (
    <>
      <header>
        {showCircle && <span className="badge fill" style={circleVar(c.color)}>{c.name}</span>}
        <span className="kind">{kindLabel}</span>{state}
        <h3>{p.title}</h3>
      </header>
      {p.description && <p>{p.description}</p>}
      {showDeadline && <Deadline p={p} />}
    </>
  );

  if (p.kind === 'date') {
    if (p.decided_option_id) {
      const op = opts.find(o => o.id === p.decided_option_id);
      return (
        <article className={`poll ${inModal ? 'inmodal' : ''}`}>
          {head(<span className="st yes">決定済み</span>, false)}
          <div className="decided">
            <span>{op ? `${fmt(op.date!)} ${hm(op.start_time)}` : ''} に決まりました。カレンダーに追加済みです。</span>
            {p.decided_event_id && data.events.some(e => e.id === p.decided_event_id) &&
              <button className="btn sm" onClick={() => open(<EventModal id={p.decided_event_id!} />)}>予定を見る</button>}
          </div>
        </article>
      );
    }
    const busyList = busyOf(data);
    const cnt = opts.map(o => {
      const r = { o: 0, t: 0, x: 0 };
      votes.filter(v => v.option_id === o.id).forEach(v => { if (v.value in r) r[v.value as 'o' | 't' | 'x']++; });
      return r;
    });
    const best = Math.max(0, ...cnt.map(r => r.o));
    const mv = (oid: string) => votes.find(v => v.option_id === oid && v.user_id === data.meId)?.value;
    return (
      <article className={`poll ${inModal ? 'inmodal' : ''}`}>
        {head(closed ? <span className="st none">締め切り・決定待ち</span> : answered(data, p) ? <span className="st none">回答済み</span> : <span className="st todo">未回答</span>)}
        <div className="drows">
          {opts.map((o, i) => {
            const cl = clashes({ date: o.date!, start: o.start_time, end: null }, busyList);
            return (
              <div key={o.id} className={`drow ${best > 0 && cnt[i].o === best ? 'best' : ''} ${mgr ? 'mgr' : ''}`}>
                <div className="dinfo">
                  <span className="dl">{fmt(o.date!)} {hm(o.start_time) || '時間未定'}</span>
                  {cl.length > 0 && <div className="cw">⚠ {cl.map(b => b.title).join('、')}と重なります</div>}
                </div>
                <div className="dcnt" aria-label="回答数"><span>○<b>{cnt[i].o}</b></span><span>△<b>{cnt[i].t}</b></span><span>×<b>{cnt[i].x}</b></span></div>
                <span className="vote">
                  {([['o', '○'], ['t', '△'], ['x', '×']] as const).map(([v, l]) => (
                    <button key={v} className={`v${v} ${mv(o.id) === v ? 'on' : ''}`} disabled={closed || busy} aria-label={l} aria-pressed={mv(o.id) === v}
                      onClick={() => call('vote_date', { p_option: o.id, p_value: mv(o.id) === v ? null : v })}>{l}</button>
                  ))}
                </span>
                {mgr && <button className="btn sm dec" disabled={busy} onClick={() => decide(o.id)}>この日に決定</button>}
              </div>
            );
          })}
        </div>
        <details>
          <summary>誰が何と答えたか見る（回答 {voters.length}人／メンバー {members.length}人）</summary>
          <div className="tw" style={{ marginTop: 8 }}>
            <table>
              <thead><tr><th>名前</th>{opts.map(o => <th key={o.id}>{fmt(o.date!)}</th>)}</tr></thead>
              <tbody>
                {members.map(m => (
                  <tr key={m.user_id}><td>{nameOf(data, m.user_id)}</td>
                    {opts.map(o => { const v = votes.find(x => x.option_id === o.id && x.user_id === m.user_id)?.value; return <td key={o.id}>{v ? { o: '○', t: '△', x: '×', pick: '✓' }[v] : <span className="muted">-</span>}</td>; })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
        <div className="pfoot">
          <span className="muted">作成：{nameOf(data, p.created_by)}{mgr && '。「この日に決定」で予定が作られ、○の人は「参加」、△の人は「未定」として入ります。'}</span>
          {mgr && <ArmButton onConfirm={remove}>削除</ArmButton>}
        </div>
      </article>
    );
  }

  const mine = new Set(votes.filter(v => v.user_id === data.meId).map(v => v.option_id));
  const per = opts.map(o => votes.filter(v => v.option_id === o.id).map(v => v.user_id));
  const max = Math.max(0, ...per.map(a => a.length));
  return (
    <article className={`poll ${inModal ? 'inmodal' : ''}`}>
      {head(closed ? <span className="st none">締め切り</span> : answered(data, p) ? <span className="st none">投票済み</span> : <span className="st todo">未投票</span>)}
      <div className="opts" role="group" aria-label="選択肢">
        {opts.map((o, i) => {
          const on = mine.has(o.id);
          const n = per[i].length;
          const pct = voters.length ? Math.round((n / voters.length) * 100) : 0;
          return (
            <button key={o.id} className={`opt ${on ? 'on' : ''} ${max > 0 && n === max ? 'top' : ''}`} disabled={closed || busy} aria-pressed={on}
              onClick={() => call('vote_choice', { p_option: o.id })}>
              <span className="bar" style={{ width: `${pct}%` }} />
              <span className={`mk ${p.multi ? 'sq' : ''}`}>{on ? '✓' : ''}</span>
              <span className="lb"><b>{o.label}</b>{n > 0 && <small>{per[i].map(u => firstName(nameOf(data, u))).join('、')}</small>}</span>
              <span className="n">{n}票</span>
            </button>
          );
        })}
      </div>
      <div className="pfoot">
        <span className="muted">{p.multi ? 'いくつでも選べます' : '1つ選んでください'}・投票 {voters.length}人／メンバー {members.length}人・作成：{nameOf(data, p.created_by)}</span>
        {mgr && (
          <span className="row">
            {!pollPast(p) && <button className="btn sm" onClick={toggleClosed}>{p.closed ? '投票を再開' : '今すぐ締め切る'}</button>}
            <ArmButton onConfirm={remove}>削除</ArmButton>
          </span>
        )}
      </div>
    </article>
  );
}

export function PollForm({ circleId, onCreated }: { circleId: string; onCreated?: () => void }) {
  const { data, reload, toast, close } = useApp();
  const [kind, setKind] = useState<'date' | 'choice'>('date');
  const [title, setTitle] = useState('');
  const [desc, setDesc] = useState('');
  const [cands, setCands] = useState([{ date: off(7), time: '19:00' }, { date: off(8), time: '19:00' }, { date: off(14), time: '19:00' }]);
  const [labels, setLabels] = useState(['', '', '']);
  const [multi, setMulti] = useState(false);
  const [dlDate, setDlDate] = useState('');
  const [dlTime, setDlTime] = useState('');
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);
  void data;

  async function submit(ev: React.FormEvent) {
    ev.preventDefault();
    if (saving) return;
    let deadline: string | null = null;
    if (dlDate) {
      const [y, m, d] = dlDate.split('-').map(Number);
      const [hh, mm] = (dlTime || '23:59').split(':').map(Number);
      const x = new Date(y, m - 1, d, hh, mm);
      if (x <= new Date()) return setErr('締め切りは今より後の日時にしてください。');
      deadline = x.toISOString();
    }
    const dateOpts = cands.filter(c => c.date).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
    const choiceOpts = labels.map(l => l.trim()).filter(Boolean);
    if (kind === 'date' && dateOpts.length < 2) return setErr('候補日を2つ以上入れてください。');
    if (kind === 'choice' && choiceOpts.length < 2) return setErr('選択肢を2つ以上入れてください。');
    setSaving(true);
    const sb = supabase();
    const { data: poll, error } = await sb.from('polls')
      .insert({ circle_id: circleId, kind, title: title.trim(), description: desc.trim(), multi: kind === 'choice' && multi, deadline, created_by: data.meId })
      .select('id').single();
    if (error || !poll) { setSaving(false); return setErr(errMsg(error)); }
    const rows = kind === 'date'
      ? dateOpts.map((c, i) => ({ poll_id: poll.id, position: i, date: c.date, start_time: c.time || null }))
      : choiceOpts.map((l, i) => ({ poll_id: poll.id, position: i, label: l }));
    const { error: e2 } = await sb.from('poll_options').insert(rows);
    setSaving(false);
    if (e2) return setErr(errMsg(e2));
    close();
    await reload();
    onCreated?.();
    toast(kind === 'date' ? '日程調整を作成しました' : '投票を作成しました');
  }

  return (
    <form onSubmit={submit}>
      <div className="mh"><h2>日程調整・投票を作る</h2></div>
      <div className="seg" role="radiogroup" aria-label="種類">
        <label><input type="radio" name="pk" checked={kind === 'date'} onChange={() => setKind('date')} /><span>日程調整</span></label>
        <label><input type="radio" name="pk" checked={kind === 'choice'} onChange={() => setKind('choice')} /><span>投票</span></label>
      </div>
      <label>タイトル<input type="text" id="pl-title" required maxLength={40} autoFocus value={title} onChange={e => setTitle(e.target.value)} placeholder={kind === 'date' ? '例：新年会の日程調整' : '例：今夜の夕飯は？'} /></label>
      <label>説明（任意）<textarea id="pl-desc" maxLength={300} value={desc} onChange={e => setDesc(e.target.value)} placeholder="場所の予定など" /></label>
      {kind === 'date' ? (
        <div className="sec"><h3>候補日（○△×で答えてもらいます）</h3>
          <div style={{ display: 'grid', gap: 8 }}>
            {cands.map((c, i) => (
              <div className="cand" key={i}>
                <input type="date" aria-label="候補日" value={c.date} onChange={e => setCands(cs => cs.map((x, j) => j === i ? { ...x, date: e.target.value } : x))} />
                <select aria-label="開始時刻" value={c.time} onChange={e => setCands(cs => cs.map((x, j) => j === i ? { ...x, time: e.target.value } : x))}>
                  <option value="">時間未定</option>
                  {Array.from({ length: 96 }, (_, k) => `${String(Math.floor(k / 4)).padStart(2, '0')}:${String((k % 4) * 15).padStart(2, '0')}`).map(t => <option key={t}>{t}</option>)}
                </select>
                <button type="button" className="btn sm ghost" aria-label="この候補を消す" onClick={() => setCands(cs => cs.filter((_, j) => j !== i))}>×</button>
              </div>
            ))}
          </div>
          <button type="button" className="btn sm" style={{ justifySelf: 'start' }} onClick={() => setCands(cs => [...cs, { date: '', time: '19:00' }])}>＋ 候補を追加</button>
        </div>
      ) : (
        <div className="sec"><h3>選択肢</h3>
          <div style={{ display: 'grid', gap: 8 }}>
            {labels.map((l, i) => (
              <div className="oprow" key={i}>
                <span className="no">{i + 1}.</span>
                <input type="text" maxLength={30} value={l} placeholder="選択肢" onChange={e => setLabels(ls => ls.map((x, j) => j === i ? e.target.value : x))} />
                <button type="button" className="btn sm ghost" aria-label="この選択肢を消す" onClick={() => setLabels(ls => ls.filter((_, j) => j !== i))}>×</button>
              </div>
            ))}
          </div>
          <button type="button" className="btn sm" style={{ justifySelf: 'start' }} onClick={() => setLabels(ls => [...ls, ''])}>＋ 選択肢を追加</button>
          <label className="check"><input type="checkbox" checked={multi} onChange={e => setMulti(e.target.checked)} />いくつでも選べるようにする</label>
        </div>
      )}
      <div className="sec"><h3>回答の締め切り（任意）</h3>
        <div className="g2">
          <label>日付<input type="date" id="pl-dl-date" value={dlDate} onChange={e => setDlDate(e.target.value)} /></label>
          <TimeSelect id="pl-dl-time" label="時刻" value={dlTime} onChange={setDlTime} empty="その日の終わり" />
        </div>
        <p className="muted" style={{ margin: 0, fontSize: 12 }}>締め切りを過ぎると自動で回答できなくなります。前日にはDiscordで未回答の人に声をかけます。</p>
      </div>
      <div className="err">{err}</div>
      <div className="fa">
        <button type="button" className="btn ghost" onClick={close}>キャンセル</button>
        <button className="btn primary" disabled={saving}>作成する</button>
      </div>
    </form>
  );
}
