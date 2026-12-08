'use client';
import { useState } from 'react';
import { supabase } from '@/lib/supabase/client';
import { errMsg } from '@/lib/util';
import { copyText, useApp } from './ctx';

/** 「Discord用にコピー」と「Discordに投稿」 */
export function ShareButtons({ kind, id, text }: { kind: 'card' | 'theme'; id: string; text: string }) {
  const { toast } = useApp();
  const [busy, setBusy] = useState(false);
  async function post() {
    if (busy) return;
    setBusy(true);
    const { data, error } = await supabase().rpc('share_to_discord', { p_kind: kind, p_id: id, p_text: text });
    setBusy(false);
    if (error) return toast(errMsg(error));
    toast(data === false
      ? 'このサークルはDiscordのお知らせ先が未設定です。「コピー」してDiscordに貼り付けてください'
      : 'Discordのチャンネルに投稿しました（5分以内に流れます）');
  }
  return (
    <div className="row share">
      <button type="button" className="btn sm" onClick={() => copyText(text, toast, 'コピーしました。Discordに貼り付けてください')}>📋 Discord用にコピー</button>
      <button type="button" className="btn sm" disabled={busy} onClick={post}>📣 Discordに投稿</button>
    </div>
  );
}
