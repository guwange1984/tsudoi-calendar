'use client';
import { useRef, useState } from 'react';
import type { Circle } from '@/lib/types';
import { busyOf, clashes, eventIcon, fmt, hm, iso, myCircles, myStatus, off, optionWhen, optionsOf, parse, tm, votingClosed } from '@/lib/util';
import type { Item } from './Calendar';
import { useApp } from './ctx';
import { EventModal } from './EventParts';
import { PollCard } from './PollParts';
import { PersonalModal } from './Personal';

type Kind = 'ev' | 'vc' | 'poll' | 'mine';
type Row = { key: string; kind: Kind; icon?: string; date: string; start: string | null; end: string | null; title: string; badge?: string; st?: 'yes' | 'maybe' | 'no' | 'wait'; onOpen: () => void };
// 出欠の印は「回答」の画面と同じ記号と色にする
const ST_TAG = { yes: '○ 参加', maybe: '△ 未定', no: '× 不参加', wait: '⏳ キャンセル待ち' } as const;
const KIND_LABEL: Record<Kind, string> = { ev: 'イベント', vc: 'ボイスチャット', poll: '都合を聞く候補', mine: '自分の予定' };
const KIND_ICON: Record<Kind, string> = { ev: '🎬', vc: '🎧', poll: '🗳️', mine: '🔒' };
const WD = ['日', '月', '火', '水', '木', '金', '土'];

