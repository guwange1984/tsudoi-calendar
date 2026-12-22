'use client';
import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase/client';
import type { Audience, Poll, PollOption } from '@/lib/types';
import {
  answerState, fmt, audienceOf, audienceUsers, busyOf, canManage, clashes, errMsg, nameOf, myAnswerHere, myDraft, pollAnswersAt,
  fromOptionRow, optionWhen, optionsOf, toOptionRow, votingClosed,
} from '@/lib/util';
import { ArmButton, useApp } from './ctx';
import { AudiencePicker, audienceError, saveAudience } from './Audience';
import { CandidateRow, candError, type Cand } from './Candidates';

const MARK = { o: '○', t: '△', x: '×' } as const;
type Val = 'o' | 't' | 'x';

/** 都合を聞く候補の行（時間帯つきの候補は「空き予定」で答える） */
export function DateRows({ p, onBusy }: { p: Poll; onBusy?: (b: boolean) => void }) {
  const { data, reload, toast, open, tour } = useApp();
  const [busy, setBusy] = useState(false);
  const opts = optionsOf(data, p.id);
  const people = audienceUsers(data, 'poll', p);
  const mgr = canManage(data, p);
  const closed = votingClosed(p);
  const busyList = busyOf(data);
  const votes = data.votes.filter(v => v.poll_id === p.id);

  const tally = (o: PollOption) => {
    const r = { o: 0, t: 0, x: 0 };
    if (o.slot) pollAnswersAt(data, p.id, o.date!, o.slot, people).forEach(a => r[a.value]++);
    else votes.filter(v => v.option_id === o.id).forEach(v => { if (v.value in r) r[v.value as Val]++; });
    return r;
  };
  const counts = opts.map(tally);
  const best = Math.max(0, ...counts.map(r => r.o));
  const mine = (o: PollOption): Val | undefined =>
    o.slot ? myAnswerHere(data, p.id, o.date!, o.slot) : (votes.find(v => v.option_id === o.id && v.user_id === data.meId)?.value as Val | undefined);
  // ほかの「都合を聞く」で答えた同じ枠の回答（本人にだけ見える下書き）
  const draft = (o: PollOption): Val | undefined => (o.slot ? myDraft(data, p.id, o.date!, o.slot) : undefined);

  async function answer(o: PollOption, v: Val) {
    if (busy) return;
    setBusy(true); onBusy?.(true);
    const next = mine(o) === v ? null : v;
    const { error } = o.slot
      ? await supabase().rpc('set_availability', { p_poll: p.id, p_date: o.date, p_slot: o.slot, p_value: next })
      : await supabase().rpc('vote_date', { p_option: o.id, p_value: next });
    setBusy(false); onBusy?.(false);
    if (error) toast(errMsg(error));
    await reload();
  }
  const anyAnswer = data.answerSlots.some(a => a.poll_id === p.id);
  useEffect(() => {
    if (mgr && !closed && anyAnswer) tour('decide', [{ sel: '.drow .dec', text: '回答が集まってきました。決まったら「この日に決定」。もう一度押すと決まり、カレンダーに予定が入ります。' }]);
  }, [tour, anyAnswer]); // eslint-disable-line react-hooks/exhaustive-deps
  async function decide(o: PollOption) {
    if (busy) return;
    setBusy(true);
    const { error } = await supabase().rpc('decide_poll', { p_poll: p.id, p_option: o.id });
    setBusy(false);
    if (error) return toast(errMsg(error));
    await reload();
    toast(`${optionWhen(o).label}に決定し、カレンダーに追加しました`);
  }

  return (
    <div className="drows">
      {opts.map((o, i) => {
        const w = optionWhen(o);
        const cl = clashes({ date: w.date, start: w.start, end: w.end }, busyList);
        const mv = mine(o);
        const dr = draft(o);
        return (
          <div key={o.id} className={`drow ${best > 0 && counts[i].o === best ? 'best' : ''} ${mgr ? 'mgr' : ''}`}>
            <div className="dinfo">
              <span className="dl">{w.label}</span>
              {cl.length > 0 && <div className="cw">⚠ {cl.map(b => b.title).join('、')}と重なります</div>}
              {dr && <div className="carried-note">下書き：ほかの「都合を聞く」では「{MARK[dr]}」と答えています。押して確定するまで、ほかの人には見えません</div>}
            </div>
            <button type="button" className="dcnt linkish" aria-label="この枠の回答を見る" onClick={() => open(<SlotDetail pollId={p.id} optionId={o.id} />)}>
              <span>○<b>{counts[i].o}</b></span><span>△<b>{counts[i].t}</b></span><span>×<b>{counts[i].x}</b></span>
            </button>
            <span className="vote">
              {(['o', 't', 'x'] as const).map(v => (
                <button key={v} className={`v${v} ${mv === v ? 'on' : ''} ${dr === v ? 'draft' : ''}`} disabled={closed || busy} aria-label={MARK[v]} aria-pressed={mv === v} onClick={() => answer(o, v)}>{MARK[v]}</button>
              ))}
            </span>
            {mgr && <ArmButton className="btn sm dec" armedLabel="もう一度押すと決定" onConfirm={() => decide(o)}>この日に決定</ArmButton>}
          </div>
        );
      })}
    </div>
  );
}

