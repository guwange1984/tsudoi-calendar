import { useEffect, useRef } from 'react';
import { supabase } from '@/lib/supabase/client';

/**
 * チャットの新着をすぐに知らせる（Supabase Realtime）。
 * 書き込み・編集・削除・スタンプがあると、画面に「tsudoi-chat」の合図を出す。
 * 見られない予定の書き込みは、データベースのアクセス制御で届かない。
 * Realtime が使えないときも、これまでどおりの定期的な読み込みで追いつく。
 */
const EV = 'tsudoi-chat';
type Detail = { eventId: string | null };

export function startChatLive(): () => void {
  const sb = supabase();
  const fire = (eventId: string | null) => window.dispatchEvent(new CustomEvent<Detail>(EV, { detail: { eventId } }));
  const ch = sb.channel('chat-live')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'event_comments' }, p => {
      const row = (p.new && Object.keys(p.new).length ? p.new : p.old) as { event_id?: string } | undefined;
      fire(row?.event_id ?? null); // 削除のときは予定がわからないので null（開いているチャットを読み直す）
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'comment_reactions' }, () => fire(null))
    .subscribe();
  return () => { void sb.removeChannel(ch); };
}

/**
 * 新着の合図を受け取る。eventId を渡すとその予定の分だけ（null の合図も受け取る）。
 * 短い間に続けて来たときは、まとめて1回だけ呼ぶ。
 */
export function useChatLive(eventId: string | null, cb: () => void, wait = 400) {
  const cbRef = useRef(cb);
  cbRef.current = cb;
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    const on = (ev: Event) => {
      const d = (ev as CustomEvent<Detail>).detail;
      if (eventId && d?.eventId && d.eventId !== eventId) return;
      clearTimeout(t);
      t = setTimeout(() => cbRef.current(), wait);
    };
    window.addEventListener(EV, on);
    return () => { clearTimeout(t); window.removeEventListener(EV, on); };
  }, [eventId, wait]);
}
