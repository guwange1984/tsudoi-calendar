'use client';
import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase/client';
import type { Personal } from '@/lib/types';
import { busyOf, clashText, clashes, errMsg, fmt, gcalUrl, hm, off, tm } from '@/lib/util';
import { ArmButton, copyText, useApp } from './ctx';
import { TimeSelect } from './Calendar';

export function PersonalModal({ id }: { id: string }) {
  const { data, reload, toast, open, close } = useApp();
  const p = data.personal.find(x => x.id === id);
  if (!p) return <p className="muted">この予定は削除されました。</p>;
  const cl = clashes({ date: p.date, start: p.start_time, end: p.end_time }, busyOf(data), p.id);
  async function del() {
    const { error } = await supabase().from('personal_events').delete().eq('id', id);
    if (error) return toast(errMsg(error));
    close();
    await reload();
    toast('削除しました');
  }
  return (
    <>
      <div className="mh">
        <div className="badges"><span className="badge" style={{ ['--cc' as string]: 'var(--fg)' }}>🔒 自分の予定（非公開）</span></div>
        <h2>{p.title}</h2>
      </div>
      <dl className="meta"><dt>日時</dt><dd>{fmt(p.date)}　{tm(p.start_time, p.end_time)}</dd></dl>
      {cl.length > 0 && <div className="warn">⚠ {clashText(cl)}と時間が重なっています。</div>}
      {p.memo && <p className="desc">{p.memo}</p>}
      <div className="row"><a className="btn sm" href={gcalUrl({ title: p.title, date: p.date, start: p.start_time, end: p.end_time, desc: p.memo })} target="_blank" rel="noopener noreferrer">＋ Googleカレンダーに追加</a></div>
      <div className="mf">
        <span className="muted">この予定はほかのメンバーには見えません</span>
        <div className="row">
          <button className="btn sm" onClick={() => open(<PersonalForm edit={p} />)}>編集</button>
          <ArmButton onConfirm={del}>削除</ArmButton>
        </div>
      </div>
    </>
  );
}

export function PersonalForm({ edit, date }: { edit?: Personal; date?: string }) {
  const { data, reload, toast, close, jump } = useApp();
  const [title, setTitle] = useState(edit?.title || '');
  const [d, setD] = useState(edit?.date || date || off(0));
  const [start, setStart] = useState(hm(edit?.start_time));
  const [end, setEnd] = useState(hm(edit?.end_time));
  const [memo, setMemo] = useState(edit?.memo || '');
  const [err, setErr] = useState('');
  const cl = d ? clashes({ date: d, start: start || null, end: end || null }, busyOf(data), edit?.id) : [];
  async function submit(ev: React.FormEvent) {
    ev.preventDefault();
    const s = start || null;
    const e = s ? end || null : null;
    if (s && e && e <= s) return setErr('終了時刻は開始時刻より後にしてください。');
    const row = { title: title.trim(), date: d, start_time: s, end_time: e, memo: memo.trim() };
    const sb = supabase();
    const { error } = edit ? await sb.from('personal_events').update(row).eq('id', edit.id) : await sb.from('personal_events').insert(row);
    if (error) return setErr(errMsg(error));
    jump(d);
    close();
    await reload();
    toast('自分の予定を保存しました');
  }
  return (
    <form onSubmit={submit}>
      <div className="mh"><h2>{edit ? '自分の予定を編集' : '自分の予定を追加'}</h2><span className="muted">🔒 あなたにだけ表示されます</span></div>
      <label>タイトル<input type="text" id="p-title" required maxLength={40} autoFocus value={title} onChange={e => setTitle(e.target.value)} placeholder="例：歯医者" /></label>
      <div className="g3">
        <label>日付<input type="date" id="p-date" required value={d} onChange={e => setD(e.target.value)} /></label>
        <TimeSelect id="p-start" label="開始" value={start} onChange={setStart} />
        <TimeSelect id="p-end" label="終了" value={end} onChange={setEnd} />
      </div>
      {cl.length > 0 && <div className="warn">⚠ {clashText(cl)}と時間が重なっています。このまま保存することもできます。</div>}
      <label>メモ<textarea id="p-memo" maxLength={300} value={memo} onChange={e => setMemo(e.target.value)} /></label>
      <div className="err">{err}</div>
      <div className="fa"><button type="button" className="btn ghost" onClick={close}>キャンセル</button><button className="btn primary">保存する</button></div>
    </form>
  );
}

