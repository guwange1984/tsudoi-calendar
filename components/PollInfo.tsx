'use client';
import { useState } from 'react';
import { supabase } from '@/lib/supabase/client';
import { errMsg } from '@/lib/util';
import { useApp } from './ctx';

/** 都合を聞く・投票の説明：改行をそのまま見せ、長いときは「続きを読む」で開く */
export function PollDesc({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  if (!text) return null;
  const long = text.length > 120 || text.split('\n').length > 4;
  return (
    <div className={`pdesc ${long && !open ? 'clamp' : ''}`}>
      <p>{text}</p>
      {long && <button type="button" className="linkish more" onClick={() => setOpen(v => !v)}>{open ? '閉じる' : '続きを読む'}</button>}
    </div>
  );
}

/** タイトルと説明（概要）をあとから直す */
export function PollInfoForm({ pollId }: { pollId: string }) {
  const { data, reload, toast, close } = useApp();
  const p = data.polls.find(x => x.id === pollId)!;
  const [title, setTitle] = useState(p.title);
  const [desc, setDesc] = useState(p.description || '');
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);
  async function submit(ev: React.FormEvent) {
    ev.preventDefault();
    if (!title.trim()) return setErr('タイトルを入れてください。');
    setSaving(true);
    const { error } = await supabase().from('polls').update({ title: title.trim(), description: desc.trim() }).eq('id', p.id);
    setSaving(false);
    if (error) return setErr(errMsg(error));
    close();
    await reload();
    toast('概要を直しました');
  }
  return (
    <form onSubmit={submit}>
      <div className="mh"><h2>概要を直す</h2><span className="muted">回答はそのまま残ります</span></div>
      <label>タイトル<input type="text" required maxLength={40} value={title} onChange={e => setTitle(e.target.value)} /></label>
      <label>説明<textarea maxLength={1000} rows={8} value={desc} onChange={e => setDesc(e.target.value)} placeholder={'場所の予定、持ち物、決め方など\n（改行はそのまま表示されます）'} /></label>
      <div className="err">{err}</div>
      <div className="fa"><button type="button" className="btn ghost" onClick={close}>キャンセル</button><button className="btn primary" disabled={saving}>保存する</button></div>
    </form>
  );
}
