'use client';
import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase/client';
import type { Audience, Poll } from '@/lib/types';
import {
  AUDIENCE_ALL, answerState, answered, myAvail, myStatus, audienceText, audienceUsers, canManage, circleVar, errMsg, firstName,
  fmtDT, left, nameOf, optionWhen, optionsOf, pollPast, toOptionRow, votingClosed,
} from '@/lib/util';
import { ArmButton, useApp } from './ctx';
import { TimeSelect } from './Calendar';
import { EventModal } from './EventParts';
import { AudiencePicker, LimitedBadge, audienceError, saveAudience } from './Audience';
import { CandidatesForm, PollAudienceForm } from './PollDate';
import { PollResults } from './Results';
import { CandPicker, candError, type Cand } from './Candidates';
import { PollDesc, PollInfoForm } from './PollInfo';
import { AnswerScreen } from './Answer';

function Deadline({ p }: { p: Poll }) {
  if (!p.deadline) return null;
  const x = new Date(p.deadline);
  const past = x <= new Date();
  const soon = !past && x.getTime() - Date.now() < 36e5 * 48;
  return <div className={`dline ${soon ? 'soon' : ''}`}>回答の締め切り：<b>{fmtDT(x)}</b>（{left(x)}）</div>;
}

export function PollCard({ id, showCircle, inModal }: { id: string; showCircle?: boolean; inModal?: boolean }) {
  const { data, reload, toast, open, close, go } = useApp();
  const p = data.polls.find(x => x.id === id);
  const [busy, setBusy] = useState(false);
  if (!p) return <p className="muted">この都合を聞く・投票は削除されたか、見られなくなりました。</p>;
  const c = data.circles.find(x => x.id === p.circle_id)!;
  const opts = optionsOf(data, p.id);
  const votes = data.votes.filter(v => v.poll_id === p.id);
  const voters = [...new Set(votes.map(v => v.user_id))];
  const mgr = canManage(data, p);
  const closed = votingClosed(p);
  const people = audienceUsers(data, 'poll', p);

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


  const kindLabel = p.kind === 'choice' ? (p.multi ? '投票（複数選択）' : '投票') : '都合を聞く';
  const head = (state: React.ReactNode, showDeadline = true) => (
    <>
      <header>
        {showCircle && <span className="badge fill" style={circleVar(c.color)}>{c.name}</span>}
        <span className="kind">{kindLabel}</span>{!p.audience_all && <LimitedBadge />}{state}
        <h3>{p.title}</h3>
      </header>
      <PollDesc text={p.description} />
      {!p.audience_all && <div className="audline">見せる相手：<b>{audienceText(data, 'poll', p)}</b>（{people.length}人）</div>}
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
            <span>{op ? optionWhen(op).label : ''} に決まりました。カレンダーに追加済みです。</span>
            {p.decided_event_id && data.events.some(e => e.id === p.decided_event_id) &&
              <button className="btn sm" onClick={() => open(<EventModal id={p.decided_event_id!} />)}>予定を見る</button>}
          </div>
          {p.decided_event_id && !myStatus(data, p.decided_event_id) && data.events.some(e => e.id === p.decided_event_id) && (
            <div className="warn" style={{ background: 'var(--maybe-soft)', color: 'var(--fg)' }}>
              {op?.slot && myAvail(data, op.date!, op.slot)
                ? 'この枠の空きは、ほかの「都合を聞く」で答えたものだったので、出欠は自動で入っていません。参加するなら、出欠を回答してください。'
                : 'あなたの出欠はまだです。参加するかどうか回答してください。'}
              <div style={{ marginTop: 8 }}><button className="btn sm primary" onClick={() => open(<EventModal id={p.decided_event_id!} />)}>出欠を回答する</button></div>
            </div>
          )}
        </article>
      );
    }
    return (
      <article className={`poll ${inModal ? 'inmodal' : ''}`}>
        {head(closed ? <span className="st none">締め切り・決定待ち</span> : (() => { const a = answerState(data, p); return a.state === 'done' ? <span className="st none">記入済み</span> : a.state === 'partial' ? <span className="st maybe">途中（{a.answered}/{a.total}）</span> : <span className="st todo">未記入</span>; })())}
        {!closed && (
          <div className="ans-entry">
            <button className="btn primary" onClick={() => open(<AnswerScreen pollId={p.id} />)}>{answerState(data, p).state === 'none' ? '○△×で回答する' : '回答を直す'}</button>
            <small className="muted">候補ごとに「行ける・たぶん・無理」を選んで送ります</small>
          </div>
        )}
        <PollResults p={p} onOverlay={() => { close(); go('week'); }} />
        <p className="muted" style={{ margin: 0, fontSize: 12 }}>表の日付を押すと、その候補の回答が名前つきで開きます。空欄はまだ答えていない人です。</p>
        <div className="pfoot">
          <span className="muted">作成：{nameOf(data, p.created_by)}{mgr && '。「この日に決定」で予定が作られ、この「都合を聞く」で○と答えた人は「参加」、△の人は「未定」として入ります。見せる相手もそのまま引き継ぎます。'}</span>
          {mgr && (
            <span className="row">
              <button className="btn sm" onClick={() => open(<PollInfoForm pollId={p.id} />)}>概要を直す</button>
              {!closed && <button className="btn sm" onClick={() => open(<PollAudienceForm pollId={p.id} />)}>だれに聞くかを変える</button>}
              {!closed && <button className="btn sm" onClick={() => open(<CandidatesForm pollId={p.id} />)}>候補を直す</button>}
              <ArmButton onConfirm={remove}>削除</ArmButton>
            </span>
          )}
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
        <span className="muted">{p.multi ? 'いくつでも選べます' : '1つ選んでください'}・投票 {voters.length}人／見せる相手 {people.length}人・作成：{nameOf(data, p.created_by)}</span>
        {mgr && (
          <span className="row">
            <button className="btn sm" onClick={() => open(<PollInfoForm pollId={p.id} />)}>概要を直す</button>
            {!pollPast(p) && <button className="btn sm" onClick={toggleClosed}>{p.closed ? '投票を再開' : '今すぐ締め切る'}</button>}
            <ArmButton onConfirm={remove}>削除</ArmButton>
          </span>
        )}
      </div>
    </article>
  );
}

