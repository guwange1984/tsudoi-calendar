'use client';
import { useEffect, useLayoutEffect, useState } from 'react';

/** チュートリアルの1手順：sel の場所を明るくして、吹き出しで短く説明する */
export type TourStep = { sel?: string; text: string; action?: { label: string; run: () => void } };
export type Tour = { id: string; steps: TourStep[] };

type Rect = { top: number; left: number; width: number; height: number };

function findRect(sel?: string): Rect | null {
  if (!sel) return null;
  const el = Array.from(document.querySelectorAll(sel)).find(e => (e as HTMLElement).offsetParent !== null || getComputedStyle(e).position === 'fixed') as HTMLElement | undefined;
  if (!el) return null;
  const r = el.getBoundingClientRect();
  if (!r.width && !r.height) return null;
  return { top: r.top, left: r.left, width: r.width, height: r.height };
}

/** 画面いっぱいに薄い影をかけ、対象だけを明るく見せる。「次へ」「スキップ」で進む */
export function TourHost({ tour, onEnd }: { tour: Tour; onEnd: (id: string) => void }) {
  const [i, setI] = useState(0);
  const [rect, setRect] = useState<Rect | null>(null);
  const step = tour.steps[i];

  useEffect(() => { setI(0); }, [tour.id]);
  // 対象が画面の外なら見える所までスクロールし、位置を追いかける
  useLayoutEffect(() => {
    if (!step?.sel) { setRect(null); return; }
    const el = document.querySelector(step.sel) as HTMLElement | null;
    if (el) {
      const r = el.getBoundingClientRect();
      if (r.top < 60 || r.bottom > window.innerHeight - 90) el.scrollIntoView({ block: 'center' });
    }
    const upd = () => setRect(findRect(step.sel));
    upd();
    const t = setInterval(upd, 250);
    window.addEventListener('resize', upd);
    window.addEventListener('scroll', upd, true);
    return () => { clearInterval(t); window.removeEventListener('resize', upd); window.removeEventListener('scroll', upd, true); };
  }, [step?.sel, i]);

  if (!step) return null;
  const last = i === tour.steps.length - 1;
  const pad = 6;
  const vw = typeof window !== 'undefined' ? window.innerWidth : 400;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 700;
  const bw = Math.min(340, vw - 24);
  let bubble: React.CSSProperties = { width: bw, left: (vw - bw) / 2, top: vh / 2 - 90 };
  let arrow: 'up' | 'down' | null = null;
  if (rect) {
    const below = rect.top + rect.height + pad + 12;
    const left = Math.max(12, Math.min(vw - bw - 12, rect.left + rect.width / 2 - bw / 2));
    if (below + 170 < vh) { bubble = { width: bw, left, top: below }; arrow = 'up'; }
    else { bubble = { width: bw, left, bottom: vh - rect.top + pad + 12 }; arrow = 'down'; }
  }
  const arrowLeft = rect ? Math.max(18, Math.min(bw - 18, rect.left + rect.width / 2 - (bubble.left as number))) : 0;
  const finish = () => onEnd(tour.id);

  return (
    <div className="tour" role="dialog" aria-modal="true" aria-label="使い方の案内">
      {rect
        ? <div className="tour-hole" style={{ top: rect.top - pad, left: rect.left - pad, width: rect.width + pad * 2, height: rect.height + pad * 2 }} />
        : <div className="tour-dim" />}
      <div className="tour-bubble" style={bubble}>
        {arrow && <i className={`tour-arrow ${arrow}`} style={{ left: arrowLeft }} />}
        <p>{step.text}</p>
        <div className="tour-foot">
          {tour.steps.length > 1 && <small>{i + 1} / {tour.steps.length}</small>}
          <button type="button" className="btn sm ghost" onClick={finish}>{step.action ? 'あとで' : 'スキップ'}</button>
          {step.action
            ? <button type="button" className="btn sm primary" onClick={() => { finish(); step.action!.run(); }}>{step.action.label}</button>
            : <button type="button" className="btn sm primary" onClick={() => (last ? finish() : setI(i + 1))}>{last ? 'わかった' : '次へ'}</button>}
        </div>
      </div>
    </div>
  );
}