/** 記入済み（候補すべてに回答）・途中・未記入 */
export function AnswerStatus({ p }: { p: Poll }) {
  const { data } = useApp();
  const people = audienceUsers(data, 'poll', p);
  const st = people.map(u => ({ u, ...answerState(data, p, u) }));
  const done = st.filter(x => x.state === 'done');
  const part = st.filter(x => x.state === 'partial');
  const none = st.filter(x => x.state === 'none');
  return (
    <div className="who-list">
      <div><b style={{ color: 'var(--yes)' }}>記入済み {done.length}</b><span>{done.map(x => nameOf(data, x.u)).join('、') || '-'}</span></div>
      {part.length > 0 && <div><b style={{ color: 'var(--maybe)' }}>途中 {part.length}</b><span>{part.map(x => `${nameOf(data, x.u)}（${x.answered}/${x.total}）`).join('、')}</span></div>}
      <div><b className="muted">未記入 {none.length}</b><span className="muted">{none.map(x => nameOf(data, x.u)).join('、') || '-'}</span></div>
    </div>
  );
}

/** 枠の詳細：みんなの回答（名前つき）と、自分の回答 */
export function SlotDetail({ pollId, optionId }: { pollId: string; optionId: string }) {
  const { data, reload, toast } = useApp();
  const p = data.polls.find(x => x.id === pollId);
  const o = data.options.find(x => x.id === optionId);
  const a = o?.slot && p ? myAnswerHere(data, p.id, o.date!, o.slot) : undefined;
  const dr = o?.slot && p ? myDraft(data, p.id, o.date!, o.slot) : undefined;
  const [val, setVal] = useState<Val | ''>(a || dr || '');
  const [saving, setSaving] = useState(false);
  if (!p || !o) return <p className="muted">この候補は見つかりません。</p>;
  const w = optionWhen(o);
  const people = audienceUsers(data, 'poll', p);
  const closed = votingClosed(p);
  const answers = o.slot ? pollAnswersAt(data, p.id, o.date!, o.slot, people) : [];
  const noAnswer = people.filter(u => !answers.some(x => x.user_id === u));

  async function save() {
    if (!o!.slot) return;
    setSaving(true);
    const { error } = await supabase().rpc('set_availability', { p_poll: p!.id, p_date: o!.date, p_slot: o!.slot, p_value: val || null });
    setSaving(false);
    if (error) return toast(errMsg(error));
    await reload();
    toast(val ? '回答を保存しました' : 'この枠の回答を消しました');
  }

  return (
    <>
      <div className="mh"><span className="muted">{p.title}</span><h2>{w.label}</h2></div>
      <section className="sec"><h3>みんなの回答</h3>
        {o.slot ? (
          <div className="who-list">
            {(['o', 't', 'x'] as const).map(v => {
              const names = answers.filter(x => x.value === v).map(x => x.user_id);
              return <div key={v}><b>{MARK[v]} {names.length}</b><span>{names.map(u => `${nameOf(data, u)}${u === data.meId ? '（あなた）' : ''}`).join('、') || '-'}</span></div>;
            })}
            <div><b className="muted">未回答 {noAnswer.length}</b><span className="muted">{noAnswer.map(u => nameOf(data, u)).join('、') || '-'}</span></div>
          </div>
        ) : <p className="muted" style={{ margin: 0 }}>以前の形式の候補です。回答は一覧の○△×から付けてください。</p>}
      </section>
      {o.slot && (
        <section className="sec"><h3>あなたの回答</h3>
          <div className="rsvp">
            {(['o', 't', 'x'] as const).map(v => (
              <button key={v} type="button" className={`${v === 'o' ? 'yes' : v === 't' ? 'maybe' : 'no'} ${val === v ? 'on' : ''}`} disabled={closed}
                onClick={() => setVal(val === v ? '' : v)} aria-pressed={val === v}>{MARK[v]}</button>
            ))}
          </div>
          {!a && dr && <div className="note">下書き：ほかの「都合を聞く」では「{MARK[dr]}」と答えています。「保存する」を押すと、この「都合を聞く」の回答になります。</div>}
          <p className="muted" style={{ margin: 0, fontSize: 12 }}>回答は、この「都合を聞く」を見られる人に名前つきで見えます。ほかの「都合を聞く」の回答は変わりません。</p>
          <div className="fa"><button type="button" className="btn primary" disabled={saving || closed || (!val && !a)} onClick={save}>{val ? '保存する' : '回答を消す'}</button></div>
        </section>
      )}
    </>
  );
}

