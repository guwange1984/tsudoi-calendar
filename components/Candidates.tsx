'use client';
import { QUARTERS } from '@/lib/util';

export type Cand = { id?: string; date: string; start: string; end: string };

/** 候補1行：日付・開始・終了（15分刻みで自由に） */
export function CandidateRow({ c, onChange, onRemove }: { c: Cand; onChange: (c: Cand) => void; onRemove: () => void }) {
  const ends = [...QUARTERS.filter(t => t > c.start), '24:00'];
  return (
    <div className="cand2">
      <input type="date" aria-label="候補日" value={c.date} onChange={e => onChange({ ...c, date: e.target.value })} />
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
