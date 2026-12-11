'use client';
import { useState } from 'react';
import { QUARTERS } from '@/lib/util';

export type Cand = { id?: string; date: string; start: string; end: string };

/** 候補1行：日付・開始・終了（15分刻みで自由に） */
export function CandidateRow({ c, onChange, onRemove, hideDate }: { c: Cand; onChange: (c: Cand) => void; onRemove: () => void; hideDate?: boolean }) {
  const ends = [...QUARTERS.filter(t => t > c.start), '24:00'];
  return (
    <div className={`cand2 ${hideDate ? 'nodate' : ''}`}>
      {!hideDate && <input type="date" aria-label="候補日" value={c.date} onChange={e => onChange({ ...c, date: e.target.value })} />}
      <select aria-label="開始時刻" value={c.start} onChange={e => onChange({ ...c, start: e.target.value, end: c.end && c.end > e.target.value ? c.end : '' })}>
        <option value="">開始</option>
        {QUARTERS.map(t => <option key={t}>{t}</option>)}
      </select>
      <select aria-label="終了時刻（任意）" value={c.end} disabled={!c.start} onChange={e => onChange({ ...c, end: e.target.value })}>
        <option value="">終了（任意）</option>
        {ends.map(t => <option key={t}>{t}</option>)}
      </select>
      <button type="button" className="btn sm ghost" aria-label="この候補を消す" onClick={onRemove}>×</button>
    </div>
  );
}
/** 候補の入力をチェックする（問題があれば文を返す） */
export function candError(cs: Cand[]) {
  if (cs.some(c => !c.start)) return '候補ごとに開始時刻を選んでください。';
  if (cs.some(c => c.end && c.end <= c.start)) return '終了時刻は開始時刻より後にしてください。';
  const keys = cs.map(c => `${c.date} ${c.start}`);
  if (new Set(keys).size !== keys.length) return '同じ日・同じ開始時刻の候補が2つあります。';
  return '';
}

/* ---------- カレンダーをタップして候補を選ぶ（みんなの都合を聞く） ---------- */
export const PRESETS = [
  { key: 'noon', label: '昼', start: '12:00', end: '15:00' },
  { key: 'aft', label: '午後', start: '15:00', end: '18:00' },
  { key: 'eve', label: '夜', start: '19:00', end: '21:00' },
] as const;
const WD = ['日', '月', '火', '水', '木', '金', '土'];
const p2 = (n: number) => String(n).padStart(2, '0');
const isoOf = (d: Date) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const presetOf = (c: Cand) => PRESETS.find(p => p.start === c.start && (c.end || '') === p.end);

export function CandPicker({ cands, setCands }: { cands: Cand[]; setCands: (f: (cs: Cand[]) => Cand[]) => void }) {
  const now = new Date();
  const [ym, setYm] = useState({ y: now.getFullYear(), m: now.getMonth() });
  const [lastPreset, setLastPreset] = useState<string>('eve');
  const today = isoOf(now);
  const first = new Date(ym.y, ym.m, 1);
  const days = new Date(ym.y, ym.m + 1, 0).getDate();
  const cells: (string | null)[] = [...Array(first.getDay()).fill(null), ...Array.from({ length: days }, (_, i) => isoOf(new Date(ym.y, ym.m, i + 1)))];
  while (cells.length % 7) cells.push(null);
  const dates = [...new Set(cands.map(c => c.date).filter(Boolean))].sort();
  const move = (d: number) => setYm(({ y, m }) => { const x = new Date(y, m + d, 1); return { y: x.getFullYear(), m: x.getMonth() }; });

  function tapDay(d: string) {
    if (d < today) return;
    setCands(cs => (cs.some(c => c.date === d)
      ? cs.filter(c => c.date !== d)
      : [...cs, (() => { const p = PRESETS.find(x => x.key === lastPreset)!; return { date: d, start: p.start, end: p.end }; })()]));
  }
  function togglePreset(d: string, key: string) {
    const p = PRESETS.find(x => x.key === key)!;
    setLastPreset(key);
    setCands(cs => {
      const has = cs.some(c => c.date === d && presetOf(c)?.key === key);
      // 全部外すと、その日も候補から外れる
      if (has) return cs.filter(c => !(c.date === d && presetOf(c)?.key === key));
      return [...cs, { date: d, start: p.start, end: p.end }];
    });
  }
  const label = (d: string) => { const x = new Date(`${d}T00:00`); return `${x.getMonth() + 1}/${x.getDate()}（${WD[x.getDay()]}）`; };

  return (
    <div className="cpick">
      <div className="cpick-cal" role="group" aria-label="候補の日にちを選ぶカレンダー">
        <div className="dc-nav">
          <button type="button" className="btn" aria-label="前の月" onClick={() => move(-1)}>‹</button>
          <h2>{ym.y}年{ym.m + 1}月</h2>
          <button type="button" className="btn" aria-label="次の月" onClick={() => move(1)}>›</button>
        </div>
        <div className="dc-grid">
          {WD.map((w, i) => <div key={w} className={`dc-wd d${i}`}>{w}</div>)}
          {cells.map((d, i) => d ? (
            <button key={d} type="button" className={`dc-day d${i % 7} ${d === today ? 'today' : ''} ${dates.includes(d) ? 'sel' : ''}`} disabled={d < today}
              aria-pressed={dates.includes(d)} onClick={() => tapDay(d)}>
              <span className="n">{new Date(`${d}T00:00`).getDate()}</span>
            </button>
          ) : <div key={`x${i}`} />)}
        </div>
      </div>
      {dates.length === 0 && <p className="muted" style={{ margin: 0, fontSize: 14 }}>👆 カレンダーの日付をタップすると、候補に入ります（もう一度タップで外れます）。</p>}
      <div className="cpick-list">
        {dates.map(d => {
          const mine = cands.map((c, i) => ({ c, i })).filter(x => x.c.date === d);
          const custom = mine.filter(x => !presetOf(x.c));
          return (
            <div key={d} className="cpick-row">
              <div className="cpick-head">
                <b>📅 {label(d)}</b>
                <div className="chips">
                  {PRESETS.map(p => {
                    const on = mine.some(x => presetOf(x.c)?.key === p.key);
                    return <button key={p.key} type="button" className={`chip2 sm ${on ? 'on' : ''}`} aria-pressed={on} onClick={() => togglePreset(d, p.key)}>{p.label}</button>;
                  })}
                  <button type="button" className="chip2 sm ghost" onClick={() => setCands(cs => [...cs, { date: d, start: '20:00', end: '' }])}>＋ 時刻を指定</button>
                </div>
                <button type="button" className="btn sm ghost" aria-label={`${label(d)}を候補から外す`} onClick={() => setCands(cs => cs.filter(c => c.date !== d))}>×</button>
              </div>
              {custom.map(({ c, i }) => (
                <CandidateRow key={i} c={c} hideDate onChange={n => setCands(cs => cs.map((x, j) => (j === i ? n : x)))} onRemove={() => setCands(cs => cs.filter((_, j) => j !== i))} />
              ))}
            </div>
          );
        })}
      </div>
      <p className="muted" style={{ margin: 0, fontSize: 12.5 }}>昼＝12時〜15時、午後＝15時〜18時、夜＝19時〜21時。ほかの時刻は「＋ 時刻を指定」で15分きざみに選べます（夜中の0〜6時は前の日の夜の続き）。</p>
    </div>
  );
}