/** 調整相手（見せる相手）をあとから変える */
export function PollAudienceForm({ pollId }: { pollId: string }) {
  const { data, reload, toast, close } = useApp();
  const p = data.polls.find(x => x.id === pollId)!;
  const [aud, setAud] = useState<Audience>(audienceOf(data, 'poll', p));
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);
  async function submit(ev: React.FormEvent) {
    ev.preventDefault();
    const e = audienceError(aud);
    if (e) return setErr(e);
    setSaving(true);
    const sb = supabase();
    let error = aud.all ? null : await saveAudience('poll', [p.id], aud);
    if (!error) ({ error } = await sb.from('polls').update({ audience_all: aud.all }).eq('id', p.id));
    if (!error && aud.all) error = await saveAudience('poll', [p.id], aud);
    setSaving(false);
    if (error) return setErr(errMsg(error));
    close();
    await reload();
    toast('だれに聞くかを変えました');
  }
  return (
    <form onSubmit={submit}>
      <div className="mh"><span className="muted">{p.title}</span><h2>だれに聞くかを変える</h2></div>
      <AudiencePicker data={data} circleId={p.circle_id} value={aud} onChange={setAud} what="「都合を聞く」" />
      <p className="muted" style={{ margin: 0, fontSize: 13 }}>外した人の回答は残りますが、その人からはこの「都合を聞く」が見えなくなります。サークル全員に広げても、すでにDiscordに流れなかったお知らせは送り直しません。</p>
      <div className="err">{err}</div>
      <div className="fa"><button type="button" className="btn ghost" onClick={close}>キャンセル</button><button className="btn primary" disabled={saving}>保存する</button></div>
    </form>
  );
}

/** 候補をあとから直す：足す・外す・時刻を変える（外しても回答は消えない） */
export function CandidatesForm({ pollId }: { pollId: string }) {
  const { data, reload, toast, close } = useApp();
  const p = data.polls.find(x => x.id === pollId)!;
  const cur = optionsOf(data, p.id).filter(o => o.slot);
  const [rows, setRows] = useState<Cand[]>(cur.map(o => ({ id: o.id, ...fromOptionRow(o) })));
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);
  const legacy = optionsOf(data, p.id).length - cur.length;

  async function submit(ev: React.FormEvent) {
    ev.preventDefault();
    const keep = rows.filter(r => r.date);
    if (keep.length + legacy < 2) return setErr('候補は2つ以上にしてください。');
    const ce = candError(keep);
    if (ce) return setErr(ce);
    setSaving(true);
    const sb = supabase();
    const sorted = [...keep].sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
    const removed = cur.filter(o => !keep.some(r => r.id === o.id)).map(o => o.id);
    let error = null;
    if (removed.length) ({ error } = await sb.from('poll_options').delete().in('id', removed));
    for (let i = 0; !error && i < sorted.length; i++) {
      const r = sorted[i];
      const v = { ...toOptionRow(r.date, r.start, r.end), position: i };
      ({ error } = r.id ? await sb.from('poll_options').update(v).eq('id', r.id) : await sb.from('poll_options').insert({ ...v, poll_id: p.id }));
    }
    setSaving(false);
    if (error) return setErr(errMsg(error));
    close();
    await reload();
    toast('候補を直しました');
  }

  return (
    <form onSubmit={submit}>
      <div className="mh"><span className="muted">{p.title}</span><h2>候補を直す</h2></div>
      <p className="muted" style={{ margin: 0, fontSize: 13 }}>外した候補への回答は消えません。夜中の0時〜6時は、前の日の夜の続きとして扱います。</p>
      <div style={{ display: 'grid', gap: 8 }}>
        {rows.map((r, i) => (
          <CandidateRow key={r.id || `new-${i}`} c={r} onChange={n => setRows(rs => rs.map((x, j) => (j === i ? n : x)))} onRemove={() => setRows(rs => rs.filter((_, j) => j !== i))} />
        ))}
      </div>
      <button type="button" className="btn sm" style={{ justifySelf: 'start' }} onClick={() => setRows(rs => [...rs, { date: '', start: rs[rs.length - 1]?.start || '19:00', end: rs[rs.length - 1]?.end || '' }])}>＋ 候補を追加</button>
      {legacy > 0 && <p className="muted" style={{ margin: 0, fontSize: 12 }}>時間帯のない以前の形式の候補（{legacy}件）は、そのまま残ります。</p>}
      <div className="err">{err}</div>
      <div className="fa"><button type="button" className="btn ghost" onClick={close}>キャンセル</button><button className="btn primary" disabled={saving}>保存する</button></div>
    </form>
  );
}

