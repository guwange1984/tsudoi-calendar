'use client';
import { PollDesc, PollInfoForm } from './PollInfo';
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase/client';
import type { EventRow, Poll } from '@/lib/types';
import {
  SLOTS, audienceText, audienceUsers, busyOf, canManage, circleVar, errMsg, firstName, fmt, hm, iso, mins, myCircles,
  myDraft, nameOf, optionWhen, optionsOf, parse, pollAnswersAt, responsesOf, votingClosed,
} from '@/lib/util';
import { ArmButton, useApp } from './ctx';
import { EventModal } from './EventParts';
import { AnswerStatus, CandidatesForm, PollAudienceForm, SlotDetail } from './PollDate';

type Key = string; // 'poll:<id>' | 'event:<id>'
type Cell = { date: string; slot: number };
const ck = (c: Cell) => `${c.date}|${c.slot}`;
const MARK = { o: '○', t: '△', x: '×' } as const;

function addDays(d: string, n: number) { const x = parse(d); x.setDate(x.getDate() + n); return iso(x); }
function weekStart(d: string) { const x = parse(d); x.setDate(x.getDate() - x.getDay()); return iso(x); }

/**
 * 予定がカレンダーのどのマスに入るか。時刻が重なる時間帯すべてに入れる（13–18時なら13–15と16–18）。
 * 深夜（0〜6時）は前の日の夜に置く。終日は []
 */
function eventCells(e: { date: string; start_time: string | null; end_time: string | null }): Cell[] {
  if (!e.start_time) return [];
  const s = mins(e.start_time);
  const en = e.end_time ? mins(e.end_time) : s + 60;
  const out: Cell[] = [];
  for (const sl of SLOTS) {
    if (sl.n === 6) { if (s < 360) out.push({ date: addDays(e.date, -1), slot: 6 }); continue; }
    const ss = mins(sl.start), se = sl.end === '24:00' ? 1440 : mins(sl.end);
    if (s < se && en > ss) out.push({ date: e.date, slot: sl.n });
  }
  return out.length ? out : [{ date: e.date, slot: 0 }];
}
// 時間帯はすき間なく6つ（深夜は前の日の夜の続き）。どの時間帯にも入らない予定はなくなったので「時間帯の外」の行は出さない
const ROWS = [{ n: 0, label: '時刻なし', short: '他' }, ...SLOTS.map(s => ({ n: s.n, label: s.label, short: s.short }))];

