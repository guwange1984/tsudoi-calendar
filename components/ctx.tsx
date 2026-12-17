'use client';
import type { TourStep } from './Tour';
import { createContext, useContext, type ReactNode } from 'react';
import type { Data, Profile } from '@/lib/types';

export type View = 'home' | 'my' | 'circle' | 'week' | 'answer' | 'chat' | 'more' | 'settings';
/** チャットの一覧の1行（0022 の my_chats） */
export type ChatSum = { event_id: string; total: number; unread: number; last_at: string | null; last_user: string | null; last_body: string | null; last_image: boolean | null };
export type Tab = 'cal' | 'poll' | 'card' | 'news' | 'mem';

export type Ctx = {
  data: Data;
  reload: () => Promise<void>;
  toast: (msg: string) => void;
  open: (node: ReactNode) => void;
  close: () => void;
  /** 閉じる前に確かめたいとき（送っていない回答など）。false を返すと閉じない。null で解除 */
  setCloseGuard: (fn: (() => boolean) | null) => void;
  /** まだ見ていなければ、使い方の案内を出す */
  tour: (id: string, steps: TourStep[]) => void;
  /** 案内をもう一度見られるようにする */
  resetTips: () => Promise<void>;
  go: (view: View, circleId?: string, tab?: Tab) => void;
  jump: (date: string) => void;
  /** イベントのチャット（null = 0022 がまだ） */
  chats: Record<string, ChatSum> | null;
  refreshChats: () => void;
  openChat: (eventId: string) => void;
  signOut: () => Promise<void>;
};

export const AppCtx = createContext<Ctx | null>(null);
export function useApp() {
  const c = useContext(AppCtx);
  if (!c) throw new Error('AppCtx missing');
  return c;
}

export function Avatar({ p, size = 28 }: { p?: Profile; size?: number }) {
  const name = p?.display_name || '?';
  let hash = 0;
  for (const ch of p?.id || name) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  const colors = ['#0c7566', '#b4532a', '#3d5fb8', '#8a4fb0', '#9a7016', '#c2366e', '#2f7d32', '#5b6b7d'];
  return (
    <span className="avatar" style={{ background: colors[hash % colors.length], width: size, height: size, fontSize: Math.round(size * 0.46) }}>
      {p?.avatar_url ? <img src={p.avatar_url} alt="" /> : name[0]}
    </span>
  );
}

/** 2回押すと実行するボタン（削除・追放などの押し間違い防止） */
import { useState } from 'react';
export function ArmButton({ onConfirm, children, armedLabel = 'もう一度押すと削除', className = 'btn sm danger' }:
  { onConfirm: () => void; children: ReactNode; armedLabel?: string; className?: string }) {
  const [armed, setArmed] = useState(false);
  return (
    <button type="button" className={className} data-armed={armed ? '1' : undefined}
      onClick={() => (armed ? onConfirm() : setArmed(true))} onBlur={() => setArmed(false)}>
      {armed ? armedLabel : children}
    </button>
  );
}

export async function copyText(text: string, toast: (m: string) => void, ok: string) {
  try { await navigator.clipboard.writeText(text); toast(ok); }
  catch { toast('コピーできませんでした。文字を長押しして選択してください'); }
}
