'use client';
import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase/client';
import type { Data, EventRow, ReminderPrefs } from '@/lib/types';
import { errMsg, fmt, myCircles, myStatus, off, parse, tm } from '@/lib/util';
import { ArmButton, useApp } from './ctx';
import { EventModal } from './EventParts';

/* ---------- この端末でプッシュ通知を受け取る ---------- */
type PushState = 'unsupported' | 'ios-needs-home' | 'denied' | 'off' | 'on' | 'checking';

function b64ToUint8(b64: string) {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from([...raw].map(c => c.charCodeAt(0)));
}
function isIOS() { return /iphone|ipad|ipod/i.test(navigator.userAgent); }
function isStandalone() {
  return window.matchMedia('(display-mode: standalone)').matches || (navigator as unknown as { standalone?: boolean }).standalone === true;
}

function deviceLabel() {
  const ua = navigator.userAgent;
  const os = /iphone/i.test(ua) ? 'iPhone' : /ipad/i.test(ua) ? 'iPad' : /android/i.test(ua) ? 'Android'
    : /macintosh/i.test(ua) ? 'Mac' : /windows/i.test(ua) ? 'Windows' : /linux/i.test(ua) ? 'Linux' : 'この端末';
  const br = /edg\//i.test(ua) ? 'Edge' : /firefox|fxios/i.test(ua) ? 'Firefox' : /chrome|crios/i.test(ua) ? 'Chrome' : /safari/i.test(ua) ? 'Safari' : '';
  return br ? `${os}・${br}` : os;
}

type Device = { endpoint: string; device?: string; created_at: string; last_try_at?: string | null; last_ok_at?: string | null; last_error?: string | null };

async function myDevices(): Promise<Device[]> {
  const sb = supabase();
  const full = await sb.from('push_subscriptions').select('endpoint,device,created_at,last_try_at,last_ok_at,last_error').order('created_at');
  if (!full.error) return (full.data || []) as Device[];
  const basic = await sb.from('push_subscriptions').select('endpoint,created_at').order('created_at');
  return (basic.data || []) as Device[];
}

async function thisEndpoint(): Promise<string | null> {
  if (!('serviceWorker' in navigator)) return null;
  const reg = await navigator.serviceWorker.getRegistration('/sw.js');
  const sub = reg && (await reg.pushManager.getSubscription());
  return sub ? sub.endpoint : null;
}

async function currentState(): Promise<PushState> {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    return isIOS() && !isStandalone() ? 'ios-needs-home' : 'unsupported';
  }
  if (Notification.permission === 'denied') return 'denied';
  const reg = await navigator.serviceWorker.getRegistration('/sw.js');
  const sub = reg && (await reg.pushManager.getSubscription());
  return sub ? 'on' : 'off';
}

async function enablePush(): Promise<string | null> {
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') return '通知が許可されませんでした。ブラウザの設定で、このサイトの通知を許可してください。';
  const reg = await navigator.serviceWorker.register('/sw.js');
  await navigator.serviceWorker.ready;
  const sb = supabase();
  const { data: s } = await sb.auth.getSession();
  const res = await fetch('/api/push/init', { method: 'POST', headers: { Authorization: `Bearer ${s.session?.access_token || ''}` } });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || !j.publicKey) {
    return j.error === 'not_ready'
      ? 'まだ通知の準備ができていません。サークルの管理者が、先にこの画面で「この端末で通知を受け取る」を押す必要があります。'
      : `通知の準備に失敗しました（${j.error || res.status}）`;
  }
  const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToUint8(j.publicKey) });
  const json = sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };
  await sb.from('push_subscriptions').delete().eq('endpoint', json.endpoint);
  const row = { endpoint: json.endpoint, p256dh: json.keys.p256dh, auth: json.keys.auth };
  let { error } = await sb.from('push_subscriptions').insert({ ...row, device: deviceLabel() });
  if (error && /device/.test(error.message)) ({ error } = await sb.from('push_subscriptions').insert(row));
  if (error) return errMsg(error);
  const { error: e2 } = await sb.from('reminder_prefs').upsert({ user_id: s.session?.user.id, push_enabled: true, updated_at: new Date().toISOString() }, { onConflict: 'user_id' });
  return e2 ? errMsg(e2) : null;
}

