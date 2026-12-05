'use client';
import { useState } from 'react';
import { supabase } from '@/lib/supabase/client';
import type { Audience, Poll, PollOption } from '@/lib/types';
import {
  SLOTS, answerState, answeredHere, audienceOf, audienceUsers, availFor, busyOf, canManage, clashes, errMsg, nameOf, myAvail, myShareState,
  optionWhen, optionsOf, slotTimeOk, slotTimes, votingClosed,
} from '@/lib/util';
import { ArmButton, Avatar, useApp } from './ctx';
import { AudiencePicker, audienceError, saveAudience } from './Audience';

const MARK = { o: '○', t: '△', x: '×' } as const;
type Val = 'o' | 't' | 'x';

/** 日程調整の候補の行（時間帯つきの候補は「空き予定」で答える） */
export function DateRows({ p, onBusy }: { p: Poll; onBusy?: (b: boolean) => void }) {
  const { data, reload, toast, open } = useApp();
  const [busy, setBusy] = useState(false);
  const opts = optionsOf(data, p.id);
  const people = audienceUsers(data, 'poll', p);
  const mgr = canManage(data, p);
  const closed = votingClosed(p);
  const busyList = busyOf(data);
  const votes = data.votes.filter(v => v.poll_id === p.id);

  const tally = (o: PollOption) => {
    const r = { o: 0, t: 0, x: 0 };
    if (o.slot) availFor(data, o.date!, o.slot, people).forEach(a => r[a.value]++);
    else votes.filter(v => v.option_id === o.id).forEach(v => { if (v.value in r) r[v.value as Val]++; });
    return r;
  };
  const counts = opts.map(tally);
  const best = Math.max(0, ...counts.map(r => r.o));
  const mine = (o: PollOption): Val | undefined =>
    o.slot ? myAvail(data, o.date!, o.slot)?.value : (votes.find(v => v.option_id === o.id && v.user_id === data.meId)?.value as Val | undefined);

  // 「自分だけ」に見せている自分の空き
  const isPrivate = (o: PollOption) => {
    if (!o.slot) return false;
    const a = myAvail(data, o.date!, o.slot);
    return !!a && (a.private || !data.availShares.some(x => x.availability_id === a.id));
  };
  // ほかの日程調整から引き継いだだけの空き（この日程調整ではまだ答えていない）
  const carried = (o: PollOption) => !!o.slot && !!mine(o) && !answeredHere(data, p.id, o.date!, o.slot);

  async function answer(o: PollOption, v: Val) {
    if (busy) return;
    setBusy(true); onBusy?.(true);
    // 引き継いだ空きと同じ印を押したら、取り消しではなく「この日程調整でもこの回答」として確定する
    const next = mine(o) === v && !carried(o) ? null : v;
    const { error } = o.slot
      ? await supabase().rpc('set_availability', { p_poll: p.id, p_date: o.date, p_slot: o.slot, p_value: next })
      : await supabase().rpc('vote_date', { p_option: o.id, p_value: next });
    setBusy(false); onBusy?.(false);
    if (error) toast(errMsg(error));
    await reload();
  }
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
        const cr = carried(o);
        return (
          <div key={o.id} className={`drow ${best > 0 && counts[i].o === best ? 'best' : ''} ${mgr ? 'mgr' : ''}`}>
            <div className="dinfo">
              <span className="dl">{w.label}</span>
              {cl.length > 0 && <div className="cw">⚠ {cl.map(b => b.title).join('、')}と重なります</div>}
              {cr && <div className="carried-note">ほかの日程調整で答えた空きです。同じ印を押すと、この日程調整でも回答したことになります</div>}
              {isPrivate(o) && <div className="carried-note">🔒 あなたの回答は「自分だけ」に見せる設定です（数字を押すと変えられます）</div>}
            </div>
            <button type="button" className="dcnt linkish" aria-label="この枠の回答を見る" onClick={() => open(<SlotDetail pollId={p.id} optionId={o.id} />)}>
              <span>○<b>{counts[i].o}</b></span><span>△<b>{counts[i].t}</b></span><span>×<b>{counts[i].x}</b></span>
            </button>
            <span className="vote">
              {(['o', 't', 'x'] as const).map(v => (
                <button key={v} className={`v${v} ${mv === v ? 'on' : ''} ${mv === v && cr ? 'carried' : ''}`} disabled={closed || busy} aria-label={MARK[v]} aria-pressed={mv === v} onClick={() => answer(o, v)}>{MARK[v]}</button>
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

/** 枠の詳細：見えている回答と、自分の回答・見せる相手 */
export function SlotDetail({ pollId, optionId }: { pollId: string; optionId: string }) {
  const { data, reload, toast } = useApp();
  const p = data.polls.find(x => x.id === pollId);
  const o = data.options.find(x => x.id === optionId);
  const a = o?.slot ? myAvail(data, o.date!, o.slot) : undefined;
  const st = a && p ? myShareState(data, a.id, p.id) : { kind: 'poll' as const, users: [], groups: [] };
  const [val, setVal] = useState<Val | ''>(a?.value || '');
  const [scope, setScope] = useState<'poll' | 'listed' | 'self'>(st.kind === 'listed' ? 'listed' : st.kind === 'self' && a ? 'self' : 'poll');
  const [users, setUsers] = useState<string[]>(st.users);
  const [saving, setSaving] = useState(false);
  const [confirming, setConfirming] = useState(false);
  if (!p || !o) return <p className="muted">この候補は見つかりません。</p>;
  // いまこの回答が見えている相手
  const myShares = a ? data.availShares.filter(s => s.availability_id === a.id) : [];
  const nowPrivate = !!a && (a.private || myShares.length === 0);
  const seenBy = [
    ...myShares.filter(s => s.poll_id).map(s => { const pp = data.polls.find(x => x.id === s.poll_id); return pp ? `「${pp.title}」の相手` : '（いまは見られない日程調整）の相手'; }),
    ...myShares.filter(s => s.user_id).map(s => nameOf(data, s.user_id)),
    ...myShares.filter(s => s.group_id).map(s => { const g = data.groups.find(x => x.id === s.group_id); return g ? `グループ「${g.name}」` : '非公開のグループ'; }),
  ];
  // 「自分だけ」だった回答を、ほかの人に見える状態に変える保存か
  const widening = nowPrivate && !!val && scope !== 'self';
  const wideningTo = scope === 'poll' ? `「${p.title}」の相手（${audienceUsers(data, 'poll', p).length}人）` : users.map(u => nameOf(data, u)).join('、') || '選んだ人';
  const w = optionWhen(o);
  const people = audienceUsers(data, 'poll', p);
  const closed = votingClosed(p);
  const others = o.slot ? availFor(data, o.date!, o.slot, people).filter(x => x.user_id !== data.meId) : [];
  const hidden = people.filter(u => u !== data.meId && !others.some(x => x.user_id === u)).length;

  async function save() {
    if (!o!.slot) return;
    if (widening && !confirming) { setConfirming(true); return; }
    setConfirming(false);
    setSaving(true);
    const { error } = await supabase().rpc('set_availability', {
      p_poll: p!.id, p_date: o!.date, p_slot: o!.slot, p_value: val || null, p_scope: val ? scope : null,
      p_users: scope === 'listed' ? users : null, p_groups: null,
    });
    setSaving(false);
    if (error) return toast(errMsg(error));
    await reload();
    toast(val ? '回答を保存しました' : 'この枠の回答を消しました');
  }

  return (
    <>
      <div className="mh"><span className="muted">{p.title}</span><h2>{w.label}</h2></div>
      <section className="sec"><h3>見えている回答</h3>
        {o.slot ? (
          <div className="who-list">
            {(['o', 't', 'x'] as const).map(v => {
              const names = [...(a?.value === v ? [data.meId] : []), ...others.filter(x => x.value === v).map(x => x.user_id)];
              return <div key={v}><b>{MARK[v]} {names.length}</b><span>{names.map(u => (u === data.meId ? `${nameOf(data, u)}（あなた）` : nameOf(data, u))).join('、') || '-'}</span></div>;
            })}
          </div>
        ) : <p className="muted" style={{ margin: 0 }}>以前の形式の候補です。回答は一覧の○△×から付けてください。</p>}
        {o.slot && hidden > 0 && <p className="muted" style={{ margin: 0, fontSize: 13 }}>ほかに{hidden}人分は、まだ答えていないか、あなたには見せていない回答です。</p>}
      </section>
      {o.slot && (
        <section className="sec"><h3>あなたの回答</h3>
          {a && <div className="audline">いまこの回答が見えている相手：<b>{nowPrivate ? '自分だけ' : seenBy.join('、')}</b></div>}
          <div className="rsvp">
            {(['o', 't', 'x'] as const).map(v => (
              <button key={v} type="button" className={`${v === 'o' ? 'yes' : v === 't' ? 'maybe' : 'no'} ${val === v ? 'on' : ''}`} disabled={closed}
                onClick={() => setVal(val === v ? '' : v)} aria-pressed={val === v}>{MARK[v]}</button>
            ))}
          </div>
          {val && (
            <>
              <h3 style={{ marginTop: 6 }}>この回答を見せる相手</h3>
              <div className="tg">
                <label><input type="radio" name="sc" checked={scope === 'poll'} onChange={() => setScope('poll')} /><span>この日程調整の相手みんな</span><small>{people.length}人。同じ枠のほかの日程調整にも、答えたときにそこの相手へ見せていきます</small></label>
                <label><input type="radio" name="sc" checked={scope === 'listed'} onChange={() => setScope('listed')} /><span>人を選んで絞る</span></label>
                {scope === 'listed' && (
                  <div className="audbox" style={{ marginLeft: 27 }}>
                    <div className="audcol">
                      {people.filter(u => u !== data.meId).map(u => (
                        <label key={u} className="check aud">
                          <input type="checkbox" checked={users.includes(u)} onChange={() => setUsers(us => (us.includes(u) ? us.filter(x => x !== u) : [...us, u]))} />
                          <Avatar p={data.profiles[u]} size={22} /><span>{nameOf(data, u)}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                )}
                <label><input type="radio" name="sc" checked={scope === 'self'} onChange={() => setScope('self')} /><span>自分だけ</span><small>誰にも見せません。「記入済み」にはなります</small></label>
              </div>
            </>
          )}
          <p className="muted" style={{ margin: 0, fontSize: 12 }}>この回答は「{w.label.replace(/（.*）$/, '')}」の空きとして保存され、同じ枠を候補にしたほかの日程調整でも数えられます。</p>
          {confirming && widening && (
            <div className="warn">この枠の回答は、いま「自分だけ」に見せる設定です。保存すると、{wideningTo}にも見えるようになります。同じ日・同じ時間帯を候補にしたほかの日程調整でも、その人たちには見えます。よければもう一度「保存する」を押してください。</div>
          )}
          <div className="fa">
            {confirming && <button type="button" className="btn ghost" onClick={() => setConfirming(false)}>やめる</button>}
            <button type="button" className="btn primary" disabled={saving || closed || (!val && !a)} onClick={save}>{val ? (confirming ? 'もう一度押すと保存' : '保存する') : '回答を消す'}</button>
          </div>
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
    toast('調整相手を変えました');
  }
  return (
    <form onSubmit={submit}>
      <div className="mh"><span className="muted">{p.title}</span><h2>調整相手を変える</h2></div>
      <AudiencePicker data={data} circleId={p.circle_id} value={aud} onChange={setAud} what="日程調整" />
      <p className="muted" style={{ margin: 0, fontSize: 13 }}>外した人の回答は残りますが、その人からはこの日程調整が見えなくなります。サークル全員に広げても、すでにDiscordに流れなかったお知らせは送り直しません。</p>
      <div className="err">{err}</div>
      <div className="fa"><button type="button" className="btn ghost" onClick={close}>キャンセル</button><button className="btn primary" disabled={saving}>保存する</button></div>
    </form>
  );
}

type Row = { id?: string; date: string; slot: number; start: string; end: string };

/** 候補をあとから直す：足す・外す・細かい時刻を変える（外しても回答は消えない） */
export function CandidatesForm({ pollId }: { pollId: string }) {
  const { data, reload, toast, close } = useApp();
  const p = data.polls.find(x => x.id === pollId)!;
  const cur = optionsOf(data, p.id).filter(o => o.slot);
  const [rows, setRows] = useState<Row[]>(cur.map(o => ({ id: o.id, date: o.date!, slot: o.slot!, start: o.start_time || '', end: o.end_time || '' })));
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);
  const legacy = optionsOf(data, p.id).length - cur.length;

  async function submit(ev: React.FormEvent) {
    ev.preventDefault();
    const keep = rows.filter(r => r.date);
    if (keep.length + legacy < 2) return setErr('候補は2つ以上にしてください。');
    if (keep.some(r => !slotTimeOk(r.slot, r.start || null, r.end || null))) return setErr('細かい時刻は、選んだ時間帯の中にしてください。');
    setSaving(true);
    const sb = supabase();
    const sorted = [...keep].sort((a, b) => (a.date + a.slot + a.start).localeCompare(b.date + b.slot + b.start));
    const removed = cur.filter(o => !keep.some(r => r.id === o.id)).map(o => o.id);
    let error = null;
    if (removed.length) ({ error } = await sb.from('poll_options').delete().in('id', removed));
    for (let i = 0; !error && i < sorted.length; i++) {
      const r = sorted[i];
      const v = { date: r.date, slot: r.slot, start_time: r.start || null, end_time: r.start ? r.end || null : null, position: i };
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
      <p className="muted" style={{ margin: 0, fontSize: 13 }}>外した候補への回答は消えません。同じ日・同じ時間帯を足し直すと、そのまま数えられます。</p>
      <div style={{ display: 'grid', gap: 8 }}>
        {rows.map((r, i) => {
          const times = slotTimes(r.slot);
          const setR = (n: Partial<Row>) => setRows(rs => rs.map((x, j) => (j === i ? { ...x, ...n } : x)));
          return (
            <div className="cand2" key={r.id || `new-${i}`}>
              <input type="date" aria-label="候補日" value={r.date} onChange={e => setR({ date: e.target.value })} />
              <select aria-label="時間帯" value={r.slot} onChange={e => setR({ slot: +e.target.value, start: '', end: '' })}>
                {SLOTS.map(s => <option key={s.n} value={s.n}>{s.label}</option>)}
              </select>
              <select aria-label="細かい開始時刻（任意）" value={r.start} onChange={e => setR({ start: e.target.value, end: e.target.value ? r.end : '' })}>
                <option value="">開始</option>{times.slice(0, -1).map(t => <option key={t}>{t}</option>)}
              </select>
              <select aria-label="細かい終了時刻（任意）" value={r.end} disabled={!r.start} onChange={e => setR({ end: e.target.value })}>
                <option value="">終了</option>{times.filter(t => t > r.start).map(t => <option key={t}>{t}</option>)}
              </select>
              <button type="button" className="btn sm ghost" aria-label="この候補を外す" onClick={() => setRows(rs => rs.filter((_, j) => j !== i))}>×</button>
            </div>
          );
        })}
      </div>
      <button type="button" className="btn sm" style={{ justifySelf: 'start' }} onClick={() => setRows(rs => [...rs, { date: '', slot: 4, start: '', end: '' }])}>＋ 候補を追加</button>
      {legacy > 0 && <p className="muted" style={{ margin: 0, fontSize: 12 }}>時間帯のない以前の形式の候補（{legacy}件）は、そのまま残ります。</p>}
      <div className="err">{err}</div>
      <div className="fa"><button type="button" className="btn ghost" onClick={close}>キャンセル</button><button className="btn primary" disabled={saving}>保存する</button></div>
    </form>
  );
}
