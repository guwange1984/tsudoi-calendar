'use client';
import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase/client';
import type { Poll, PollOption } from '@/lib/types';
import { answerState, audienceUsers, canManage, errMsg, fmt, hm, nameOf, optionWhen, optionsOf, pollAnswersAt, votingClosed } from '@/lib/util';
import { ArmButton, useApp } from './ctx';
import { AnswerMatrix } from './PollDate';

type Count = { o: number; t: number; x: number };

/** 候補ごとの ○△× の数（この「都合を聞く」での回答だけ。下書きは数えない） */
export function tallyOf(data: ReturnType<typeof useApp>['data'], p: Poll) {
  const people = audienceUsers(data, 'poll', p);
  const votes = data.votes.filter(v => v.poll_id === p.id);
  return optionsOf(data, p.id).map(o => {
    const r: Count = { o: 0, t: 0, x: 0 };
    if (o.slot) pollAnswersAt(data, p.id, o.date!, o.slot, people).forEach(a => { r[a.value as keyof Count]++; });
    else votes.filter(v => v.option_id === o.id).forEach(v => { if (v.value in r) r[v.value as keyof Count]++; });
    return { o, r };
  });
}
/** いちばん集まる候補：○が多い順、同じなら△が多い順 */
export function bestOf(t: { o: PollOption; r: Count }[]) {
  const s = [...t].sort((a, b) => b.r.o - a.r.o || b.r.t - a.r.t);
  return s[0] && (s[0].r.o + s[0].r.t) > 0 ? s[0] : null;
}
const whenText = (o: PollOption) => { const w = optionWhen(o); return `${fmt(w.date)} ${o.start_time ? `${hm(o.start_time)}${o.end_time ? `〜${hm(o.end_time)}` : '〜'}` : w.label.replace(/^\S+\s/, '')}`; };

/** みんなの都合を聞く：回答のようすと決定（作った人・管理者は決定まで） */
export function PollResults({ p, onOverlay }: { p: Poll; onOverlay?: () => void }) {
  const { data, reload, toast, tour } = useApp();
  const [busy, setBusy] = useState(false);
  const [showOthers, setShowOthers] = useState(false);
  const mgr = canManage(data, p);
  const closed = votingClosed(p);
  const tally = tallyOf(data, p);
  const best = bestOf(tally);
  const people = audienceUsers(data, 'poll', p);
  const notYet = people.filter(u => answerState(data, p, u).state === 'none');
  const partial = people.filter(u => answerState(data, p, u).state === 'partial');
  const anyAnswer = tally.some(x => x.r.o + x.r.t + x.r.x > 0);

  useEffect(() => {
    if (mgr && anyAnswer && !p.decided_option_id) tour('decide', [{ sel: '.best-card .dec', text: '回答が集まってきました。決まったら「この日に決定」。もう一度押すと決まり、カレンダーに予定が入ります。' }]);
  }, [tour, anyAnswer]); // eslint-disable-line react-hooks/exhaustive-deps

  async function decide(o: PollOption) {
    if (busy) return;
    setBusy(true);
    const { error } = await supabase().rpc('decide_poll', { p_poll: p.id, p_option: o.id });
    setBusy(false);
    if (error) return toast(errMsg(error));
    await reload();
    toast(`${whenText(o)} に決定し、カレンダーに追加しました`);
  }

  return (
    <div className="results">
      {best ? (
        <section className="best-card">
          <div className="best-h">👑 いちばん集まる日</div>
          <div className="best-when"><b>{whenText(best.o)}</b><span className="st yes">○ {best.r.o}人</span>{best.r.t > 0 && <span className="st maybe">△ {best.r.t}人</span>}</div>
          {mgr && <ArmButton className="btn primary lg dec" armedLabel="もう一度押すと決定" onConfirm={() => decide(best.o)}>この日に決定</ArmButton>}
        </section>
      ) : (
        <section className="best-card empty"><p className="muted" style={{ margin: 0 }}>まだ回答がありません。集まると、いちばん集まる日がここに出ます。</p></section>
      )}

      <AnswerMatrix p={p} best={best?.o.id} />

      {(notYet.length > 0 || partial.length > 0) && (
        <div className="not-yet">
          {notYet.length > 0 && <div>❓ まだ答えていない：{notYet.map(u => nameOf(data, u)).join('、')}</div>}
          {partial.length > 0 && <div>✏️ 途中まで：{partial.map(u => `${nameOf(data, u)}（${answerState(data, p, u).answered}/${answerState(data, p, u).total}）`).join('、')}</div>}
        </div>
      )}

      {mgr && tally.length > 1 && (
        <details className="other-dec" open={showOthers} onToggle={e => setShowOthers((e.target as HTMLDetailsElement).open)}>
          <summary>ほかの候補で決める</summary>
          {showOthers && tally.filter(x => x.o.id !== best?.o.id).map(({ o, r }) => (
            <div key={o.id} className="od-row">
              <span><b>{whenText(o)}</b><small>○{r.o}　△{r.t}　×{r.x}</small></span>
              <ArmButton className="btn sm dec" armedLabel="もう一度押すと決定" onConfirm={() => decide(o)}>この日に決定</ArmButton>
            </div>
          ))}
        </details>
      )}
      {onOverlay && !closed && <button type="button" className="linkish overlay-link" onClick={onOverlay}>📅 カレンダーで重ねて見る（自分の予定・ほかの調整と比べる）</button>}
    </div>
  );
}