async function disablePush() {
  const reg = await navigator.serviceWorker.getRegistration('/sw.js');
  const sub = reg && (await reg.pushManager.getSubscription());
  if (sub) {
    await supabase().from('push_subscriptions').delete().eq('endpoint', sub.endpoint);
    await sub.unsubscribe();
  }
}

function ago(iso: string) {
  const d = new Date(iso);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
function devStatus(d: Device) {
  if (d.last_error && (!d.last_ok_at || (d.last_try_at && d.last_try_at > d.last_ok_at))) {
    return `⚠ ${ago(d.last_try_at!)} に送れませんでした（${d.last_error}）`;
  }
  if (d.last_ok_at) return `✓ ${ago(d.last_ok_at)} に送信しました`;
  return `登録：${ago(d.created_at)}・まだ送ったことはありません`;
}

const TIMINGS: [keyof ReminderPrefs, string, string][] = [
  ['week_before', '1週間前', '予定の1週間前の12時に知らせる'],
  ['three_days', '3日前', '予定の3日前の12時に知らせる'],
  ['day_before', '前日の夜8時', '予定の前日の20:00に知らせる'],
  ['day_of', '当日の朝8時', '予定の当日の8:00に知らせる'],
  ['hour_before', '始まる1時間前', '予定の1時間前に知らせる'],
  ['poll_deadline', '回答の締め切り前', '答えきっていない都合を聞く・投票の、締め切りの24時間前'],
];

export function NotifySettings() {
  const { data, reload, toast } = useApp();
  const [prefs, setPrefs] = useState<ReminderPrefs>(data.prefs);
  const [state, setState] = useState<PushState>('checking');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [devices, setDevices] = useState<Device[] | null>(null);
  const [mine, setMine] = useState<string | null>(null);
  async function refresh() {
    const [st, list, ep] = await Promise.all([
      currentState().catch(() => 'unsupported' as PushState), myDevices().catch(() => []), thisEndpoint().catch(() => null),
    ]);
    setDevices(list); setMine(ep);
    // ブラウザには残っているが、登録が消えている（届かなくなって片づけられた）ときは、登録し直してもらう
    setState(st === 'on' && ep && !list.some(d => d.endpoint === ep) ? 'off' : st);
  }
  useEffect(() => { refresh(); }, []);
  async function removeDevice(ep: string) {
    const { error } = await supabase().from('push_subscriptions').delete().eq('endpoint', ep);
    if (error) return toast(errMsg(error));
    await refresh();
  }

  async function save(patch: Partial<ReminderPrefs>) {
    const next = { ...prefs, ...patch };
    setPrefs(next);
    const { error } = await supabase().from('reminder_prefs').upsert({ user_id: data.meId, ...next, updated_at: new Date().toISOString() }, { onConflict: 'user_id' });
    if (error) return toast(errMsg(error));
    await reload();
  }
  async function turnOn() {
    setBusy(true); setErr('');
    try {
      const e = await enablePush();
      if (e) setErr(e);
      else { setPrefs(p => ({ ...p, push_enabled: true })); toast('この端末で通知を受け取れるようにしました'); }
    } catch (e) { setErr(errMsg(e)); }
    setBusy(false);
    await refresh();
    await reload();
  }
  async function turnOff() {
    setBusy(true);
    try { await disablePush(); } catch { /* 端末側で解除済みでもよい */ }
    setBusy(false);
    await refresh();
    toast('この端末への通知を止めました');
  }
  async function test() {
    const { error } = await supabase().rpc('push_test');
    if (error) return toast(errMsg(error));
    toast('テスト通知を送りました。登録しているすべての端末に、5分以内に届きます');
  }

  const RECOMMENDED: Partial<ReminderPrefs> = { week_before: false, three_days: false, day_before: true, day_of: true, hour_before: true, poll_deadline: true };
  const isRec = Object.entries(RECOMMENDED).every(([k, v]) => prefs[k as keyof ReminderPrefs] === v);
  return (
    <div className="nset">
      <div className="mh"><h2>通知の設定</h2><span className="muted">あなただけの設定です。ほかの人には見えません</span></div>

      <section className="nbox">
        <div className={`nstate ${state === 'on' && prefs.push_enabled ? 'on' : ''}`}>
          <span className="ic" aria-hidden>🔔</span>
          <b>この端末の通知：{state === 'checking' ? '確認中…' : state === 'on' && prefs.push_enabled ? 'オン ✓' : 'オフ'}</b>
        </div>
        {state === 'on' && (
          <div className="row">
            <button className="btn" onClick={test}>✈️ テスト通知を送る</button>
            <button className="btn ghost" disabled={busy} onClick={turnOff}>この端末への通知を止める</button>
          </div>
        )}
        {state === 'off' && <button className="btn primary lg" disabled={busy} onClick={turnOn}>この端末で通知を受け取る</button>}
        {state === 'denied' && <div className="warn">このブラウザで、このサイトの通知がブロックされています。ブラウザの設定（アドレスバーの鍵のマークなど）から通知を「許可」にしてから、もう一度開いてください。</div>}
        {state === 'ios-needs-home' && (
          <div className="note">iPhone・iPadで通知を受け取るには、先にホーム画面に追加してください。
            <ol className="steps" style={{ marginTop: 6 }}><li>Safariでこのサイトを開き、下の共有ボタン（□に↑）を押す</li><li>「ホーム画面に追加」を押す</li><li>ホーム画面の「つどい」から開き直し、この画面で「この端末で通知を受け取る」を押す</li></ol>
          </div>
        )}
        {state === 'unsupported' && <p className="muted" style={{ margin: 0 }}>このブラウザはプッシュ通知に対応していません。Chrome・Edge・Firefox・Safari（ホーム画面に追加したもの）などで開いてください。</p>}
        {err && <div className="warn">{err}</div>}
        <label className="switch"><span>プッシュ通知を使う<small>オフにすると、どの端末にも届きません（アプリの中のお知らせは出ます）</small></span><input type="checkbox" checked={prefs.push_enabled} onChange={e => save({ push_enabled: e.target.checked })} /><i aria-hidden /></label>
      </section>

      <section className="nbox">
        <div className="nbox-h"><h3>📅 いつ知らせる？</h3><button className="btn sm ghost" disabled={isRec} onClick={() => save(RECOMMENDED)}>✨ おすすめにする</button></div>
        <p className="muted" style={{ margin: 0, fontSize: 13 }}>「参加」と答えた予定について、選んだときに知らせます。ホームの「もうすぐの予定」にも使われます。</p>
        {TIMINGS.map(([k, l, sub]) => (
          <label key={k} className="switch"><span>{l}<small>{sub}</small></span><input type="checkbox" checked={!!prefs[k]} onChange={e => save({ [k]: e.target.checked })} /><i aria-hidden /></label>
        ))}
      </section>

      {prefs.chat_push !== undefined && (
        <section className="nbox">
          <h3>💬 チャット</h3>
          <label className="switch"><span>新しい書き込み<small>参加・未定と答えた予定、作った予定、書き込んだことがあるチャットに新しい書き込みがあったとき（同じチャットは5分に1回まで）</small></span><input type="checkbox" checked={!!prefs.chat_push} onChange={e => save({ chat_push: e.target.checked })} /><i aria-hidden /></label>
        </section>
      )}

      {devices && (
        <section className="nbox">
          <h3>📱 通知を受け取る端末（{devices.length}台）</h3>
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>通知は端末ごとに登録します。スマホとPCの両方で受け取るときは、それぞれでこの画面を開いて登録してください。</p>
          {devices.length === 0 && <p className="muted" style={{ margin: 0, fontSize: 13 }}>まだありません。</p>}
          {devices.map(d => (
            <div key={d.endpoint} className="dev">
              <div>
                <b>{d.device || '端末'}</b>{d.endpoint === mine && <span className="st yes">✓ この端末</span>}
                <small>{devStatus(d)}</small>
              </div>
              <ArmButton className="btn sm ghost" armedLabel="もう一度押すと解除" onConfirm={() => removeDevice(d.endpoint)}>解除</ArmButton>
            </div>
          ))}
        </section>
      )}

      <details className="nbox nhelp">
        <summary>❓ 届かないときは？</summary>
        <ol className="steps">
          <li>上の「この端末の通知」が「オン ✓」になっているか確かめる（オフなら「この端末で通知を受け取る」）</li>
          <li>「プッシュ通知を使う」がオンになっているか</li>
          <li>「通知を受け取る端末」に、この端末があるか。「⚠ 送れませんでした」と出ていたら「解除」してから登録し直す</li>
          <li>iPhoneは、ホーム画面に追加した「つどい」から開いて登録したものだけ届きます</li>
          <li>スマホのおやすみモードや、端末の設定でブラウザ（または「つどい」）の通知が切れていないか</li>
          <li>「テスト通知を送る」で、5分以内に届くか試す</li>
        </ol>
      </details>
    </div>
  );
}

/* ---------- 画面上部の「もうすぐの予定」 ---------- */
function dismissedKey(eid: string) { return `tsudoi-dismiss-${eid}-${off(0)}`; }

/** 参加予定のうち、リマインドのタイミングの範囲に入っているもの */
export function upcomingForMe(data: Data): EventRow[] {
  const mine = new Set(myCircles(data).map(c => c.id));
  const p = data.prefs;
  const horizon = p.week_before ? 7 : p.three_days ? 3 : p.day_before ? 1 : p.day_of || p.hour_before ? 0 : -1;
  if (horizon < 0) return [];
  const t = off(0);
  const last = off(horizon);
  const now = new Date();
  return data.events
    .filter(e => mine.has(e.circle_id) && myStatus(data, e.id) === 'yes' && e.date >= t && e.date <= last)
    .filter(e => !(e.date === t && e.start_time && (() => { const x = parse(e.date); const [h, m] = e.start_time!.split(':').map(Number); x.setHours(h, m); return x < now; })()))
    .sort((a, b) => (a.date + (a.start_time || '')).localeCompare(b.date + (b.start_time || '')));
}

export function UpcomingBanner({ data }: { data: Data }) {
  const { open } = useApp();
  const [, force] = useState(0);
  const list = upcomingForMe(data).filter(e => { try { return !localStorage.getItem(dismissedKey(e.id)); } catch { return true; } });
  if (!list.length) return null;
  const t = off(0), tm1 = off(1);
  const when = (d: string) => (d === t ? '今日' : d === tm1 ? '明日' : fmt(d));
  function hide() {
    try { list.forEach(e => localStorage.setItem(dismissedKey(e.id), '1')); } catch { /* 保存できなくてもよい */ }
    force(x => x + 1);
  }
  return (
    <div className="banner info" role="status">
      <span><b>もうすぐの予定</b>
        {list.slice(0, 3).map(e => (
          <button key={e.id} className="linkish upc" onClick={() => open(<EventModal id={e.id} />)}>{when(e.date)} {tm(e.start_time, e.end_time)}「{e.title}」</button>
        ))}
        {list.length > 3 && <span className="muted">ほか{list.length - 3}件</span>}
      </span>
      <button className="btn sm ghost" onClick={hide}>今日は閉じる</button>
    </div>
  );
}