const candSort = (a: Cand, b: Cand) => (a.date + a.start).localeCompare(b.date + b.start);

export function PollForm({ circleId, onCreated, initialKind = 'date' }: { circleId: string; onCreated?: () => void; initialKind?: 'date' | 'choice' }) {
  const { data, reload, toast, close, tour } = useApp();
  useEffect(() => {
    if (initialKind !== 'date') return;
    tour('poll', [
      { sel: '.cpick-cal', text: '候補の日にちをタップします。いくつでも選べて、もう一度タップすると外れます。' },
      { sel: '.cpick-cal', text: '選んだ日の下で「昼・午後・夜」を選びます。ほかの時刻は「＋ 時刻を指定」から。' },
      { sel: 'form .fa .btn.primary', text: '最後にここを押すと、みんなに知らせて回答を集めます。' },
    ]);
  }, [tour]); // eslint-disable-line react-hooks/exhaustive-deps
  const [kind, setKind] = useState<'date' | 'choice'>(initialKind);
  const [title, setTitle] = useState('');
  const [desc, setDesc] = useState('');
  const [cands, setCands] = useState<Cand[]>([]);
  const [labels, setLabels] = useState(['', '', '']);
  const [multi, setMulti] = useState(false);
  const [dlDate, setDlDate] = useState('');
  const [dlTime, setDlTime] = useState('');
  const [aud, setAud] = useState<Audience>({ ...AUDIENCE_ALL });
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);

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
    const dateOpts = cands.filter(c => c.date).sort(candSort);
    const choiceOpts = labels.map(l => l.trim()).filter(Boolean);
    if (kind === 'date' && dateOpts.length < 2) return setErr('候補を2つ以上入れてください。');
    if (kind === 'date' && candError(dateOpts)) return setErr(candError(dateOpts));
    if (kind === 'choice' && choiceOpts.length < 2) return setErr('選択肢を2つ以上入れてください。');
    const aErr = audienceError(aud);
    if (aErr) return setErr(aErr);
    setSaving(true);
    const sb = supabase();
    const { data: poll, error } = await sb.from('polls')
      .insert({ circle_id: circleId, kind, title: title.trim(), description: desc.trim(), multi: kind === 'choice' && multi, deadline, created_by: data.meId, audience_all: aud.all })
      .select('id').single();
    if (error || !poll) { setSaving(false); return setErr(errMsg(error)); }
    const rows = kind === 'date'
      ? dateOpts.map((c, i) => ({ poll_id: poll.id, position: i, ...toOptionRow(c.date, c.start, c.end) }))
      : choiceOpts.map((l, i) => ({ poll_id: poll.id, position: i, label: l }));
    const { error: e2 } = await sb.from('poll_options').insert(rows);
    const e3 = e2 ? null : await saveAudience('poll', [poll.id], aud);
    setSaving(false);
    if (e2 || e3) return setErr(errMsg(e2 || e3));
    close();
    await reload();
    onCreated?.();
    toast(kind === 'date' ? '「みんなの都合を聞く」を作りました' : '投票を作成しました');
  }

  return (
    <form onSubmit={submit}>
      <div className="mh"><h2>{kind === 'date' ? 'みんなの都合を聞く' : '投票（アンケート）を作る'}</h2></div>
      <div className="seg" role="radiogroup" aria-label="種類">
        <label><input type="radio" name="pk" checked={kind === 'date'} onChange={() => setKind('date')} /><span>都合を聞く</span></label>
        <label><input type="radio" name="pk" checked={kind === 'choice'} onChange={() => setKind('choice')} /><span>投票</span></label>
      </div>
      <label>タイトル<input type="text" id="pl-title" required maxLength={40} autoFocus value={title} onChange={e => setTitle(e.target.value)} placeholder={kind === 'date' ? '例：新年会はいつがいい？' : '例：今夜の夕飯は？'} /></label>
      <label>説明（任意）<textarea id="pl-desc" maxLength={1000} rows={4} value={desc} onChange={e => setDesc(e.target.value)} placeholder="場所の予定など" /></label>
      {kind === 'date' ? (
        <div className="sec"><h3>📅 いつがいい？（候補を選んでね）</h3>
          <CandPicker cands={cands} setCands={setCands} />
        </div>
      ) : (
        <div className="sec"><h3>選択肢</h3>
          <div style={{ display: 'grid', gap: 8 }}>
            {labels.map((l, i) => (
              <div className="oprow" key={i}>
                <span className="no">{i + 1}.</span>
                <input type="text" maxLength={30} value={l} placeholder="選択肢" onChange={e => setLabels(ls => ls.map((x, j) => (j === i ? e.target.value : x)))} />
                <button type="button" className="btn sm ghost" aria-label="この選択肢を消す" onClick={() => setLabels(ls => ls.filter((_, j) => j !== i))}>×</button>
              </div>
            ))}
          </div>
          <button type="button" className="btn sm" style={{ justifySelf: 'start' }} onClick={() => setLabels(ls => [...ls, ''])}>＋ 選択肢を追加</button>
          <label className="check"><input type="checkbox" checked={multi} onChange={e => setMulti(e.target.checked)} />いくつでも選べるようにする</label>
        </div>
      )}
      <AudiencePicker data={data} circleId={circleId} value={aud} onChange={setAud} what={kind === 'date' ? '「都合を聞く」' : '投票'} title="👥 だれに聞く？" />
      <div className="sec"><h3>⏰ 回答の締め切り（任意）</h3>
        <div className="g2">
          <label>日付<input type="date" id="pl-dl-date" value={dlDate} onChange={e => setDlDate(e.target.value)} /></label>
          <TimeSelect id="pl-dl-time" label="時刻" value={dlTime} onChange={setDlTime} empty="その日の終わり" />
        </div>
        <p className="muted" style={{ margin: 0, fontSize: 12 }}>締め切りを過ぎると自動で回答できなくなります。サークル全員向けなら、前日にDiscordで未回答の人に声をかけます。</p>
      </div>
      <div className="err">{err}</div>
      <div className="fa">
        <button type="button" className="btn ghost" onClick={close}>キャンセル</button>
        <button className="btn primary" disabled={saving}>{kind === 'date' ? '作って、みんなに知らせる' : '作成する'}</button>
      </div>
    </form>
  );
}
