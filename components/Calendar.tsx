'use client';
import type { CSSProperties, ReactNode } from 'react';
import { WD, fmt, hm, iso, off, tm, type Busy } from '@/lib/util';

export type Item = {
  key: string;
  date: string;
  start: string | null;
  end: string | null;
  title: string;
  cls: 'ev' | 'vc' | 'poll' | 'maybe' | 'mine';
  k?: string;
  full?: boolean;
  style?: CSSProperties;
  sub?: string;
  status?: ReactNode;
  clash?: Busy[];
  onOpen: () => void;
};

export function CalNav({ y, m, onMove }: { y: number; m: number; onMove: (d: number) => void }) {
  return (
    <div className="calnav">
      <button className="btn sm" onClick={() => onMove(-1)} aria-label="前の月">‹</button>
      <h2>{y}年{m + 1}月</h2>
      <button className="btn sm" onClick={() => onMove(1)} aria-label="次の月">›</button>
      <button className="btn sm ghost" onClick={() => onMove(0)}>今日</button>
    </div>
  );
}

function Chip({ it }: { it: Item }) {
  const cl = !!it.clash?.length;
  return (
    <button className={`chip ${it.cls} ${cl ? 'clash' : ''}`} style={it.style}
      onClick={e => { e.stopPropagation(); it.onOpen(); }}
      title={`${it.title}${cl ? '（時間が重なっています）' : ''}${it.full ? '（満員）' : ''}`}>
      {cl && <span className="w" aria-hidden="true">!</span>}
      {it.full && <span className="k full">満</span>}
      {it.k && <span className="k">{it.k}</span>}
      {it.start && <span className="t">{hm(it.start)}</span>}
      <span className="tx">{it.title}</span>
    </button>
  );
}

export function MonthGrid({ y, m, items, onAdd }: { y: number; m: number; items: Item[]; onAdd: (date: string) => void }) {
  const first = new Date(y, m, 1);
  const start = new Date(first); start.setDate(1 - first.getDay());
  const last = new Date(y, m + 1, 0);
  const weeks = Math.ceil((first.getDay() + last.getDate()) / 7);
  const t = off(0);
  const by: Record<string, Item[]> = {};
  items.forEach(it => (by[it.date] = by[it.date] || []).push(it));
  Object.values(by).forEach(a => a.sort((x, z) => (x.start || '00').localeCompare(z.start || '00')));
  const cells = [];
  for (let i = 0; i < weeks * 7; i++) {
    const d = new Date(start); d.setDate(start.getDate() + i);
    const k = iso(d);
    const its = by[k] || [];
    cells.push(
      <div key={k} className={`day d${d.getDay()} ${d.getMonth() !== m ? 'out' : ''} ${k === t ? 'today' : ''}`}
        role="button" tabIndex={0} aria-label={`${fmt(k)}に予定を追加`}
        onClick={() => onAdd(k)} onKeyDown={e => { if (e.key === 'Enter') onAdd(k); }}>
        <span className="dnum">{d.getDate()}</span>
        {its.slice(0, 3).map(it => <Chip key={it.key} it={it} />)}
        {its.length > 3 && <span className="more">ほか{its.length - 3}件</span>}
      </div>,
    );
  }
  return (
    <div className="cal">
      <div className="dow">{WD.map(w => <div key={w}>{w}</div>)}</div>
      <div className="grid">{cells}</div>
    </div>
  );
}

export function monthItems(items: Item[], y: number, m: number) {
  const pre = `${y}-${String(m + 1).padStart(2, '0')}`;
  return items.filter(i => i.date.startsWith(pre))
    .sort((a, b) => (a.date + (a.start || '00')).localeCompare(b.date + (b.start || '00')));
}

export function MonthList({ y, m, items, title }: { y: number; m: number; items: Item[]; title: string }) {
  const its = monthItems(items, y, m);
  const nc = its.filter(i => i.cls !== 'poll' && i.clash?.length).length;
  return (
    <section className="list">
      <h3>{title}{nc > 0 && <small>⚠ 時間が重なっている予定 {nc}件</small>}</h3>
      {its.length ? its.map(i => {
        const cl = !!i.clash?.length;
        return (
          <button key={i.key} className="li" onClick={i.onOpen}>
            <span className="dt">{fmt(i.date)}<br />{i.cls === 'poll' ? `候補 ${hm(i.start)}` : tm(i.start, i.end)}</span>
            <span className="ti">
              <span className={`sw ${i.cls}`} style={i.style} />
              <span>
                {i.sub && <><span className="sub">{i.sub}</span><br /></>}
                {i.title}
                {cl && <span className="cwl">⚠ {i.clash!.map(b => b.title).join('、')}と重なっています</span>}
              </span>
            </span>
            <span className="sts">{i.status}{cl && <span className="st clash">重複</span>}</span>
          </button>
        );
      }) : <div className="empty">この月の予定はまだありません。カレンダーの日付を押すと追加できます。</div>}
    </section>
  );
}

export function TimeSelect({ id, label, value, onChange, empty = '指定なし' }:
  { id: string; label: string; value: string; onChange: (v: string) => void; empty?: string }) {
  const TIMES = Array.from({ length: 96 }, (_, i) => `${String(Math.floor(i / 4)).padStart(2, '0')}:${String((i % 4) * 15).padStart(2, '0')}`);
  return (
    <label>{label}
      <select id={id} value={value} onChange={e => onChange(e.target.value)}>
        <option value="">{empty}</option>
        {TIMES.map(t => <option key={t}>{t}</option>)}
        <option value="24:00">24:00</option>
      </select>
    </label>
  );
}