export default function WeekBoard({ circleId, embedded }: { circleId?: string; embedded?: boolean } = {}) {
  const { data, reload, toast, open } = useApp();
  const mine = new Set(myCircles(data).map(c => c.id));
  const today = iso(new Date());
  // サークルの中で開いたときも、ほかのサークルの日程調整・予定を重ねられるように全部並べる（そのサークルのものを先に）
  const inScope = (cid: string) => mine.has(cid);
  const first = (cid: string) => (circleId && cid === circleId ? 0 : 1);
  const polls = data.polls.filter(p => inScope(p.circle_id) && p.kind === 'date' && !p.decided_option_id && optionsOf(data, p.id).some(o => o.slot))
    .sort((a, b) => first(a.circle_id) - first(b.circle_id));
  const events = data.events.filter(e => inScope(e.circle_id) && e.date >= addDays(today, -1))
    .sort((a, b) => first(a.circle_id) - first(b.circle_id) || (a.date + (a.start_time || '')).localeCompare(b.date + (b.start_time || '')));
  const mainKeyInit = () => (polls[0] ? `poll:${polls[0].id}` : null);
  const [mainKey, setMainKey] = useState<Key | null>(mainKeyInit);
  // 自分が作った日程調整・予定は、はじめから「重ねる」にしておく（あとから作ったものも足す）
  const mineKeys = [
    ...polls.filter(p => p.created_by === data.meId).map(p => `poll:${p.id}`),
    ...events.filter(e => e.created_by === data.meId).map(e => `event:${e.id}`),
  ];
  const [subs, setSubs] = useState<Key[]>(() => mineKeys.filter(k => k !== mainKeyInit()));
  const seen = useRef(new Set(mineKeys));
  useEffect(() => {
    const fresh = mineKeys.filter(k => !seen.current.has(k));
    if (!fresh.length) return;
    fresh.forEach(k => seen.current.add(k));
    setSubs(s => [...s, ...fresh.filter(k => k !== mainKey && !s.includes(k))]);
  }); // eslint-disable-line react-hooks/exhaustive-deps
  const [start, setStart] = useState(() => {
    const first = polls[0] && optionsOf(data, polls[0].id).find(o => o.slot && o.date! >= today);
    return weekStart(first?.date || today);
  });
  const [sel, setSel] = useState<Cell | null>(null);

  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  const mainPoll = mainKey?.startsWith('poll:') ? data.polls.find(p => p.id === mainKey.slice(5)) : undefined;
  const mainEvent = mainKey?.startsWith('event:') ? data.events.find(e => e.id === mainKey.slice(6)) : undefined;

  /** ある日程調整・予定が占めるマス */
  const cellsOf = (k: Key): Cell[] => {
    if (k.startsWith('poll:')) return optionsOf(data, k.slice(5)).filter(o => o.slot).map(o => ({ date: o.date!, slot: o.slot! }));
    const e = data.events.find(x => x.id === k.slice(6));
    return e ? eventCells(e) : [];
  };
  const mainCells = new Set((mainKey ? cellsOf(mainKey) : []).map(ck));

  // サブ：色・マス・決まった予定の参加者
  const subInfo = subs.map((k, i) => {
    const isPoll = k.startsWith('poll:');
    const p = isPoll ? data.polls.find(x => x.id === k.slice(5)) : undefined;
    const e = !isPoll ? data.events.find(x => x.id === k.slice(6)) : undefined;
    const attendees = e ? responsesOf(data, e.id).filter(r => r.status === 'yes').map(r => r.user_id) : [];
    return { k, title: p?.title || e?.title || '', color: `var(--c${(i + 2) % 6})`, cells: new Set(cellsOf(k).map(ck)), isPoll, attendees };
  });

  // 自分の予定（個人の予定と、参加と答えた予定）
  const busy = useMemo(() => {
    const byCell: Record<string, { title: string; time: string }[]> = {};
    const allDay: Record<string, string[]> = {};
    for (const b of busyOf(data)) {
      if (!b.start) { (allDay[b.date] = allDay[b.date] || []).push(b.title); continue; }
      for (const c of eventCells({ date: b.date, start_time: b.start, end_time: b.end })) {
        (byCell[ck(c)] = byCell[ck(c)] || []).push({ title: b.title, time: hm(b.start) });
      }
    }
    return { byCell, allDay };
  }, [data]);

  const toggleSub = (k: Key) => setSubs(s => (s.includes(k) ? s.filter(x => x !== k) : [...s, k]));
  function chooseMain(k: Key) {
    setMainKey(k);
    setSubs(s => s.filter(x => x !== k));
    setSel(null);
    const first = [...cellsOf(k)].sort((a, b) => a.date.localeCompare(b.date)).find(c => c.date >= today) || cellsOf(k)[0];
    if (first) setStart(weekStart(first.date));
    // スマホでは一覧が下にあるので、選んだらメインの欄まで戻る
    if (window.matchMedia('(max-width: 900px)').matches) {
      setTimeout(() => document.getElementById('wb-mainpanel')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
    }
  }

  async function addCandidate(p: Poll, c: Cell) {
    const pos = optionsOf(data, p.id).length;
    const { error } = await supabase().from('poll_options').insert({ poll_id: p.id, position: pos, date: c.date, slot: c.slot });
    if (error) return toast(errMsg(error));
    await reload();
    toast('この枠を候補に足しました');
  }
  async function decide(p: Poll, optionId: string) {
    const { error } = await supabase().rpc('decide_poll', { p_poll: p.id, p_option: optionId });
    if (error) return toast(errMsg(error));
    const o = data.options.find(x => x.id === optionId)!;
    await reload();
    toast(`${optionWhen(o).label}に決定し、カレンダーに追加しました`);
    setMainKey(null);
    setSel(null);
  }

  const circleOf = (id: string) => data.circles.find(c => c.id === id)!;
  const eventIcon = (e: EventRow) => (e.type === 'vc' ? '🎧' : '📍');

  return (
    <>
      {!embedded && (
        <section className="headrow">
          <div><h1>カレンダーで重ねて見る</h1><p className="muted">「みんなの都合を聞く」を1週間のカレンダーの上で進めます。ほかの予定を重ねて、かぶりも確かめられます。</p></div>
        </section>
      )}
      <div className="wb">
        <div className="wb-side">
          <section className="panel wb-panel wb-listpanel" id="wb-listpanel">
            <div className="wb-band" style={{ ['--bd' as string]: 'var(--c2)' }}>① イベント一覧<small>名前を押すとメインに、「重ねる」でサブとして表示</small></div>
            <div className="wb-list">
              <div className="cap">都合を聞いているもの</div>
              {polls.length ? polls.map(p => {
                const k = `poll:${p.id}`;
                const c = circleOf(p.circle_id);
                return (
                  <div key={k} className={`wb-item ${mainKey === k ? 'on' : ''}`}>
                    <button className="wb-name" onClick={() => chooseMain(k)} aria-pressed={mainKey === k}>
                      <span className="sw" style={circleVar(c.color)} /><span>{p.title}<small>{c.name}{!p.audience_all ? '・🔒' : ''}{votingClosed(p) ? '・締め切り' : ''}</small></span>
                    </button>
                    {mainKey !== k && <label className="check wb-sub"><input type="checkbox" checked={subs.includes(k)} onChange={() => toggleSub(k)} />重ねる</label>}
                  </div>
                );
              }) : <div className="empty">「都合を聞く」はまだありません。</div>}
              <div className="cap" style={{ marginTop: 8 }}>決まった予定</div>
              {events.length ? events.slice(0, 30).map(e => {
                const k = `event:${e.id}`;
                const c = circleOf(e.circle_id);
                return (
                  <div key={k} className={`wb-item ${mainKey === k ? 'on' : ''}`}>
                    <button className="wb-name" onClick={() => chooseMain(k)} aria-pressed={mainKey === k}>
                      <span className="sw" style={circleVar(c.color)} /><span>{eventIcon(e)} {e.title}<small>{fmt(e.date)} {hm(e.start_time)}・{c.name}{!e.audience_all ? '・🔒' : ''}</small></span>
                    </button>
                    {mainKey !== k && <label className="check wb-sub"><input type="checkbox" checked={subs.includes(k)} onChange={() => toggleSub(k)} />重ねる</label>}
                  </div>
                );
              }) : <div className="empty">これからの予定はありません。</div>}
            </div>
          </section>

          <section className="panel wb-panel" id="wb-mainpanel">
            <div className="wb-band" style={{ ['--bd' as string]: 'var(--accent)' }}>② 編集中のイベント（メイン）<small>回答の状況と、主催者の操作</small></div>
            <a className="wb-jump" href="#wb-listpanel">別のイベントを選ぶ・重ねる（① イベント一覧へ）↓</a>
            {mainPoll ? (
              <div style={{ display: 'grid', gap: 10 }}>
                <div><b className="wb-title">{mainPoll.title}</b><PollDesc text={mainPoll.description} /><div className="audline">{circleOf(mainPoll.circle_id).name}・見せる相手：<b>{audienceText(data, 'poll', mainPoll)}</b>（{audienceUsers(data, 'poll', mainPoll).length}人）</div></div>
                <div className="wb-cands" aria-label="候補へ移動">
                  {optionsOf(data, mainPoll.id).filter(o => o.slot).map(o => {
                    const on = !!sel && sel.date === o.date && sel.slot === o.slot;
                    return (
                      <button key={o.id} type="button" className={`btn ${on ? 'on' : ''}`}
                        onClick={() => { setStart(weekStart(o.date!)); setSel({ date: o.date!, slot: o.slot! }); }}>
                        {optionWhen(o).label}
                      </button>
                    );
                  })}
                </div>
                <AnswerStatus p={mainPoll} />
                {canManage(data, mainPoll) && !votingClosed(mainPoll) && (
                  <div className="row">
                    <button className="btn sm" onClick={() => open(<PollInfoForm pollId={mainPoll.id} />)}>概要を直す</button>
                    <button className="btn sm" onClick={() => open(<PollAudienceForm pollId={mainPoll.id} />)}>だれに聞くかを変える</button>
                    <button className="btn sm" onClick={() => open(<CandidatesForm pollId={mainPoll.id} />)}>候補を直す</button>
                  </div>
                )}
                <p className="muted" style={{ margin: 0, fontSize: 12 }}>候補を押すとその週へ移ります。カレンダーの太枠が候補で、マスを押すと下に詳細が開きます。</p>
              </div>
            ) : mainEvent ? (
              <div style={{ display: 'grid', gap: 8 }}>
                <div><b className="wb-title">{eventIcon(mainEvent)} {mainEvent.title}</b><div className="audline">{fmt(mainEvent.date)} {hm(mainEvent.start_time)}{mainEvent.end_time ? `–${hm(mainEvent.end_time)}` : ''}・{circleOf(mainEvent.circle_id).name}</div></div>
                <div className="audline">参加予定：<b>{responsesOf(data, mainEvent.id).filter(r => r.status === 'yes').map(r => nameOf(data, r.user_id)).join('、') || 'まだいません'}</b></div>
                <div className="row"><button className="btn sm" onClick={() => open(<EventModal id={mainEvent.id} />)}>予定の詳細を開く</button></div>
              </div>
            ) : <div className="empty">一覧から「都合を聞く」か予定を選んでください。</div>}
          </section>
        </div>

        <div className="wb-main">
          <section className="panel wb-panel">
            <div className="wb-band" style={{ ['--bd' as string]: 'var(--c1)' }}>③ カレンダー<small>あなたの予定と、メインの「都合を聞く」での回答が入ります</small></div>
            <div className="calnav">
              <button className="btn sm" onClick={() => setStart(addDays(start, -7))} aria-label="前の週">‹ 前の週</button>
              <h2 style={{ minWidth: 0, fontSize: 16 }}>{fmt(days[0])} 〜 {fmt(days[6])}</h2>
              <button className="btn sm" onClick={() => setStart(addDays(start, 7))} aria-label="次の週">次の週 ›</button>
              <button className="btn sm ghost" onClick={() => setStart(weekStart(today))}>今週</button>
            </div>
            <div className="legend">
              <span><i style={{ boxShadow: 'inset 0 0 0 2px var(--accent)' }} />メインの候補・予定</span>
              {subInfo.map(s => <span key={s.k}><i style={{ background: s.color }} />{s.title}</span>)}
              <span><i style={{ background: 'var(--surface-2)' }} />あなたの予定</span>
              <span>⚠ 重なり</span>
            </div>
            <div className="wb-scroll">
              <div className="wb-grid">
                <div className="wb-corner" />
                {days.map(d => (
                  <div key={d} className={`wb-day ${d === today ? 'today' : ''} d${parse(d).getDay()}`}>
                    <span className="wfull">{fmt(d)}</span><span className="wshort">{parse(d).getDate()}<br />{fmt(d).slice(-3)}</span>
                    {busy.allDay[d] && <small title={busy.allDay[d].join('、')}>終日：{busy.allDay[d].join('、')}</small>}
                  </div>
                ))}
                {ROWS.filter(r => r.n !== 0).map(r => renderRow(r.n, r.label, r.short))}
              </div>
            </div>
          </section>

          <section className="panel wb-panel">
            <div className="wb-band" style={{ ['--bd' as string]: 'var(--c4)' }}>④ 選んだ枠の詳細<small>回答・見せる相手・決定</small></div>
            {renderDetail()}
          </section>
        </div>
      </div>
    </>
  );

  function renderRow(slot: number, label: string, short: string) {
    return (
      <Fragment key={slot}>
        <div className={`wb-slot ${slot === 0 ? 'out' : ''}`}><span className="wfull">{label}</span><span className="wshort">{short}</span></div>
        {days.map(d => {
          const c = { date: d, slot };
          const key = ck(c);
          const isMain = mainCells.has(key);
          const subsHere = subInfo.filter(s => s.cells.has(key));
          const overlap = isMain && subsHere.length > 0;
          const mainOpt = mainPoll && optionsOf(data, mainPoll.id).find(o => o.date === d && o.slot === slot);
          // メインの日程調整での回答（名前つき）と、まだ答えていない自分の下書き
          const avail = mainPoll ? pollAnswersAt(data, mainPoll.id, d, slot) : [];
          const draft = mainPoll && mainOpt && !avail.some(x => x.user_id === data.meId) ? myDraft(data, mainPoll.id, d, slot) : undefined;
          const busyHere = busy.byCell[key] || [];
          const atSub = new Set(subsHere.flatMap(s => s.attendees));
          const isSel = sel && ck(sel) === key;
          return (
            <button key={key} className={`wb-cell ${slot === 0 ? 'out' : ''} ${isMain ? 'main' : ''} ${isSel ? 'sel' : ''}`} onClick={() => setSel(c)} aria-label={`${fmt(d)} ${label}`}>
              {overlap && <span className="wb-warn">⚠重なり</span>}
              {mainOpt?.start_time && <span className="wb-fine">{hm(mainOpt.start_time)}{mainOpt.end_time ? `–${hm(mainOpt.end_time)}` : ''}</span>}
              {mainEvent && isMain && <span className="wb-tag" style={{ ['--tc' as string]: 'var(--accent)' }}>{slot === 0 ? `${hm(mainEvent.start_time)} ` : ''}{mainEvent.title}</span>}
              {subsHere.map(s => <span key={s.k} className="wb-tag" style={{ ['--tc' as string]: s.color }}>{s.isPoll ? '候補：' : ''}{s.title}</span>)}
              {busyHere.map((b, i) => <span key={i} className="wb-busy" title={`${b.time} ${b.title}`}>{slot === 0 ? `${b.time} ` : ''}{b.title}</span>)}
              {draft && <span className="wb-av draft" title="ほかの「都合を聞く」での回答（あなただけに見える下書き）"><span className="wfull">下書き</span><span className="wshort">下</span>{MARK[draft]}</span>}
              {avail.map(a => (
                <span key={a.user_id} className={`wb-av v${a.value}`}>
                  {atSub.has(a.user_id) && '⚠'}<span className="wfull">{a.user_id === data.meId ? 'あなた' : firstName(nameOf(data, a.user_id))}</span><span className="wshort">{(a.user_id === data.meId ? 'あなた' : nameOf(data, a.user_id)).slice(0, 1)}</span>{MARK[a.value]}
                </span>
              ))}
            </button>
          );
        })}
      </Fragment>
    );
  }

  function renderDetail() {
    if (!sel) return <div className="empty">カレンダーのマスを押すと、ここに詳しく出ます。</div>;
    const key = ck(sel);
    const slotLabel = ROWS.find(s => s.n === sel.slot)!.label;
    const mainOpt = mainPoll && optionsOf(data, mainPoll.id).find(o => o.date === sel.date && o.slot === sel.slot);
    const subsHere = subInfo.filter(s => s.cells.has(key));
    if (mainPoll && mainOpt) {
      return (
        <div style={{ display: 'grid', gap: 12 }}>
          {subsHere.length > 0 && <div className="warn">⚠ {subsHere.map(s => s.title).join('、')}と重なっています。</div>}
          <SlotDetail key={mainOpt.id} pollId={mainPoll.id} optionId={mainOpt.id} />
          {canManage(data, mainPoll) && !mainPoll.decided_option_id && (
            <div className="mf"><span className="muted">主催者の操作</span><ArmButton className="btn primary sm" armedLabel="もう一度押すと決定" onConfirm={() => decide(mainPoll, mainOpt.id)}>この枠に決定</ArmButton></div>
          )}
        </div>
      );
    }
    const avail = mainPoll ? pollAnswersAt(data, mainPoll.id, sel.date, sel.slot) : [];
    return (
      <div style={{ display: 'grid', gap: 10 }}>
        <div><b className="wb-title">{fmt(sel.date)} {slotLabel}</b></div>
        {subsHere.length > 0 && <div className="audline">重ねている予定：<b>{subsHere.map(s => s.title).join('、')}</b></div>}
        {(busy.byCell[key] || []).length > 0 && <div className="audline">あなたの予定：<b>{busy.byCell[key].map(b => `${b.time} ${b.title}`).join('、')}</b></div>}
        <div className="audline">「{mainPoll?.title || 'メイン'}」での回答：<b>{avail.length ? avail.map(a => `${a.user_id === data.meId ? 'あなた' : nameOf(data, a.user_id)}${MARK[a.value]}`).join('、') : 'なし'}</b></div>
        {sel.slot === 0 && <p className="muted" style={{ margin: 0, fontSize: 13 }}>時刻の決まっていない予定です。</p>}
        {mainPoll && canManage(data, mainPoll) && !votingClosed(mainPoll) && sel.slot > 0 && (
          <div className="row"><button className="btn sm" onClick={() => addCandidate(mainPoll, sel)}>この枠を「{mainPoll.title}」の候補に足す</button></div>
        )}
        {!mainPoll && <p className="muted" style={{ margin: 0, fontSize: 13 }}>一覧で「都合を聞く」をメインにすると、ここで回答や決定ができます。</p>}
        {mainPoll && !mainOpt && <p className="muted" style={{ margin: 0, fontSize: 13 }}>このマスは「{mainPoll.title}」の候補ではありません。</p>}
      </div>
    );
  }
}