/** みんなの予定：月の表に予定の名前を出し、選んだ日の予定をすぐ下に並べる（一覧にも切り替えられる） */
export function CircleMonth({ circle, y, m, onMove }: { circle: Circle; y: number; m: number; onMove: (d: number) => void }) {
  const { data, open } = useApp();
  const [filter, setFilter] = useState<'all' | Kind>('all');
  const [withMine, setWithMine] = useState(false);
  const today = off(0);
  const [sel, setSel] = useState(today);
  const busy = busyOf(data);
  // 表示：カレンダー（予定名入り）か、この月の予定の一覧
  const [view, setView] = useState<'cal' | 'list'>(() => { try { return (localStorage.getItem('tsudoi-evview') as 'cal' | 'list') || 'cal'; } catch { return 'cal'; } });
  const chooseView = (v: 'cal' | 'list') => { setView(v); try { localStorage.setItem('tsudoi-evview', v); } catch { /* なくても動く */ } };
  const dayRef = useRef<HTMLElement>(null);
  const pick = (d: string) => {
    setSel(d);
    // 選んだ日の予定が画面の下に隠れているときは、見えるところまで動かす
    setTimeout(() => {
      const el = dayRef.current; if (!el) return;
      const r = el.getBoundingClientRect();
      if (r.top > window.innerHeight - 160) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 30);
  };

  const rows: Row[] = [];
  for (const e of data.events.filter(x => x.circle_id === circle.id)) {
    const v = myStatus(data, e.id);
    rows.push({
      key: e.id, kind: e.type === 'vc' ? 'vc' : 'ev', icon: eventIcon(e), date: e.date, start: e.start_time, end: e.end_time, title: e.title,
      st: v === 'yes' || v === 'maybe' || v === 'no' || v === 'wait' ? v : undefined,
      onOpen: () => open(<EventModal id={e.id} />),
    });
  }
  for (const p of data.polls.filter(x => x.circle_id === circle.id && x.kind === 'date' && !votingClosed(x))) {
    for (const o of optionsOf(data, p.id)) {
      const w = optionWhen(o);
      rows.push({ key: `${p.id}-${o.id}`, kind: 'poll', date: w.date, start: w.start, end: w.end, title: p.title, onOpen: () => open(<PollCard id={p.id} showCircle inModal />) });
    }
  }
  if (withMine) {
    // 自分だけの予定と、ほかのサークルで「参加」「未定」と答えた予定
    for (const x of data.personal) rows.push({ key: x.id, kind: 'mine', date: x.date, start: x.start_time, end: x.end_time, title: x.title, badge: '自分だけ', onOpen: () => open(<PersonalModal id={x.id} />) });
    const mineCircles = new Set(myCircles(data).map(c => c.id));
    for (const e of data.events.filter(x => x.circle_id !== circle.id && mineCircles.has(x.circle_id))) {
      const v = myStatus(data, e.id);
      if (v !== 'yes' && v !== 'maybe' && v !== 'wait') continue;
      const cn = data.circles.find(c => c.id === e.circle_id)?.name || '';
      rows.push({ key: e.id, kind: 'mine', date: e.date, start: e.start_time, end: e.end_time, title: `${e.title}（${cn}）`, st: v, onOpen: () => open(<EventModal id={e.id} />) });
    }
  }
  const shown = rows.filter(r => filter === 'all' || r.kind === filter || r.kind === 'mine');
  const byDay: Record<string, Row[]> = {};
  for (const r of shown) (byDay[r.date] = byDay[r.date] || []).push(r);

  const first = new Date(y, m, 1);
  const lead = first.getDay();
  const days = new Date(y, m + 1, 0).getDate();
  const cells: (string | null)[] = [...Array(lead).fill(null), ...Array.from({ length: days }, (_, i) => iso(new Date(y, m, i + 1)))];
  while (cells.length % 7) cells.push(null);
  const list = byDay[sel] || [];

  const sortRows = (l: Row[]) => [...l].sort((a, b) => (a.start || '99').localeCompare(b.start || '99'));
  const rowEl = (r: Row) => {
    const cl = r.kind !== 'mine' && r.kind !== 'poll' ? clashes({ date: r.date, start: r.start, end: r.end }, busy, r.key) : [];
    return (
      <button key={r.key} type="button" className={`day-row k-${r.kind}`} onClick={r.onOpen}>
        <span className="ic" aria-hidden>{r.icon || KIND_ICON[r.kind]}</span>
        <span className="tx"><b>{r.title}</b><small>{r.start ? tm(r.start, r.end) : '時間未定'}{cl.length > 0 && <span className="clash-mark">・自分の予定と重なる</span>}</small></span>
        {r.st ? <span className={`kind-tag rsvp-tag st ${r.st}`}>{ST_TAG[r.st]}</span>
          : (r.kind === 'ev' || r.kind === 'vc') ? <span className="kind-tag rsvp-tag none">未回答</span>
          : <span className={`kind-tag k-${r.kind}`}>{r.badge || KIND_LABEL[r.kind]}</span>}
        <span className="chev" aria-hidden>›</span>
      </button>
    );
  };
  const monthDays = cells.filter((d): d is string => !!d && !!byDay[d]?.length);

  return (
    <div className="ev-month">
      <div className="seg ev-view" role="radiogroup" aria-label="表示">
        <label><input type="radio" name="evv" checked={view === 'cal'} onChange={() => chooseView('cal')} /><span>📅 カレンダー</span></label>
        <label><input type="radio" name="evv" checked={view === 'list'} onChange={() => chooseView('list')} /><span>📋 一覧</span></label>
      </div>
      <section className={`panel dotcal ${view === 'list' ? 'as-list' : ''}`}>
        <div className="dc-nav">
          <button type="button" className="btn" aria-label="前の月" onClick={() => onMove(-1)}>‹</button>
          <h2>{y}年{m + 1}月</h2>
          <button type="button" className="btn" aria-label="次の月" onClick={() => onMove(1)}>›</button>
        </div>
        {view === 'cal' && (
          <div className="dc-grid" role="grid">
            {WD.map((w, i) => <div key={w} className={`dc-wd d${i}`}>{w}</div>)}
            {cells.map((d, i) => {
              if (!d) return <div key={`x${i}`} />;
              const evs = sortRows(byDay[d] || []);
              // 同じ「都合を聞く」の候補は1つにまとめる
              const seen = new Set<string>();
              const uniq = evs.filter(r => { const k = r.kind === 'poll' ? `p:${r.title}` : r.key; if (seen.has(k)) return false; seen.add(k); return true; });
              return (
                <button key={d} type="button" className={`dc-day d${i % 7} ${d === today ? 'today' : ''} ${d === sel ? 'sel' : ''} ${d < today ? 'past' : ''}`} onClick={() => pick(d)} aria-pressed={d === sel} aria-label={`${fmt(d)}${uniq.length ? `（${uniq.map(r => r.title).join('、')}）` : ''}`}>
                  <span className="n">{parse(d).getDate()}</span>
                  <span className="dc-evs" aria-hidden>
                    {uniq.slice(0, 2).map(r => <span key={r.key} className={`dc-ev k-${r.kind}`}>{r.title}</span>)}
                    {uniq.length > 2 && <span className="dc-more">＋{uniq.length - 2}</span>}
                  </span>
                </button>
              );
            })}
          </div>
        )}
        {view === 'list' && (
          <div className="mon-list">
            {monthDays.length === 0 && <p className="muted" style={{ margin: 0 }}>この月の予定はありません。</p>}
            {monthDays.map(d => (
              <div key={d} className={`mon-day ${d < today ? 'past' : ''} ${d === today ? 'today' : ''}`}>
                <h3>{fmt(d)}{d === today && <span className="st yes">今日</span>}</h3>
                {sortRows(byDay[d]).map(rowEl)}
              </div>
            ))}
          </div>
        )}
      </section>

      {view === 'cal' && (
        <section className="panel daylist" ref={dayRef}>
          <h3>📅 {fmt(sel)} の予定</h3>
          {list.length === 0 && <p className="muted" style={{ margin: 0 }}>この日の予定はありません。</p>}
          {sortRows(list).map(rowEl)}
        </section>
      )}

      <details className="panel ev-filter">
        <summary>表示の切り替え（種類で絞る・自分の予定を重ねる）{(filter !== 'all' || withMine) && <span className="st yes">切り替え中</span>}</summary>
        <div className="dc-legend">
          <span><i className="k-ev" />イベント</span><span><i className="k-vc" />ボイスチャット</span><span><i className="k-poll" />都合を聞く候補</span>
          {withMine && <span><i className="k-mine" />自分の予定</span>}
        </div>
        <div className="chips" role="radiogroup" aria-label="種類で絞る">
          {(['all', 'ev', 'vc', 'poll'] as const).map(k => (
            <button key={k} type="button" role="radio" aria-checked={filter === k} className={`chip2 ${filter === k ? 'on' : ''}`} onClick={() => setFilter(k)}>
              {k === 'all' ? 'すべて' : k === 'poll' ? '都合を聞く' : KIND_LABEL[k]}
            </button>
          ))}
        </div>
        <label className="switch"><span>自分の予定を重ねる</span><input type="checkbox" checked={withMine} onChange={e => setWithMine(e.target.checked)} /><i aria-hidden /></label>
      </details>
    </div>
  );
}

/* ---------- 自分の予定：リスト・週 ---------- */
export function MyList({ items, mode }: { items: Item[]; mode: 'list' | 'week' }) {
  const [wk, setWk] = useState(0);
  const today = off(0);
  const ws = (() => { const x = parse(today); x.setDate(x.getDate() - x.getDay() + wk * 7); return x; })();
  const sorted = [...items].sort((a, b) => (a.date + (a.start || '')).localeCompare(b.date + (b.start || '')));
  const row = (i: Item, showDate: boolean) => (
    <button key={i.key} type="button" className={`my-row ${i.cls}`} onClick={i.onOpen} style={i.style}>
      <span className="when">{showDate && <small>{fmt(i.date).replace(/^\d+月/, m => m)}</small>}<b>{i.start ? hm(i.start) : '終日'}</b></span>
      <span className="what"><b>{i.title}</b><small><i className="dot" />{i.sub}</small>{i.clash && i.clash.length > 0 && <span className="clash-tag">重なっています</span>}</span>
      <span className="sts">{i.status}</span>
    </button>
  );
  if (mode === 'week') {
    const days = Array.from({ length: 7 }, (_, k) => { const x = new Date(ws); x.setDate(ws.getDate() + k); return iso(x); });
    return (
      <div className="my-week">
        <div className="calnav">
          <button type="button" className="btn" aria-label="前の週" onClick={() => setWk(w => w - 1)}>‹</button>
          <h2>{fmt(days[0])} 〜 {fmt(days[6])}</h2>
          <button type="button" className="btn" aria-label="次の週" onClick={() => setWk(w => w + 1)}>›</button>
          <button type="button" className="btn ghost" onClick={() => setWk(0)}>今週</button>
        </div>
        {days.map(d => {
          const list = sorted.filter(i => i.date === d);
          return (
            <section key={d} className={`my-day ${d === today ? 'today' : ''}`}>
              <h3>{fmt(d)}{d === today && <span className="st yes">今日</span>}</h3>
              {list.length ? list.map(i => row(i, false)) : <p className="muted empty">予定なし</p>}
            </section>
          );
        })}
      </div>
    );
  }
  // リスト：今日・明日・今週・来週以降（60日先まで）
  const tm1 = off(1), endWeek = (() => { const x = parse(today); x.setDate(x.getDate() + (7 - x.getDay()) % 7); return iso(x); })(), horizon = off(60);
  const groups: [string, Item[]][] = [
    ['今日', sorted.filter(i => i.date === today)],
    ['明日', sorted.filter(i => i.date === tm1)],
    ['今週', sorted.filter(i => i.date > tm1 && i.date <= endWeek)],
    ['来週以降', sorted.filter(i => i.date > endWeek && i.date > tm1 && i.date <= horizon)],
  ];
  const any = groups.some(([, l]) => l.length);
  return (
    <div className="my-list">
      {!any && <p className="muted empty">これからの予定はまだありません。「＋ 自分の予定」や、サークルの予定に「参加」と答えると、ここに並びます。</p>}
      {groups.filter(([, l]) => l.length).map(([h, l]) => (
        <section key={h} className="my-group">
          <h3><i className="bar" />{h}</h3>
          {l.map(i => row(i, h !== '今日' && h !== '明日'))}
        </section>
      ))}
    </div>
  );
}