type Feed = { token: string; include_personal: boolean; include_maybe: boolean };

export function SyncModal() {
  const { data, toast } = useApp();
  const [feed, setFeed] = useState<Feed | null>(null);
  async function load() {
    const sb = supabase();
    let { data: f } = await sb.from('calendar_feeds').select('token,include_personal,include_maybe').maybeSingle();
    if (!f) { await sb.from('calendar_feeds').insert({ user_id: data.meId }); ({ data: f } = await sb.from('calendar_feeds').select('token,include_personal,include_maybe').maybeSingle()); }
    setFeed(f as Feed | null);
  }
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  async function setOpt(patch: Partial<Feed>) {
    const { error } = await supabase().from('calendar_feeds').update(patch).eq('user_id', data.meId);
    if (error) return toast(errMsg(error));
    load();
    toast('連携する予定を変えました');
  }
  async function resetToken() {
    const { error } = await supabase().rpc('reset_calendar_token');
    if (error) return toast(errMsg(error));
    load();
    toast('新しい連携URLを作りました');
  }
  const url = feed && typeof window !== 'undefined' ? `${window.location.origin}/api/cal/${feed.token}.ics` : '';
  return (
    <>
      <div className="mh"><h2>外部カレンダーと連携</h2><span className="muted">マイカレンダーの予定を、Googleカレンダーやスマホのカレンダーに自動で表示します</span></div>
      <section className="sec"><h3>あなた専用の連携URL</h3>
        <div className="code mono copybox">{url || '読み込み中…'}</div>
        <div className="row">
          <button className="btn primary sm" disabled={!url} onClick={() => copyText(url, toast, '連携URLをコピーしました')}>URLをコピー</button>
          <ArmButton className="btn sm" armedLabel="もう一度押すと再発行" onConfirm={resetToken}>URLを作り直す</ArmButton>
        </div>
        <p className="hint">このURLを知っている人は、あなたの予定を見られます。人に教えないでください。広まってしまったら「URLを作り直す」を押すと、古いURLは使えなくなります。</p>
      </section>
      {feed && (
        <section className="sec"><h3>連携する予定</h3>
          <div className="tg">
            <label><input type="checkbox" checked disabled /><span>「参加」と答えたサークルの予定</span></label>
            <label><input type="checkbox" checked={feed.include_personal} onChange={e => setOpt({ include_personal: e.target.checked })} /><span>自分の予定（非公開のもの）</span><small>連携先のカレンダーにだけ表示されます</small></label>
            <label><input type="checkbox" checked={feed.include_maybe} onChange={e => setOpt({ include_maybe: e.target.checked })} /><span>「未定」「キャンセル待ち」の予定</span></label>
          </div>
        </section>
      )}
      <section className="sec"><h3>Googleカレンダー（パソコン）での登録</h3>
        <ol className="steps"><li>Googleカレンダーを開き、左の「他のカレンダー」の「＋」を押す</li><li>「URLで追加」を選ぶ</li><li>上の連携URLを貼り付けて「カレンダーを追加」</li></ol></section>
      <section className="sec"><h3>iPhoneでの登録</h3>
        <ol className="steps"><li>「設定」→「カレンダー」→「アカウント」→「アカウントを追加」</li><li>「その他」→「照会するカレンダーを追加」</li><li>連携URLを貼り付けて「次へ」→「保存」</li></ol></section>
      <p className="muted" style={{ fontSize: 13, margin: 0 }}>反映には数時間かかることがあります（Googleカレンダー側の仕様）。1件ずつ追加したいときは、予定の詳細にある「Googleカレンダーに追加」も使えます。</p>
    </>
  );
}
