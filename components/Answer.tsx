'use client';
import { useEffect, useMemo, useState } from 'react';
import { supabase } from '@/lib/supabase/client';
import type { PollOption } from '@/lib/types';
import {
  answerState, audienceUsers, busyOf, circleVar, clashes, errMsg, fmt, fmtDT, hm, myAnswerHere, myDraft, nameOf, optionWhen, optionsOf, votingClosed,
} from '@/lib/util';
import { useApp } from './ctx';
import { AnswerMatrix, AnswerStatus } from './PollDate';
import { notifyTour } from './Shell';

type Val = 'o' | 't' | 'x';
const BTN: { v: Val; mark: string; label: string }[] = [
  { v: 'o', mark: '○', label: '行ける' },
  { v: 't', mark: '△', label: 'たぶん' },
  { v: 'x', mark: '×', label: '無理' },
];
/** 同じ日・同じ時間帯の候補は、答えも同じ（時間帯ごとに保存しているため） */
const keyOf = (o: PollOption) => (o.slot ? `${o.date}|${o.slot}` : o.id);

/** みんなの都合を聞く：答える画面（候補ごとに大きな○△×、最後に「回答を送る」） */
export function AnswerScreen({ pollId, onDone }: { pollId: string; onDone?: () => void }) {
  const { data, reload, toast, close, setCloseGuard, tour, open } = useApp();
  const p = data.polls.find(x => x.id === pollId);
  const opts = p ? optionsOf(data, p.id) : [];
  const busyList = busyOf(data);

  // いま保存されている自分の答え
  const saved = useMemo(() => {
    const m: Record<string, Val | undefined> = {};
    for (const o of opts) {
      m[keyOf(o)] = o.slot
        ? myAnswerHere(data, pollId, o.date!, o.slot)
        : (data.votes.find(v => v.option_id === o.id && v.user_id === data.meId)?.value as Val | undefined);
    }
    return m;
  }, [data, pollId]); // eslint-disable-line react-hooks/exhaustive-deps
  const [picked, setPicked] = useState<Record<string, Val | null>>({});
  const [sending, setSending] = useState(false);
  const [showOthers, setShowOthers] = useState(false);
  const [ask, setAsk] = useState(false);
  const dirty = Object.keys(picked).filter(k => (picked[k] ?? undefined) !== saved[k]).length;

  // 送っていない回答があるときは、閉じる前に確かめる（×・画面の外・Escキー・ページを閉じる）
  useEffect(() => {
    if (!dirty) { setCloseGuard(null); return; }
    setCloseGuard(() => { setAsk(true); return false; });
    const onLeave = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', onLeave);
    return () => window.removeEventListener('beforeunload', onLeave);
  }, [dirty, setCloseGuard]);
  useEffect(() => () => setCloseGuard(null), [setCloseGuard]);
  useEffect(() => {
    if (!p || votingClosed(p)) return;
    tour('answer', [
      { sel: '.ans-card .ans-btns', text: '候補ごとに「○ 行ける」「△ たぶん」「× 無理」を選びます。' },
      { sel: '.ans-send .btn', text: '選び終わったら「回答を送る」を押します。押すまでは保存されません。' },
    ]);
  }, [tour]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!p) return <p className="muted">この「都合を聞く」は削除されたか、見られなくなりました。</p>;
  const closed = votingClosed(p);
  const c = data.circles.find(x => x.id === p.circle_id)!;
  const people = audienceUsers(data, 'poll', p);
  const doneCount = people.filter(u => answerState(data, p, u).state === 'done').length;
  const now = (o: PollOption): Val | null | undefined => (keyOf(o) in picked ? picked[keyOf(o)] : saved[keyOf(o)]);
  const keys = [...new Set(opts.map(keyOf))];
  const changed = keys.filter(k => k in picked && (picked[k] ?? undefined) !== saved[k]);
  const unanswered = keys.filter(k => !(k in picked ? picked[k] : saved[k])).length;

  function pick(o: PollOption, v: Val) {
    if (closed) return;
    setPicked(s => ({ ...s, [keyOf(o)]: now(o) === v ? null : v }));
  }
  function useDrafts() {
    const next: Record<string, Val | null> = { ...picked };
    for (const o of opts) {
      if (!o.slot || now(o)) continue;
      const d = myDraft(data, p!.id, o.date!, o.slot);
      if (d) next[keyOf(o)] = d;
    }
    setPicked(next);
  }
  const draftable = opts.some(o => o.slot && !now(o) && myDraft(data, p.id, o.date!, o.slot));

  async function send() {
    if (sending) return;
    if (!changed.length) { (onDone || close)(); return; }
    setSending(true);
    const sb = supabase();
    let error = null;
    for (const k of changed) {
      const o = opts.find(x => keyOf(x) === k)!;
      const v = picked[k] || null;
      ({ error } = o.slot
        ? await sb.rpc('set_availability', { p_poll: p!.id, p_date: o.date, p_slot: o.slot, p_value: v })
        : await sb.rpc('vote_date', { p_option: o.id, p_value: v }));
      if (error) break;
    }
    setSending(false);
    if (error) return toast(errMsg(error));
    await reload();
    setPicked({});
    notifyTour(data.prefs.push_enabled, tour, open);
    toast(unanswered ? `回答を送りました（まだ答えていない候補が${unanswered}つあります）` : '回答を送りました。ありがとうございます！');
    (onDone || close)();
  }

  return (
    <div className="ans">
      <section className="ans-head">
        <span className="badge fill" style={circleVar(c.color)}>{c.name}</span>
        <h2>📅 {p.title}</h2>
        <div className="muted ans-meta">主催：{nameOf(data, p.created_by)}{p.deadline ? `・締め切り ${fmtDT(new Date(p.deadline))}` : ''}</div>
        {p.description && <p className="ans-desc">{p.description}</p>}
        <div className="ans-prog">
          <span><b>{doneCount}/{people.length}</b> 人が回答済み</span>
          <span className="bar"><i style={{ width: `${people.length ? (doneCount / people.length) * 100 : 0}%` }} /></span>
        </div>
      </section>

      {closed && <div className="note">この「都合を聞く」は締め切られました。回答は変えられません。</div>}
      {draftable && !closed && (
        <div className="note ans-draft">点線の印は、ほかの「都合を聞く」で答えた同じ時間の内容（下書き）です。<button className="btn sm" onClick={useDrafts}>下書きをまとめて使う</button></div>
      )}

      <div className="ans-list">
        {opts.map(o => {
          const w = optionWhen(o);
          const cur = now(o);
          const draft = o.slot && !cur ? myDraft(data, p.id, o.date!, o.slot) : undefined;
          const cl = clashes({ date: w.date, start: w.start, end: w.end }, busyList);
          return (
            <section key={o.id} className={`ans-card ${cur ? 'done' : ''}`}>
              <div className="ans-when"><b>📅 {fmt(w.date)}</b><span>{o.start_time ? `${hm(o.start_time)}${o.end_time ? `〜${hm(o.end_time)}` : '〜'}` : w.label.replace(/^\S+\s/, '')}</span></div>
              {cl.length > 0 && <div className="ans-warn">⚠ この時間は、あなたの予定{cl.map(b => `「${b.title}」`).join('')}と重なっています</div>}
              <div className="ans-btns" role="group" aria-label={`${fmt(w.date)}の回答`}>
                {BTN.map(b => (
                  <button key={b.v} type="button" disabled={closed}
                    className={`ab ab-${b.v} ${cur === b.v ? 'on' : ''} ${!cur && draft === b.v ? 'draft' : ''}`}
                    aria-pressed={cur === b.v} onClick={() => pick(o, b.v)}>
                    <span className="mk">{b.mark}</span>{b.label}
                  </button>
                ))}
              </div>
            </section>
          );
        })}
      </div>

      <details className="ans-others" open={showOthers} onToggle={e => setShowOthers((e.target as HTMLDetailsElement).open)}>
        <summary>👥 ほかの人の回答を見る</summary>
        {showOthers && <div className="ans-others-in"><AnswerMatrix p={p} /><AnswerStatus p={p} /></div>}
      </details>

      {ask && dirty > 0 && (
        <div className="ans-ask" role="alertdialog" aria-labelledby="ans-ask-t">
          <b id="ans-ask-t">⚠ まだ回答を送っていません</b>
          <span>選んだ○△×（{dirty}つ）は、「回答を送る」を押すまで保存されません。</span>
          <div className="ans-ask-btns">
            <button className="btn primary" disabled={sending} onClick={send}>回答を送る</button>
            <button className="btn" onClick={() => setAsk(false)}>選び直す</button>
            <button className="btn ghost danger" onClick={() => { setCloseGuard(null); close(); }}>送らずに閉じる</button>
          </div>
        </div>
      )}
      {!closed && (
        <div className="ans-send">
          {unanswered > 0 && <small className="muted">まだ答えていない候補：{unanswered}つ（あとで答えてもかまいません）</small>}
          <button className="btn primary lg" disabled={sending} onClick={send}>{sending ? '送っています…' : changed.length ? '回答を送る' : '閉じる'}</button>
        </div>
      )}
    </div>
  );
}
