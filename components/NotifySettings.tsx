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
  ['week_before', '1週間前', '1週間前の12時'],
  ['three_days', '3日前', '3日前の12時'],
  ['day_before', '前日', '前日の20時'],
  ['day_of', '当日の朝', '当日の朝8時'],
  ['hour_before', '1時間前', '始まる1時間前'],
  ['poll_deadline', '回答の締め切り前', '答えきっていない日程調整・投票の締め切り24時間前'],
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

  return (
    <>
      <div className="mh"><h2>通知の設定</h2><span className="muted">あなただけの設定です。ほかの人には見えません</span></div>

      <section className="sec">
        <h3>リマインドのタイミング</h3>
        <p className="muted" style={{ margin: 0, fontSize: 13 }}>「参加」と答えた予定について、選んだタイミングでお知らせします。画面上部の「もうすぐの予定」にも、この設定が使われます。</p>
        <div className="tg">
          {TIMINGS.map(([k, l, s]) => (
            <label key={k}><input type="checkbox" checked={!!prefs[k]} onChange={e => save({ [k]: e.target.checked })} /><span>{l}</span><small>{s}</small></label>
          ))}
        </div>
      </section>

      <section className="sec">
        <h3>スマホ・PCへのプッシュ通知</h3>
        <div className="tg">
          <label><input type="checkbox" checked={prefs.push_enabled} onChange={e => save({ push_enabled: e.target.checked })} /><span>プッシュ通知を使う</span><small>オフにすると、どの端末にも届きません（画面上部のお知らせは出ます）</small></label>
        </div>
        {state === 'checking' && <p className="muted" style={{ margin: 0 }}>確認中…</p>}
        {state === 'on' && (
          <div className="note">✓ この端末で通知を受け取ります。
            <div className="row" style={{ marginTop: 8 }}><button className="btn sm" onClick={test}>テスト通知を送る</button><button className="btn sm ghost" disabled={busy} onClick={turnOff}>この端末への通知を止める</button></div>
          </div>
        )}
        {state === 'off' && <div className="row"><button className="btn primary" disabled={busy} onClick={turnOn}>この端末で通知を受け取る</button></div>}
        {state === 'denied' && <div className="warn">このブラウザで、このサイトの通知がブロックされています。ブラウザの設定（アドレスバーの鍵のマークなど）から通知を「許可」にしてから、もう一度開いてください。</div>}
        {state === 'ios-needs-home' && (
          <div className="note">iPhone・iPadで通知を受け取るには、先にホーム画面に追加してください。
            <ol className="steps" style={{ marginTop: 6 }}><li>Safariでこのサイトを開き、下の共有ボタン（□に↑）を押す</li><li>「ホーム画面に追加」を押す</li><li>ホーム画面の「つどい」から開き直し、この画面で「この端末で通知を受け取る」を押す</li></ol>
          </div>
        )}
        {state === 'unsupported' && <p className="muted" style={{ margin: 0 }}>このブラウザはプッシュ通知に対応していません。Chrome・Edge・Firefox・Safari（ホーム画面に追加したもの）などで開いてください。</p>}
        {err && <div className="warn">{err}</div>}
        <p className="muted" style={{ margin: 0, fontSize: 13 }}>通知は<b>端末ごと</b>に登録します。スマホとPCの両方で受け取りたいときは、それぞれの端末でこの画面を開いて「この端末で通知を受け取る」を押してください。</p>
        {devices && (
          <div className="devlist">
            <div className="cap">登録済みの端末（{devices.length}台）</div>
            {devices.length === 0 && <p className="muted" style={{ margin: 0, fontSize: 13 }}>まだありません。</p>}
            {devices.map(d => (
              <div key={d.endpoint} className="dev">
                <div>
                  <b>{d.device || '端末'}</b>{d.endpoint === mine && <span className="role admin">この端末</span>}
                  <small>{devStatus(d)}</small>
                </div>
                <ArmButton className="btn sm ghost" armedLabel="もう一度押すと解除" onConfirm={() => removeDevice(d.endpoint)}>解除</ArmButton>
              </div>
            ))}
          </div>
        )}
      </section>
    </>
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
