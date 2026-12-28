'use client';
import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase/client';
import type { Circle, CircleSecret, Notification } from '@/lib/types';
import {
  answered, at, errMsg, firstName, fmt, fmtDT, inviteLink, inviteMessage, nameOf, parse, roleIn, tm, votingClosed, yesCount,
} from '@/lib/util';
import { ArmButton, Avatar, copyText, useApp } from './ctx';
import { CircleDangerZone, GroupsPanel } from './Groups';
import { CardsToggle } from './Cards';

export function MembersTab({ circle }: { circle: Circle }) {
  const { data, reload, toast } = useApp();
  const role = roleIn(data, circle.id);
  const [secret, setSecret] = useState<CircleSecret | null>(null);
  const [hook, setHook] = useState('');
  const me = data.profiles[data.meId];

  async function loadSecret() {
    if (role !== 'admin') return;
    const { data: s } = await supabase().from('circle_secrets').select('*').eq('circle_id', circle.id).single();
    setSecret(s as CircleSecret | null);
    setHook((s as CircleSecret | null)?.webhook_url || '');
  }
  useEffect(() => { loadSecret(); }, [circle.id, role]); // eslint-disable-line react-hooks/exhaustive-deps

  async function rpc(fn: string, args: Record<string, unknown>, ok: string) {
    const { error } = await supabase().rpc(fn, args);
    if (error) return toast(errMsg(error));
    await Promise.all([reload(), loadSecret()]);
    toast(ok);
  }
  async function saveHook() {
    const v = hook.trim();
    if (v && !/^https:\/\/(discord\.com|discordapp\.com)\/api\/webhooks\//.test(v)) return toast('DiscordのWebhook URLを貼り付けてください（https://discord.com/api/webhooks/… で始まるもの）');
    const { error } = await supabase().from('circle_secrets').update({ webhook_url: v || null }).eq('circle_id', circle.id);
    if (error) return toast(errMsg(error));
    loadSecret();
    toast(v ? 'Discordとつなぎました' : 'Discordとの接続を外しました');
  }

  const members = data.members.filter(m => m.circle_id === circle.id).sort((a, b) => (a.role === 'admin' ? 0 : 1) - (b.role === 'admin' ? 0 : 1));
  let stat = '';
  let ok = true;
  if (secret) {
    const expired = !!secret.invite_expires_at && new Date(secret.invite_expires_at) < new Date();
    const used = secret.invite_max_uses > 0 && secret.invite_uses >= secret.invite_max_uses;
    ok = !expired && !used;
    stat = `${secret.invite_expires_at ? `${fmtDT(new Date(secret.invite_expires_at))}まで有効` : '有効期限なし'}・${secret.invite_max_uses
      ? `あと${Math.max(0, secret.invite_max_uses - secret.invite_uses)}回使えます（${secret.invite_uses}/${secret.invite_max_uses}回使用）`
      : `回数制限なし（${secret.invite_uses}回使用）`}`;
  }

  return (
    <div className="settings-stack">
        {role === 'guest' && <div className="note" style={{ margin: 0 }}>あなたは<b>ゲスト</b>として参加しています。見えるのは、招待された予定と、あなたのグループ向けの予定・「都合を聞く」だけです。</div>}
        {role !== 'guest' && <section className="panel">
          <h2>👤＋ メンバーを招待する</h2>
          {role === 'admin' && secret ? (
            <>
              <p className="muted" style={{ margin: 0, fontSize: 14 }}>下の案内文をDiscordに貼るだけです。リンクを押した人は、そのまま参加画面に進めます。</p>
              <div className={`istat ${ok ? '' : 'bad'}`}>{ok ? '✓ 使えます：' : '✕ 使えません：'}{stat}</div>
              <div className="cap">Discordに貼るとこう見えます</div>
              <div className="dmsg">
                <div className="dh"><Avatar p={me} size={26} /><b>{me?.display_name}</b><small>今日</small></div>
                <div className="dt">{inviteMessage(circle.name, secret.invite_code).replace(inviteLink(secret.invite_code), '').trim()}</div>
                <span className="dl">{inviteLink(secret.invite_code)}</span>
              </div>
              <div className="row">
                <button className="btn primary" onClick={() => copyText(inviteMessage(circle.name, secret.invite_code), toast, '案内文をコピーしました。Discordに貼り付けてください')}>案内文をコピー</button>
                <button className="btn" onClick={() => copyText(inviteLink(secret.invite_code), toast, '招待リンクをコピーしました')}>リンクだけコピー</button>
              </div>
              <div className="inv-exp">
                <span className="fl">リンクの期限</span>
                <div className="chips" role="radiogroup" aria-label="リンクの期限">
                  {([[1, '1日'], [7, '7日'], [30, '30日'], [0, 'なし']] as const).map(([v, l]) => (
                    <button key={v} type="button" role="radio" aria-checked={secret.invite_exp_days === v} className={`chip2 ${secret.invite_exp_days === v ? 'on' : ''}`}
                      onClick={() => rpc('set_invite_limits', { p_circle: circle.id, p_exp_days: v, p_max_uses: secret.invite_max_uses }, v ? `リンクの期限を今日から${l}にしました` : 'リンクの期限をなしにしました')}>{l}</button>
                  ))}
                </div>
              </div>
              <div className="g2">
                <label>使える回数
                  <select value={secret.invite_max_uses} onChange={e => rpc('set_invite_limits', { p_circle: circle.id, p_exp_days: secret.invite_exp_days, p_max_uses: +e.target.value }, '招待リンクの設定を変えました')}>
                    {[[0, '制限なし'], [5, '5回'], [10, '10回'], [20, '20回'], [50, '50回']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                </label>
              </div>
              <details>
                <summary>招待コード（手入力用）と再発行</summary>
                <div style={{ display: 'grid', gap: 10, marginTop: 10 }}>
                  <div className="code mono">{secret.invite_code}</div>
                  <div className="row"><ArmButton className="btn sm" armedLabel="もう一度押すと発行" onConfirm={() => rpc('regen_invite', { p_circle: circle.id }, '新しい招待リンクとコードを発行しました')}>新しいリンクとコードを発行</ArmButton></div>
                  <p className="hint">リンクが知らない人に広まったときは、新しく発行してください。古いリンクとコードは使えなくなります（参加済みの人はそのまま）。</p>
                </div>
              </details>
            </>
          ) : role === 'admin' ? <p className="muted">読み込み中…</p>
            : <p className="muted" style={{ margin: 0 }}>新しい人を招待したいときは、管理者に招待リンクをもらってください。グループの人だけを誘いたいときは、下のグループの「🔗 このグループだけに招待」が使えます（グループを作った人と管理者）。</p>}
        </section>}
      <section className="panel">
        <h2>👥 メンバー（{members.length}人）</h2>
        <div>
          {members.map(m => {
            const adm = role === 'admin' && m.user_id !== data.meId;
            return (
              <div className="mem" key={m.user_id}>
                <Avatar p={data.profiles[m.user_id]} />
                <span className="nm">{nameOf(data, m.user_id)}{m.user_id === data.meId && <span className="muted">（あなた）</span>}</span>
                <span className={`role ${m.role}`}>{m.role === 'admin' ? '管理者' : m.role === 'guest' ? 'ゲスト' : 'メンバー'}</span>
                {adm && m.role === 'guest' && <ArmButton className="btn sm ghost" armedLabel="もう一度押すと変更" onConfirm={() => rpc('set_member_role', { p_circle: circle.id, p_user: m.user_id, p_role: 'member' }, `${nameOf(data, m.user_id)}さんをメンバーにしました`)}>メンバーにする</ArmButton>}
                {adm && m.role === 'member' && <ArmButton className="btn sm ghost" armedLabel="もう一度押すと変更" onConfirm={() => rpc('set_member_role', { p_circle: circle.id, p_user: m.user_id, p_role: 'guest' }, `${nameOf(data, m.user_id)}さんをゲストにしました`)}>ゲストにする</ArmButton>}
                {adm && m.role !== 'guest' && <button className="btn sm ghost" onClick={() => rpc('set_member_role', { p_circle: circle.id, p_user: m.user_id, p_role: m.role === 'admin' ? 'member' : 'admin' }, '役割を変えました')}>{m.role === 'admin' ? 'メンバーにする' : '管理者にする'}</button>}
                {adm && m.role !== 'admin' && <ArmButton armedLabel="もう一度押すと追放" onConfirm={() => rpc('kick_member', { p_circle: circle.id, p_user: m.user_id }, `${nameOf(data, m.user_id)}さんをサークルから追放しました`)}>追放</ArmButton>}
              </div>
            );
          })}
        </div>
        {role === 'admin' && <p className="hint">追放した人は、このサークルの予定や投票が見られなくなり、出欠の回答も消えます。再参加を防ぎたいときは、招待リンクも新しく発行してください。管理者を追放するときは、先に「メンバーにする」を押してください。</p>}
        {role === 'admin' && <p className="hint">「ゲストにする」と、その人が入っているグループ向けの予定・都合を聞くだけが見えるようになり、できるのは答えることだけになります。「メンバーにする」と、サークルの予定がすべて見えるようになります。</p>}
      </section>
      <GroupsPanel circle={circle} />
        {role === 'admin' && secret && (
          <section className="panel">
            <h2>📣 Discordとつなぐ</h2>
            <p className="muted" style={{ margin: 0, fontSize: 14 }}>お知らせを流したいDiscordチャンネルの「Webhook URL」を貼り付けます。作り方：チャンネルの設定（歯車）→「連携サービス」→「ウェブフック」→「新しいウェブフック」→「ウェブフックURLをコピー」</p>
            <label>Webhook URL<input type="text" value={hook} onChange={e => setHook(e.target.value)} placeholder="https://discord.com/api/webhooks/…" autoComplete="off" /></label>
            <div className="row"><button className="btn primary sm" onClick={saveHook}>保存する</button>{secret.webhook_url && <span className="st yes">接続済み</span>}</div>
            <p className="hint">このURLを知っている人は誰でもそのチャンネルに投稿できます。管理者以外には見えないように保存されます。</p>
          </section>
        )}
      <CardsToggle circle={circle} />
      <CircleDangerZone circle={circle} />
    </div>
  );
}

type Sched = { at: Date; text: string };
function scheduled(circle: Circle, data: ReturnType<typeof useApp>['data']): Sched[] {
  const out: Sched[] = [];
  const now = new Date();
  const lim = new Date(now.getTime() + 14 * 864e5);
  const push = (a: Date, text: string) => { if (a > now && a < lim) out.push({ at: a, text }); };
  const members = data.members.filter(m => m.circle_id === circle.id);
  const nag = (has: (u: string) => boolean) => members.filter(m => !has(m.user_id)).map(m => '@' + firstName(nameOf(data, m.user_id))).join(' ');
  for (const e of data.events.filter(x => x.circle_id === circle.id && x.audience_all)) {
    const body = `「${e.title}」（${fmt(e.date)} ${tm(e.start_time, e.end_time)}${e.place ? '・' + e.place : ''}）。参加 ${yesCount(data, e.id)}人${e.capacity ? `／定員${e.capacity}人` : ''}`;
    const before = (daysBefore: number, h: number) => { const a = parse(e.date); a.setDate(a.getDate() - daysBefore); a.setHours(h, 0); return a; };
    if (circle.notify_week_before) push(before(7, 12), `📆 1週間後は${body}`);
    if (circle.notify_3days_before) push(before(3, 12), `📆 3日後は${body}`);
    if (circle.notify_day_before) push(before(1, 20), `⏰ 明日は${body}`);
    if (circle.notify_day_of && (!e.start_time || e.start_time > '08:00')) push(before(0, 8), `☀️ 今日は${body}`);
    if (circle.notify_hour_before && e.start_time) push(new Date(at(e.date, e.start_time).getTime() - 36e5), `⏰ まもなく「${e.title}」が始まります（${e.start_time}〜）`);
    if (circle.notify_nudge && e.rsvp_by) {
      const a = parse(e.rsvp_by); a.setDate(a.getDate() - 1); a.setHours(20, 0);
      const w = nag(u => data.responses.some(r => r.event_id === e.id && r.user_id === u));
      if (w) push(a, `🙋「${e.title}」の出欠締め切りは明日です。まだの人：${w}`);
    }
  }
  if (circle.notify_nudge) {
    for (const p of data.polls.filter(x => x.circle_id === circle.id && x.audience_all && x.deadline && !votingClosed(x))) {
      const w = nag(u => answered(data, p, u));
      if (w) push(new Date(new Date(p.deadline!).getTime() - 864e5), `🙋「${p.title}」の回答締め切りが近づいています（${fmtDT(new Date(p.deadline!))}まで）。まだの人：${w}`);
    }
  }
  return out.sort((a, b) => a.at.getTime() - b.at.getTime());
}

const TOGGLES: [keyof Circle, string, string][] = [
  ['notify_new_event', '新しい予定を投稿する', '予定が作られたら、日時と場所をチャンネルに流します'],
  ['notify_new_poll', '都合を聞く・投票の開始を知らせる', '新しい「都合を聞く」や投票ができたら知らせます'],
  ['notify_week_before', '1週間前にリマインドする', '1週間前の12時に、予定と参加予定の人を流します'],
  ['notify_3days_before', '3日前にリマインドする', '3日前の12時に流します'],
  ['notify_day_before', '前日の夜にリマインドする', '前日20時に、翌日の予定と参加予定の人を流します'],
  ['notify_day_of', '当日の朝にリマインドする', '当日の朝8時に流します（8時より前に始まる予定は除く）'],
  ['notify_hour_before', '始まる1時間前にリマインドする', '開始時刻が決まっている予定だけ'],
  ['notify_nudge', '締め切り前日に、未回答の人へ声をかける', '出欠や都合を聞く・投票の締め切り前日に、まだの人をメンションします'],
];

export function NotifyTab({ circle }: { circle: Circle }) {
  const { data, reload, toast } = useApp();
  const role = roleIn(data, circle.id);
  const [log, setLog] = useState<Notification[]>([]);
  const [channel, setChannel] = useState(circle.notify_channel);
  useEffect(() => {
    supabase().from('notifications').select('id,circle_id,body,created_at,sent_at').eq('circle_id', circle.id)
      .order('created_at', { ascending: false }).limit(15).then(({ data: d }) => setLog((d as Notification[]) || []));
  }, [circle.id, data]);
  async function update(patch: Partial<Circle>) {
    const { error } = await supabase().from('circles').update(patch).eq('id', circle.id);
    if (error) return toast(errMsg(error));
    await reload();
    toast('お知らせの設定を保存しました');
  }
  const sc = scheduled(circle, data);
  return (
    <>
      {role === 'admin' ? (
        <section className="panel">
          <h2>Discordへのお知らせ設定</h2>
          <p className="muted" style={{ margin: 0, fontSize: 14 }}>「つどいBot」が、サークルのDiscordチャンネルに自動で投稿します。投稿先は「メンバー・招待」タブの「Discordとつなぐ」で設定します。</p>
          <label>投稿先チャンネルの名前（表示用）<input type="text" value={channel} maxLength={30} onChange={e => setChannel(e.target.value)} onBlur={() => channel !== circle.notify_channel && update({ notify_channel: channel || '#イベント告知' })} /></label>
          <div className="tg">
            {TOGGLES.map(([k, l, s]) => (
              <label key={k}><input type="checkbox" checked={!!circle[k]} onChange={e => update({ [k]: e.target.checked } as Partial<Circle>)} /><span>{l}</span><small>{s}</small></label>
            ))}
          </div>
        </section>
      ) : <p className="hint">お知らせの設定は、サークルの管理者が変えられます。投稿先：{circle.notify_channel}</p>}
      {role === 'admin' && <ExtraChannels circle={circle} />}
      <div className="cols">
        <section className="panel">
          <h2>これから送るお知らせ</h2>
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>2週間先までの予定です。設定を変えるとすぐ反映されます。見せる相手を絞った予定や「都合を聞く」は、チャンネルには流れません。</p>
          <div>{sc.length ? sc.map((s, i) => <div className="sched" key={i}><span className="dt">{fmtDT(s.at)}</span><p>{s.text}</p></div>)
            : <div className="empty">予定されているお知らせはありません。</div>}</div>
        </section>
        <section className="panel">
          <h2>送ったお知らせ</h2>
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>{circle.notify_channel} に投稿した内容です。</p>
          <div className="feed">
            {log.length ? log.map(l => (
              <div className="dmsg" key={l.id}>
                <div className="dh"><span className="avatar bot" style={{ width: 26, height: 26, fontSize: 12 }}>つ</span><b>つどいBot</b><small>{fmtDT(new Date(l.created_at))}{!l.sent_at && '・送信待ち'}</small></div>
                <div className="dt">{l.body}</div>
              </div>
            )) : <div className="empty">まだありません。</div>}
          </div>
        </section>
      </div>
    </>
  );
}


/** 追加の告知チャンネル（予定を作るときに選ぶと、最初のお知らせをそこにも送る）。管理者だけ */
type Channel = { id: string; name: string; webhook_url: string };
function ExtraChannels({ circle }: { circle: Circle }) {
  const { toast } = useApp();
  const [list, setList] = useState<Channel[] | null | 'missing'>(null);
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  async function load() {
    const { data: d, error } = await supabase().from('circle_channels').select('id,name,webhook_url').eq('circle_id', circle.id).order('created_at');
    if (error) return setList(/circle_channels|schema cache|does not exist|Could not find/i.test(error.message) ? 'missing' : []);
    setList((d as Channel[]) || []);
  }
  useEffect(() => { load(); }, [circle.id]); // eslint-disable-line react-hooks/exhaustive-deps
  async function add(ev: React.FormEvent) {
    ev.preventDefault();
    const n = name.trim(), u = url.trim();
    if (!n) return toast('チャンネルの名前を入れてください');
    if (!/^https:\/\/(discord\.com|discordapp\.com|ptb\.discord\.com|canary\.discord\.com)\/api\/webhooks\//.test(u)) return toast('DiscordのWebhook URLを貼り付けてください（https://discord.com/api/webhooks/… で始まるもの）');
    setBusy(true);
    const { error } = await supabase().from('circle_channels').insert({ circle_id: circle.id, name: n, webhook_url: u });
    setBusy(false);
    if (error) return toast(errMsg(error));
    setName(''); setUrl('');
    toast(`「${n}」を追加しました`);
    load();
  }
  async function remove(c: Channel) {
    const { error } = await supabase().from('circle_channels').delete().eq('id', c.id);
    if (error) return toast(errMsg(error));
    toast(`「${c.name}」を外しました`);
    load();
  }
  if (list === 'missing') {
    return <section className="panel"><h2>📣 追加の告知チャンネル</h2><p className="note" style={{ margin: 0 }}>この機能は、データベースの更新（supabase/migrations/0030_discord_channels.sql）のあとで使えます。</p></section>;
  }
  return (
    <section className="panel xch">
      <h2>📣 追加の告知チャンネル</h2>
      <p className="muted" style={{ margin: 0, fontSize: 14 }}>基本の投稿先のほかに、チャンネルを登録できます。予定を作るときにチャンネルを選ぶと、最初のお知らせ（新しい予定）だけを、そのチャンネルにも同時に投稿します。</p>
      {list === null ? <p className="muted">読み込み中…</p> : list.length === 0 ? <p className="muted" style={{ margin: 0 }}>まだありません。</p> : (
        <div className="xch-list">
          {list.map(c => (
            <div className="xch-row" key={c.id}>
              <b>{c.name}</b><small className="muted">…{c.webhook_url.slice(-6)}</small>
              <ArmButton className="btn sm ghost" armedLabel="もう一度押すと外す" onConfirm={() => remove(c)}>外す</ArmButton>
            </div>
          ))}
        </div>
      )}
      <form className="xch-add" onSubmit={add}>
        <label>チャンネルの名前（表示用）<input type="text" value={name} maxLength={40} onChange={e => setName(e.target.value)} placeholder="例：#集会のお知らせ" /></label>
        <label>そのチャンネルのWebhook URL<input type="text" value={url} onChange={e => setUrl(e.target.value)} placeholder="https://discord.com/api/webhooks/…" autoComplete="off" /></label>
        <button className="btn primary sm" disabled={busy}>追加する</button>
      </form>
      <p className="hint">Webhook URLの作り方は、基本の投稿先と同じです（チャンネルの設定 →「連携サービス」→「ウェブフック」→「新しいウェブフック」→「ウェブフックURLをコピー」）。URLは管理者にしか見えません。予定を作る人には、チャンネルの名前だけが見えます。</p>
    </section>
  );
}