/** 候補ごとに、誰が○△×かを一目で比べる一覧（名前 × 候補） */
export function AnswerMatrix({ p, best }: { p: Poll; best?: string }) {
  const { data, open } = useApp();
  const opts = optionsOf(data, p.id);
  const people = audienceUsers(data, 'poll', p);
  const votes = data.votes.filter(v => v.poll_id === p.id);
  const cell = (o: PollOption, u: string): { v?: Val; carried: boolean } => {
    if (o.slot) {
      const v = pollAnswersAt(data, p.id, o.date!, o.slot, [u])[0]?.value;
      // 自分の行だけ、ほかの「都合を聞く」での回答を下書きとして薄く出す（ほかの人には見えない）
      if (!v && u === data.meId) { const d = myDraft(data, p.id, o.date!, o.slot); return { v: d, carried: !!d }; }
      return { v, carried: false };
    }
    return { v: votes.find(x => x.option_id === o.id && x.user_id === u)?.value as Val | undefined, carried: false };
  };
  // 1つも答えていない人は表に出さない（だれが未記入かは、下の「未記入」に出る）。自分は下書きがあれば出す
  const rows = [...people]
    .filter(u => opts.some(o => !!cell(o, u).v))
    .sort((a, b) => (a === data.meId ? -1 : b === data.meId ? 1 : 0));
  if (rows.length === 0) return <div className="sec"><p className="muted" style={{ margin: 0 }}>まだだれも答えていません。</p></div>;
  const anyCarried = opts.some(o => rows.some(u => cell(o, u).carried));
  return (
    <div className="sec">
      <div className="tw">
        <table className="matrix">
          <thead>
            <tr>
              <th>名前</th>
              {opts.map(o => {
                const w = optionWhen(o);
                const nO = rows.filter(u => { const c = cell(o, u); return c.v === 'o' && !c.carried; }).length;
                return (
                  <th key={o.id} className={o.id === best ? 'best' : ''}>
                    <button type="button" className="linkish" onClick={() => open(<SlotDetail pollId={p.id} optionId={o.id} />)}>
                      <span className="ocount">○{nO}</span><br />{fmt(w.date)}<br /><small>{w.label.replace(/^\S+\s/, '')}</small>
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {rows.map(u => (
              <tr key={u} className={u === data.meId ? 'me' : ''}>
                <td>{nameOf(data, u)}{u === data.meId && <span className="muted">（あなた）</span>}</td>
                {opts.map(o => {
                  const c = cell(o, u);
                  return <td key={o.id} className={`mx ${c.carried ? 'draft' : `v${c.v || ''}`} ${o.id === best ? 'best' : ''}`}>{c.v ? MARK[c.v] : ''}{c.carried && <small> 下書き</small>}</td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {anyCarried && <p className="muted" style={{ margin: 0, fontSize: 12 }}>「下書き」は、あなたがほかの「都合を聞く」で答えた内容です。あなたにだけ見えていて、数には入りません。押して確定すると、この「都合を聞く」の回答になります。</p>}
    </div>
  );
}
