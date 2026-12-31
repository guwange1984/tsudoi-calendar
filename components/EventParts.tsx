'use client';
import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase/client';
import { emptyChatTrash } from '@/lib/chatTrash';
import { useChatLive } from '@/lib/chatLive';
import type { Audience, EventRow, MovieCard } from '@/lib/types';
import {
  AUDIENCE_ALL, TIME_PRESETS, REACTIONS, at, circleClashes, nthWeekday, repeatDates, repeatLabel, WD, type NthRule, audienceOf, audienceText, audienceUsers, busyOf, slotFor, canManage, circleVar, clashText, clashes, editorsOf, EVENT_ICONS, eventIcon, errMsg, feeByExpect, roleIn, feePer, splitFee, fmt, gcalUrl, hm, isFull,
  iso, left, myCircles, myStatus, nameOf, off, parse, responsesOf, rsvpClosed, tm, waitlist, yen, yesCount,
} from '@/lib/util';
import { ArmButton, Avatar, copyText, useApp } from './ctx';
import { eventShareText } from '@/lib/share';
import { TimeSelect } from './Calendar';
import { AudiencePicker, LimitedBadge, audienceError, saveAudience } from './Audience';
import { CardView } from './Cards';
import { PollForm } from './PollParts';
import { ChatBox, type ChatMsg } from './Chat';

type Extra = {
  reactions: { user_id: string; emoji: string }[];
  comments: ChatMsg[];
  payments: { user_id: string }[];
};

export function EventModal({ id }: { id: string }) {
  const { data, reload, toast, open, close } = useApp();
  const e = data.events.find(x => x.id === id);
  const [extra, setExtra] = useState<Extra>({ reactions: [], comments: [], payments: [] });
  const [busy, setBusy] = useState(false);
  const [notifyDel, setNotifyDel] = useState(false);

  async function loadExtra() {
    const sb = supabase();
    const [r, c, p] = await Promise.all([
      sb.from('event_reactions').select('user_id,emoji').eq('event_id', id),
      sb.from('event_comments').select('*').eq('event_id', id).order('created_at'),
      sb.from('event_payments').select('user_id').eq('event_id', id),
    ]);
    setExtra({ reactions: r.data || [], comments: c.data || [], payments: p.data || [] });
  }
  useEffect(() => { loadExtra(); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  // チャットに新着があったら、予定の詳細のチャット欄も読み直す
  useChatLive(id, () => loadExtra(), 800);

  if (!e) return <EventMissing />;
  const c = data.circles.find(x => x.id === e.circle_id)!;
  const mv = myStatus(data, e.id);
  const mgr = canManage(data, e);
  const closed = rsvpClosed(e);
  const full = isFull(data, e);
  const yes = yesCount(data, e.id);
  const wl = waitlist(data, e.id);
  const rs = responsesOf(data, e.id);
  const group = (s: string) => rs.filter(r => r.status === s).map(r => nameOf(data, r.user_id));
  const noans = audienceUsers(data, 'event', e).filter(u => !rs.some(r => r.user_id === u)).map(u => nameOf(data, u));
  const cl = clashes({ date: e.date, start: e.start_time, end: e.end_time }, busyOf(data), e.id);
  const per = feePer(data, e);
  const byExp = feeByExpect(data, e);
  const yesList = rs.filter(r => r.status === 'yes').map(r => r.user_id);
  const paid = new Set(extra.payments.map(p => p.user_id));
  const series = e.series_id ? data.events.filter(x => x.series_id === e.series_id && x.date >= e.date).length : 0;
  // この予定につながる二次会・三次会…の数（消すと一緒に消える）
  const kids = (() => { let n = 0; const q = [e.id]; while (q.length && n < 50) { const id = q.shift()!; for (const k of data.events.filter(x => x.parent_event_id === id)) { n += 1; q.push(k.id); } } return n; })();
  const lock = closed && !mgr;

  async function rsvp(v: 'yes' | 'maybe' | 'no') {
    if (busy) return;
    setBusy(true);
    const next = mv === v || (v === 'yes' && mv === 'wait') ? null : v;
    const { data: res, error } = await supabase().rpc('set_rsvp', { p_event: id, p_status: next });
    setBusy(false);
    if (error) return toast(errMsg(error));
    if (res === 'wait' && mv !== 'wait') toast('満員のため、キャンセル待ちで登録しました');
    await reload();
  }
  async function react(emoji: string) {
    const sb = supabase();
    const mine = extra.reactions.some(r => r.emoji === emoji && r.user_id === data.meId);
    const { error } = mine
      ? await sb.from('event_reactions').delete().match({ event_id: id, user_id: data.meId, emoji })
      : await sb.from('event_reactions').insert({ event_id: id, user_id: data.meId, emoji });
    if (error) toast(errMsg(error));
    loadExtra();
  }
  async function togglePaid(u: string) {
    const sb = supabase();
    const { error } = paid.has(u)
      ? await sb.from('event_payments').delete().match({ event_id: id, user_id: u })
      : await sb.from('event_payments').insert({ event_id: id, user_id: u });
    if (error) toast(errMsg(error));
    loadExtra();
  }
  async function del(all: boolean) {
    const sb = supabase();
    // 削除をDiscordにお知らせするときは、お知らせと削除を一度に行う（つづきの会も一緒に消える）
    if (notifyDel && e!.audience_all) {
      const r = await sb.rpc('notify_event_change', { p_event: id, p_kind: 'delete', p_all: all && !!e!.series_id });
      if (r.error) return toast(/notify_event_change|schema cache|Could not find/i.test(r.error.message) ? '削除のお知らせは、データベースの更新（0035）のあとで使えます。チェックを外すと、お知らせなしで削除できます' : errMsg(r.error));
      void emptyChatTrash();
      close();
      await reload();
      toast(`${all ? '以降の繰り返しを' : '予定を'}削除しました。Discordにお知らせします（5分以内に流れます）`);
      return;
    }
    // つづきの会（二次会・三次会…）を先に消す（データベースの決まりが「まとめて消える」になっていなくても消えるように）
    const roots = all && e!.series_id ? data.events.filter(x => x.series_id === e!.series_id && x.date >= e!.date).map(x => x.id) : [id];
    const desc: string[] = [];
    const q0 = [...roots];
    while (q0.length && desc.length < 200) { const cur = q0.shift()!; for (const k of data.events.filter(x => x.parent_event_id === cur)) { desc.push(k.id); q0.push(k.id); } }
    if (desc.length) await sb.from('events').delete().in('id', desc);
    const q = all && e!.series_id
      ? sb.from('events').delete().eq('series_id', e!.series_id).gte('date', e!.date)
      : sb.from('events').delete().eq('id', id);
    const { error } = await q;
    if (error) return toast(errMsg(error));
    // まだ残っているつづきの会（ほかの人が作ったもので、権限がなく消せなかったもの）
    let left = 0;
    if (desc.length) { const { data: rest } = await sb.from('events').select('id').in('id', desc); left = (rest as { id: string }[] | null)?.length || 0; }
    void emptyChatTrash(); // チャットの画像も消す
    close();
    await reload();
    toast(left > 0 ? `削除しました。ほかの人が作ったつづきの会（${left}件）は、権限がないため残っています`
      : all ? '以降の繰り返しをすべて削除しました' : kids > 0 ? `予定と、つづきの${kids}件を削除しました` : '予定を削除しました');
  }

  return (
    <>
      <div className="mh">
        <div className="badges">
          <span className="badge fill" style={circleVar(c.color)}>{c.name}</span>
          <span className="badge" style={circleVar(c.color)}>{e.type === 'vc' ? 'ボイスチャット' : 'イベント'}</span>
          {e.repeat_label && <span className="badge" style={{ ['--cc' as string]: 'var(--line)' }}>🔁 {e.repeat_label}</span>}
          {!e.audience_all && <LimitedBadge />}
        </div>
        <h2 className="ev-title"><span aria-hidden>{eventIcon(e)}</span>{e.title}</h2>
      </div>
      <div className="ev-info">
        <div><span className="ic" aria-hidden>📅</span><b>{fmt(e.date)} {e.start_time ? tm(e.start_time, e.end_time) : '時間未定'}</b></div>
        {e.place && <div><span className="ic" aria-hidden>📍</span><span>{e.type === 'vc' ? 'チャンネル：' : ''}{e.place}</span></div>}
        <div><span className="ic" aria-hidden>👥</span><span className="aud-chip">{e.audience_all ? 'サークルのみんな' : `🔒 ${audienceText(data, 'event', e)}（${audienceUsers(data, 'event', e).length}人）`}</span></div>
        {e.capacity && <div><span className="ic" aria-hidden>🎟</span><span>定員 {yes}/{e.capacity}人{full ? '（満員）' : ''}{wl.length ? `・キャンセル待ち${wl.length}人` : ''}</span></div>}
        {e.rsvp_by && <div><span className="ic" aria-hidden>⏰</span><span>出欠の締め切り {fmt(e.rsvp_by)}{closed ? '（締め切りました）' : `（${left(at(e.rsvp_by))}）`}</span></div>}
        {per !== null && <div><span className="ic" aria-hidden>💴</span><span>会費 1人 {byExp ? `約${yen(per)}（${e.fee_expect}人集まった場合）` : yen(per)}</span></div>}
        {(() => { const pe = e.parent_event_id ? data.events.find(x => x.id === e.parent_event_id) : undefined; return pe ? (
          <div><span className="ic" aria-hidden>↩</span><button type="button" className="linkish" onClick={() => open(<EventModal id={pe.id} />)}>{partName(chainDepth(data, pe))}：{pe.title}（{pe.start_time ? tm(pe.start_time, pe.end_time) : '時間未定'}）</button></div>
        ) : null; })()}
        {data.events.filter(x => x.parent_event_id === e.id).map(k => (
          <div key={k.id}><span className="ic" aria-hidden>🍻</span><button type="button" className="linkish" onClick={() => open(<EventModal id={k.id} />)}>{partName(chainDepth(data, e) + 1)}：{k.title}（{k.start_time ? tm(k.start_time, k.end_time) : '時間未定'}）</button></div>
        ))}
        <div className="muted small"><span className="ic" aria-hidden>✏️</span><span>作成：{nameOf(data, e.created_by)}</span></div>
      </div>
      {e.capacity && <div className={`capbar ${full ? 'full' : ''}`}><i style={{ width: `${Math.min(100, (yes / e.capacity) * 100)}%` }} /></div>}
      {cl.length > 0 && <div className="warn">⚠ {mv === 'yes' ? 'この予定は' : '参加すると'}、{clashText(cl)}と時間が{mv === 'yes' ? '重なっています' : '重なります'}。</div>}
      {e.description && <p className="desc">{e.description}</p>}
      {(() => { const card = e.movie_card_id && data.cards.find(x => x.id === e.movie_card_id); return card ? <CardView card={card} compact /> : null; })()}

      <section className="sec">
        <h3 className="sr-only">出欠</h3>
        {closed && <div className="note">出欠の締め切りを過ぎました。{mgr ? '管理者・作成者は変更できます。' : '変更したいときは作成者に連絡してください。'}</div>}
        <div className="rsvp">
          <button className={`yes ${mv === 'yes' ? 'on' : ''} ${mv === 'wait' ? 'wait' : ''}`} disabled={lock || busy} onClick={() => rsvp('yes')} aria-pressed={mv === 'yes' || mv === 'wait'}>
            <span className="mk">○</span>
            {mv === 'wait' ? <>キャンセル待ち<small>{wl.indexOf(data.meId) + 1}番目・押すと取り消し</small></>
              : full && mv !== 'yes' ? <>キャンセル待ち<small>満員のため</small></> : '参加する'}
          </button>
          <button className={`maybe ${mv === 'maybe' ? 'on' : ''}`} disabled={lock || busy} onClick={() => rsvp('maybe')} aria-pressed={mv === 'maybe'}><span className="mk">△</span>未定</button>
          <button className={`no ${mv === 'no' ? 'on' : ''}`} disabled={lock || busy} onClick={() => rsvp('no')} aria-pressed={mv === 'no'}><span className="mk">×</span>参加しない</button>
        </div>
        <ChatBox eventId={e.id} comments={extra.comments} />
        <div className="att">
          <div className="att-h"><b>👥 参加 {yes}人{e.capacity ? `／定員${e.capacity}` : ''}</b></div>
          {yesList.length > 0 ? (
            <div className="att-faces">
              {yesList.slice(0, 12).map(u => <span key={u} className="face"><Avatar p={data.profiles[u]} size={36} /><small>{nameOf(data, u).split(/[\s　]/)[0]}</small></span>)}
              {yesList.length > 12 && <span className="face more">＋{yesList.length - 12}</span>}
            </div>
          ) : <p className="muted" style={{ margin: 0, fontSize: 13 }}>まだ参加の人はいません。</p>}
        </div>
        <details className="who-more">
          <summary>ほかの回答（未定 {group('maybe').length}・参加しない {group('no').length}・まだ {noans.length}{wl.length ? `・キャンセル待ち ${wl.length}` : ''}）</summary>
        <div className="who-list">
          <div><b style={{ color: 'var(--yes)' }}>参加 {yes}{e.capacity ? `/${e.capacity}` : ''}</b><span>{group('yes').join('、') || '-'}</span></div>
          {wl.length > 0 && <div><b style={{ color: 'var(--wait)' }}>キャンセル待ち {wl.length}</b><span>{wl.map((u, i) => `${i + 1}. ${nameOf(data, u)}`).join('、')}</span></div>}
          <div><b style={{ color: 'var(--maybe)' }}>未定 {group('maybe').length}</b><span>{group('maybe').join('、') || '-'}</span></div>
          <div><b style={{ color: 'var(--no)' }}>不参加 {group('no').length}</b><span>{group('no').join('、') || '-'}</span></div>
          <div><b className="muted">まだ答えていない {noans.length}</b><span className="muted">{noans.join('、') || '-'}</span></div>
        </div>
        </details>
        {e.capacity && <p className="muted" style={{ fontSize: 13, margin: 0 }}>参加の人が取り消すと、キャンセル待ちの1番目の人が自動で参加に繰り上がり、Discordにお知らせが流れます。</p>}
      </section>

      <ChainCompare e={e} />
      {e.fee_type !== 'none' && (
        <section className="sec"><h3>会費</h3>
          <div className="fee">
            <div>
              <span className="big">{per === null ? '参加者が決まると計算されます' : byExp ? `1人 約${yen(per)}` : `1人 ${yen(per)}`}</span>
              {e.fee_type === 'split' && (byExp ? (
                <div className="muted" style={{ fontSize: 13 }}>合計 {yen(e.fee_amount)} を、参加見込み <b>{e.fee_expect}人</b>（いま参加 {yes}人）で割り勘したときの金額です。人数が増えると安くなります。</div>
              ) : (
                <div className="muted" style={{ fontSize: 13 }}>合計 {yen(e.fee_amount)} を参加 {yes}人で割り勘（10円単位で切り上げ）</div>
              ))}
            </div>
            {mv === 'yes' && <div>あなた：{paid.has(data.meId) ? <span className="st yes">支払い済み</span> : <span className="st todo">未払い</span>}</div>}
            {mgr && yesList.length > 0 && (
              <div className="paylist">
                {yesList.map(u => <label key={u}><input type="checkbox" checked={paid.has(u)} onChange={() => togglePaid(u)} />{nameOf(data, u)}</label>)}
              </div>
            )}
            {yesList.length > 0 && (
              <div className="muted" style={{ fontSize: 13 }}>
                支払い済み {yesList.filter(u => paid.has(u)).length}/{yesList.length}人
                {per !== null && `（${yen(yesList.filter(u => paid.has(u)).length * per)} / ${yen(yesList.length * per)}）`}
                {mgr && '・チェックは管理者と作成者だけが付けられます'}
              </div>
            )}
          </div>
        </section>
      )}

      <section className="sec"><h3>リアクション</h3>
        <div className="reacts">
          {REACTIONS.map(r => {
            const us = extra.reactions.filter(x => x.emoji === r).map(x => x.user_id);
            return (
              <button key={r} className={us.includes(data.meId) ? 'on' : ''} onClick={() => react(r)} title={us.map(u => nameOf(data, u)).join('、')}>
                {r}{us.length > 0 && <span>{us.length}</span>}
              </button>
            );
          })}
        </div>
      </section>

      <button type="button" className="btn add-cal" onClick={() => copyText(eventShareText(data, e, window.location.origin), toast, 'コピーしました。Discordに貼り付けてください')}>📋 Discord用にコピー（説明文つき）</button>
      <a className="btn add-cal" href={gcalUrl({ title: e.title, date: e.date, start: e.start_time, end: e.end_time, place: e.place, desc: e.description })} target="_blank" rel="noopener noreferrer">📅 カレンダーに追加（Googleカレンダー）</a>

      {mgr && (
        <div className="mf">
          <span className="muted">{e.created_by === data.meId ? 'あなたが作成した予定です' : roleIn(data, e.circle_id) === 'admin' ? '管理者として編集できます' : '編集を任されています'}</span>
          <div className="row">
            <button className="btn sm" onClick={() => open(<EventForm circleId={e.circle_id} edit={e} />)}>編集</button>
            <ArmButton armedLabel={kids > 0 ? `もう一度押すと削除（つづきの${kids}件も消えます）` : 'もう一度押すと削除'} onConfirm={() => del(false)}>{series > 1 ? 'この回を削除' : '削除'}</ArmButton>
            {series > 1 && <ArmButton onConfirm={() => del(true)}>以降{series}回を削除</ArmButton>}
          </div>
          {e.audience_all && <label className="check notify-change"><input type="checkbox" checked={notifyDel} onChange={x => setNotifyDel(x.target.checked)} />📣 削除をDiscordでお知らせする</label>}
        </div>
      )}
      {mgr && chainDepth(data, e) < 9 && (() => { const next = partName(chainDepth(data, e) + 1), cur = partName(chainDepth(data, e)); return (
        <div className="sp-box">
          <div><b>🍻 {next}</b><small>同じ日・{cur}のあとの時間で作れます。出欠は別に答えてもらいます</small></div>
          <button type="button" className="btn" onClick={() => open(<EventForm circleId={e.circle_id} parent={e} />)}>＋ {next}を作る</button>
        </div>
      ); })()}
      {mgr && (
        <div className="sp-box">
          <div><b>🔗 ゲストを招待</b><small>サークルの外の人を、この予定{data.events.some(x => x.parent_event_id === e.id) ? '（とつづきの会）' : ''}だけに呼べます</small></div>
          <button type="button" className="btn" onClick={() => open(<EventInvite e={e} />)}>この予定にゲストを招待</button>
        </div>
      )}
      {mgr && <EditorsBox e={e} series={series} />}
    </>
  );
}

/** 予定ごとのゲスト招待リンク（作った人・管理者・編集できる人） */
function EventInvite({ e }: { e: EventRow }) {
  const { data, toast } = useApp();
  const c = data.circles.find(x => x.id === e.circle_id);
  const [code, setCode] = useState<string | null>(null);
  const [err, setErr] = useState('');
  async function load(regen = false) {
    const { data: v, error } = await supabase().rpc('event_invite_code', { p_event: e.id, p_regen: regen });
    if (error) return setErr(/event_invite_code|schema cache|Could not find/i.test(error.message) ? 'この機能は、データベースの更新（supabase/migrations/0034_event_guests.sql）のあとで使えます。' : errMsg(error));
    setCode(v as string);
    if (regen) toast('新しい招待リンクを作りました。前のリンクは使えなくなりました');
  }
  useEffect(() => { load(); }, [e.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const link = code ? `${typeof window !== 'undefined' ? window.location.origin : ''}/e/${code}` : '';
  const kids = data.events.filter(x => x.parent_event_id === e.id).length;
  const guests = (data.eventGuests || []).filter(g => g.event_id === e.id).map(g => g.user_id).filter(u => roleIn(data, e.circle_id, u) === 'guest');
  const msg = `📅「${e.title}」（${fmt(e.date)} ${e.start_time ? tm(e.start_time, e.end_time) : '時間未定'}）に招待します！\n下のリンクを押して、Discordでログインするだけで参加できます（この予定${kids ? 'と二次会など' : ''}だけが見えます）。\n${link}`;
  return (
    <div className="sheet">
      <div className="mh"><h2>この予定にゲストを招待</h2><span className="muted">{e.title}・{c?.name}</span></div>
      <div className="note" style={{ fontSize: 14 }}>
        このリンクから入った人は<b>ゲスト</b>になります。
        <ul style={{ margin: '6px 0 0', paddingLeft: '1.2em' }}>
          <li>見えるのは、この予定{kids ? 'と、つながっている二次会・三次会…' : ''}だけ（あとから作った二次会にも入れます）</li>
          <li>出欠を答えたり、この予定のチャットに書き込んだりできます</li>
          <li>サークルのほかの予定や、予定を作ることはできません</li>
        </ul>
      </div>
      {err && <div className="warn">{err}</div>}
      {code ? (
        <>
          <div className="dmsg"><div className="dt" style={{ whiteSpace: 'pre-wrap' }}>{msg}</div></div>
          <div className="row">
            <button className="btn primary" onClick={() => copyText(msg, toast, '案内文をコピーしました。誘いたい人に送ってください')}>案内文をコピー</button>
            <button className="btn" onClick={() => copyText(link, toast, '招待リンクをコピーしました')}>リンクだけコピー</button>
          </div>
          <ArmButton className="btn sm ghost" armedLabel="もう一度押すと作り直す" onConfirm={() => load(true)}>リンクを作り直す（前のリンクは使えなくなります）</ArmButton>
        </>
      ) : !err && <p className="muted">リンクを作っています…</p>}
      {guests.length > 0 && <p className="muted" style={{ margin: 0, fontSize: 13 }}>この予定のゲスト：{guests.map(u => nameOf(data, u)).join('、')}</p>}
      <p className="muted" style={{ margin: 0, fontSize: 12.5 }}>すでにサークルのメンバーの人がこのリンクを押すと、メンバーのまま予定が開きます。</p>
    </div>
  );
}

/** 予定が見つからないとき（未参加・見せる相手に入っていない・削除済み）の案内 */
export function EventMissing() {
  const { data } = useApp();
  const inAny = myCircles(data).length > 0;
  return (
    <div className="ev-missing">
      <h2>この予定は見られません</h2>
      {inAny ? (
        <p className="muted">次のどれかだと思われます。<br />・まだ参加していないサークルの予定<br />・「見せる相手」に入っていない予定<br />・削除された予定<br />参加していないサークルの予定なら、そのサークルの招待リンクから参加すると見られます。</p>
      ) : (
        <p className="muted">まだサークルに参加していないため、予定が見られません。<b>管理者から届いた招待リンク</b>を押して、最後に「参加する」を押すと見られるようになります。</p>
      )}
    </div>
  );
}

/** 一次会・二次会…のつながり。depth 0 = 一次会（つながりの最初） */
export function chainDepth(data: { events: EventRow[] }, e: EventRow) {
  let d = 0, cur: EventRow | undefined = e;
  while (cur?.parent_event_id && d < 20) { cur = data.events.find(x => x.id === cur!.parent_event_id); d += 1; }
  return d;
}
function chainRoot(data: { events: EventRow[] }, e: EventRow) {
  let cur = e, n = 0;
  while (cur.parent_event_id && n < 20) { const p = data.events.find(x => x.id === cur.parent_event_id); if (!p) break; cur = p; n += 1; }
  return cur;
}
/** 一次会・二次会…の出欠を並べて見比べる（「二次会から参加」「一次会だけ」がひと目でわかる） */
function ChainCompare({ e }: { e: EventRow }) {
  const { data, open } = useApp();
  const root = chainRoot(data, e);
  // つながりの会を、何次会かの順に並べる（同じ段に複数あれば時間順）
  const parts: EventRow[] = [];
  let level: EventRow[] = [root];
  for (let d = 0; level.length && d < 10; d++) {
    parts.push(...[...level].sort((a, b) => (a.start_time || '').localeCompare(b.start_time || '')));
    const ids = new Set(level.map(x => x.id));
    level = data.events.filter(x => x.parent_event_id && ids.has(x.parent_event_id));
  }
  if (parts.length < 2) return null;
  const st = (eid: string, u: string) => responsesOf(data, eid).find(r => r.user_id === u)?.status;
  const people = [...new Set(parts.flatMap(p => responsesOf(data, p.id).filter(r => r.status === 'yes' || r.status === 'maybe' || r.status === 'wait').map(r => r.user_id)))]
    .sort((a, b) => {
      const ka = parts.findIndex(p => st(p.id, a) === 'yes'), kb = parts.findIndex(p => st(p.id, b) === 'yes');
      return (ka < 0 ? 99 : ka) - (kb < 0 ? 99 : kb) || nameOf(data, a).localeCompare(nameOf(data, b), 'ja');
    });
  const label = (p: EventRow) => partName(chainDepth(data, p));
  const first = (n: string) => n.split(/[\s　]/)[0];
  // となりの会どうしの差分
  const diffs = parts.slice(1).map((p, i) => {
    const prev = parts[i];
    const yesP = new Set(responsesOf(data, prev.id).filter(r => r.status === 'yes').map(r => r.user_id));
    const yesC = new Set(responsesOf(data, p.id).filter(r => r.status === 'yes').map(r => r.user_id));
    // 前の会は「参加」で、次の会は「参加しない」＝だけ。次の会が未定・キャンセル待ち・まだ答えていない人は分ける
    const leave = [...yesP].filter(u => st(p.id, u) === 'no');
    const undecided = [...yesP].filter(u => !yesC.has(u) && st(p.id, u) !== 'no');
    return { prev, cur: p, join: [...yesC].filter(u => !yesP.has(u)), leave, undecided, both: [...yesC].filter(u => yesP.has(u)) };
  });
  const MARK: Record<string, string> = { yes: '○', maybe: '△', no: '×', wait: '待' };
  return (
    <section className="chain-cmp">
      <h3>🍻 一次会・二次会の参加くらべ</h3>
      <div className="cc-sum">
        {diffs.map(d => (
          <div key={d.cur.id} className="cc-diff">
            <div><b className="cc-tag join">{label(d.cur)}から参加 {d.join.length}人</b><span>{d.join.map(u => first(nameOf(data, u))).join('、') || '—'}</span></div>
            <div><b className="cc-tag leave">{label(d.prev)}だけ {d.leave.length}人</b><span>{d.leave.map(u => first(nameOf(data, u))).join('、') || '—'}</span></div>
            <div><b className="cc-tag both">両方 {d.both.length}人</b><span>{d.both.map(u => first(nameOf(data, u))).join('、') || '—'}</span></div>
            {d.undecided.length > 0 && <div><b className="cc-tag undecided">{label(d.cur)}は未定・まだ {d.undecided.length}人</b><span>{d.undecided.map(u => `${first(nameOf(data, u))}${st(d.cur.id, u) === 'maybe' ? '（未定）' : st(d.cur.id, u) === 'wait' ? '（待ち）' : '（まだ）'}`).join('、')}</span></div>}
          </div>
        ))}
      </div>
      <div className="tw">
        <table className="cc-table">
          <thead><tr><th>名前</th>{parts.map(p => (
            <th key={p.id} className={p.id === e.id ? 'cur' : ''}>
              <button type="button" className="linkish" onClick={() => p.id !== e.id && open(<EventModal id={p.id} />)}>{label(p)}</button>
              <small>○{responsesOf(data, p.id).filter(r => r.status === 'yes').length}</small>
            </th>
          ))}</tr></thead>
          <tbody>{people.map(u => (
            <tr key={u}><td>{nameOf(data, u)}</td>{parts.map(p => { const v = st(p.id, u); return <td key={p.id} className={`v-${v || 'none'} ${p.id === e.id ? 'cur' : ''}`}>{v ? MARK[v] : ''}</td>; })}</tr>
          ))}</tbody>
        </table>
      </div>
      <p className="muted" style={{ margin: 0, fontSize: 12 }}>○ 参加・△ 未定・× 参加しない・空欄 まだ答えていない。「から参加」「両方」は「参加」と答えた人、「だけ」は次の会に「参加しない」と答えた人で数えています。</p>
    </section>
  );
}

const KANJI = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];
export function partName(depth: number) { return `${KANJI[Math.min(depth, 9)]}次会`; }

/** 二次会の開始：一次会の終わり（なければ開始の2時間後、時刻なしなら21:00） */
function secondStart(e: EventRow) { return e.end_time ? hm(e.end_time) : e.start_time ? addHours(hm(e.start_time), 2) : '21:00'; }
function addHours(t: string, h: number) { const [a, b] = t.split(':').map(Number); const m = Math.min(a * 60 + b + h * 60, 23 * 60 + 45); return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; }

/** 予定の「編集できる人」：作った人・管理者・編集できる人が、あとから足したり外したりする */
function EditorsBox({ e, series }: { e: EventRow; series: number }) {
  const { data, reload, toast } = useApp();
  const eds = editorsOf(data, e.id);
  const cands = audienceUsers(data, 'event', e)
    .filter(u => u !== e.created_by && !eds.includes(u) && roleIn(data, e.circle_id, u) && roleIn(data, e.circle_id, u) !== 'guest')
    .sort((a, b) => nameOf(data, a).localeCompare(nameOf(data, b), 'ja'));
  const [pick, setPick] = useState('');
  const [all, setAll] = useState(true);
  const [busy, setBusy] = useState(false);
  async function setEditor(u: string, on: boolean) {
    if (busy || !u) return;
    setBusy(true);
    const { error } = await supabase().rpc('set_event_editor', { p_event: e.id, p_user: u, p_on: on, p_series: series > 1 && all });
    setBusy(false);
    if (error) return toast(/set_event_editor|schema cache|Could not find/i.test(error.message) ? 'この機能は、データベースの更新（supabase/migrations/0028_event_editors.sql）のあとで使えます' : errMsg(error));
    setPick('');
    await reload();
    toast(on ? `${nameOf(data, u)}さんが、この予定を編集できるようになりました` : `${nameOf(data, u)}さんを、編集できる人から外しました`);
  }
  return (
    <details className="editors">
      <summary>✏️ 編集できる人（{1 + eds.length}人）<small>あとから、ほかのメンバーに編集を任せられます</small></summary>
      <div className="ed-list">
        <div className="ed-row"><Avatar p={data.profiles[e.created_by || '']} size={26} /><span>{nameOf(data, e.created_by)}</span><span className="st yes">作った人</span></div>
        {eds.map(u => (
          <div className="ed-row" key={u}>
            <Avatar p={data.profiles[u]} size={26} /><span>{nameOf(data, u)}{u === data.meId && <span className="muted">（あなた）</span>}</span>
            <ArmButton className="btn sm ghost" armedLabel="もう一度押すと外す" onConfirm={() => setEditor(u, false)}>外す</ArmButton>
          </div>
        ))}
      </div>
      {cands.length > 0 ? (
        <div className="ed-add">
          <select value={pick} onChange={x => setPick(x.target.value)} aria-label="編集を任せる人">
            <option value="">編集を任せる人を選ぶ</option>
            {cands.map(u => <option key={u} value={u}>{nameOf(data, u)}</option>)}
          </select>
          <button type="button" className="btn sm primary" disabled={!pick || busy} onClick={() => setEditor(pick, true)}>追加する</button>
          {series > 1 && <label className="check"><input type="checkbox" checked={all} onChange={x => setAll(x.target.checked)} />この回以降の繰り返し（{series}回）すべてに</label>}
        </div>
      ) : <p className="muted" style={{ margin: 0, fontSize: 13 }}>ほかに選べるメンバーはいません。</p>}
      <p className="muted" style={{ margin: 0, fontSize: 12 }}>編集できる人は、作った人と同じように、予定の編集・削除・会費のチェック・チャットの書き込みの削除ができます。管理者は、いつでもすべての予定を編集できます。</p>
    </details>
  );
}

// 「都合を聞く」の昼・午後・夜・夜遅めと同じ時間
const TIME_CHIPS = [...TIME_PRESETS.map(p => ({ l: `${p.label} ${p.start}〜`, s: p.start as string, e: p.end as string })), { l: '時間未定', s: '', e: '' }];

export function EventForm({ circleId, edit, date, card, parent }: { circleId: string; edit?: EventRow; date?: string; card?: MovieCard; parent?: EventRow }) {
  const { data, reload, toast, close, jump, tour, open } = useApp();
  useEffect(() => {
    if (!edit) tour('event', [{ sel: '#f-title', text: 'タイトルと日にちだけで作れます。時間や場所、くわしい設定は空欄のままでもOKです。' }]);
  }, [tour]); // eslint-disable-line react-hooks/exhaustive-deps
  const c = data.circles.find(x => x.id === circleId)!;
  const [f, setF] = useState({
    type: edit?.type || parent?.type || 'event',
    title: edit?.title || (parent ? `${chainRoot(data, parent).title.replace(/（[一二三四五六七八九十]次会）$/, '')}（${partName(chainDepth(data, parent) + 1)}）`.slice(0, 40) : card ? `推し映画「${card.title}」`.slice(0, 40) : ''),
    date: edit?.date || parent?.date || date || off(0),
    start: edit ? hm(edit.start_time) : parent ? secondStart(parent) : '19:00',
    end: edit ? hm(edit.end_time) : parent ? addHours(secondStart(parent), 2) : '21:00',
    place: edit?.place || '',
    desc: edit?.description || (card ? [card.point, card.runtime ? `上映時間：約${card.runtime}分` : '', card.caution ? `注意点：${card.caution}` : ''].filter(Boolean).join('\n').slice(0, 500) : ''),
    rep: '',
    cnt: '4',
    cap: edit?.capacity ? String(edit.capacity) : '',
    rsvpBy: edit?.rsvp_by || '',
    feeType: edit?.fee_type || 'none',
    fee: edit?.fee_amount ? String(edit.fee_amount) : '',
    feeExp: edit?.fee_expect ? String(edit.fee_expect) : '',
    syncSeries: true,
    icon: edit?.icon || (parent ? '🍻' : ''),
  });
  // 二次会も、はじめは一次会と同じ相手に見せる（二次会から参加する人もいるため）
  const [aud, setAud] = useState<Audience>(edit ? audienceOf(data, 'event', edit)
    : parent ? audienceOf(data, 'event', parent)
    : { ...AUDIENCE_ALL });
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);
  // 繰り返し・同じサークルの予定との重なりは、作る前に一度確かめる
  const [confirmSig, setConfirmSig] = useState('');
  // Discordのお知らせ：@everyone と追加のチャンネル（0030 より前は出さない）
  const [chans, setChans] = useState<{ id: string; name: string }[] | null>(null);
  const [everyone, setEveryone] = useState(false);
  const [pickCh, setPickCh] = useState<string[]>([]);
  // 予定を作るときに、二次会も一緒に作る（開始時刻を選ぶ。空なら一次会の終わり）
  const [withSecond, setWithSecond] = useState(false);
  // 予定を直したとき、Discordにお知らせするか（はじめはオフ）
  const [notifyChange, setNotifyChange] = useState(false);
  const [secondAt, setSecondAt] = useState('');
  const [secondLen, setSecondLen] = useState('120'); // 分。'' = 終わりを決めない
  useEffect(() => {
    if (edit) return;
    supabase().rpc('circle_channel_list', { p_circle: circleId }).then(({ data: d, error }) => setChans(error ? null : ((d as { id: string; name: string }[]) || [])));
  }, [circleId, edit]);
  const set = (k: keyof typeof f) => (v: string | boolean) => setF(s => ({ ...s, [k]: v }));
  const laterInSeries = edit?.series_id ? data.events.filter(x => x.series_id === edit.series_id && x.date > edit.date).length : 0;
  const cl = f.date ? clashes({ date: f.date, start: f.start || null, end: f.end || null }, busyOf(data), edit?.id) : [];
  const advOpen = !!edit && (!!edit.capacity || !!edit.rsvp_by || edit.fee_type !== 'none');
  const sat = (() => { const x = new Date(); x.setDate(x.getDate() + ((6 - x.getDay() + 7) % 7)); return iso(x); })();
  const dateChips: [string, string][] = [['今日', off(0)], ['明日', off(1)], ['今週末', sat]];

  const repOpts: [string, string][] = [['weekly', '毎週'], ['biweekly', '隔週'], ['monthly', '毎月（同じ日）'], ['monthly_nth', '毎月（第◯◯曜日）']];
  const rep = repOpts.some(([k]) => k === f.rep) ? f.rep : '';
  // 「第◯」と曜日は自分で選ぶ（はじめは、選んだ日にちに合わせておく）
  const [rule, setRule] = useState<NthRule | null>(null);
  const nw = f.date ? nthWeekday(f.date) : null;
  const curRule: NthRule = rule || { nth: nw ? (nw.nth >= 5 ? 5 : nw.nth) : 1, wd: nw ? nw.wd : 0 };
  const repDates = !edit && rep && f.date ? repeatDates(f.date, rep, parseInt(f.cnt, 10), curRule) : [];
  const curStart = f.start || null, curEnd = curStart ? f.end || null : null;
  const curDates = edit ? [f.date] : rep ? repDates : [f.date];
  const curSig = JSON.stringify([curDates, curStart, curEnd, f.title.trim()]);
  const confirming = !!confirmSig && confirmSig === curSig;

  async function submit(ev: React.FormEvent) {
    ev.preventDefault();
    if (saving) return;
    const start = f.start || null;
    const end = start ? f.end || null : null;
    if (start && end && end <= start) return setErr('終了時刻は開始時刻より後にしてください。');
    if (f.rsvpBy && f.rsvpBy > f.date) return setErr('出欠の締め切りは、予定の日より前にしてください。');
    const aErr = audienceError(aud);
    if (aErr) return setErr(aErr);
    const cap = parseInt(f.cap, 10);
    const fee = parseInt(f.fee, 10);
    const feeType = f.feeType !== 'none' && fee > 0 ? f.feeType : 'none';
    const feeExp = feeType === 'split' ? parseInt(f.feeExp, 10) : NaN;
    const row = {
      type: f.type, title: f.title.trim(), start_time: start, end_time: end, place: f.place.trim(), description: f.desc.trim(),
      capacity: cap > 0 ? cap : null, fee_type: feeType, fee_amount: feeType === 'none' ? 0 : fee,
      // 0020を実行していなくても動くように、使うとき（と、消すとき）だけ送る
      ...(feeExp > 0 ? { fee_expect: Math.min(feeExp, 500) } : edit?.fee_expect ? { fee_expect: null } : {}),
      slot: slotFor(start, end), audience_all: aud.all,
      // 0029を実行していなくても動くように、選んだとき（と、外すとき）だけ送る
      ...(f.icon ? { icon: f.icon } : edit?.icon ? { icon: null } : {}),
      // 0030：Discordの最初のお知らせに @everyone／追加のチャンネル（作るときだけ・選んだときだけ送る）
      ...(!edit && aud.all && everyone ? { notify_everyone: true } : {}),
      ...(!edit && aud.all && pickCh.length ? { notify_channels: pickCh } : {}),
      ...(card ? { movie_card_id: card.id } : {}),
      ...(parent && !edit ? { parent_event_id: parent.id } : {}),
    };
    // 作る日（繰り返しならすべての回）と、同じサークルで時間が重なる予定
    const dates = edit ? [f.date] : rep ? repDates : [f.date];
    const exclude = new Set<string>(edit ? [edit.id, ...(edit.series_id ? data.events.filter(x => x.series_id === edit.series_id).map(x => x.id) : [])] : []);
    const hits = dates.flatMap(d => circleClashes(data, circleId, d, start, end, exclude));
    const sig = JSON.stringify([dates, start, end, f.title.trim()]);
    if ((hits.length > 0 || (!edit && rep)) && confirmSig !== sig) {
      setConfirmSig(sig);
      setErr('');
      return;
    }
    setSaving(true);
    const sb = supabase();
    let error;
    if (edit) {
      const later = laterInSeries && f.syncSeries ? data.events.filter(x => x.series_id === edit.series_id && x.date > edit.date).map(x => x.id) : [];
      const ids = [edit.id, ...later];
      // 絞るときは相手を先に保存し、全員に戻すときは予定を先に保存する（途中で編集者が見られなくならないように）
      if (!aud.all) error = await saveAudience('event', ids, aud);
      if (!error) ({ error } = await sb.from('events').update({ ...row, date: f.date, rsvp_by: f.rsvpBy || null }).eq('id', edit.id));
      if (!error && later.length) ({ error } = await sb.from('events').update(row).in('id', later));
      if (!error && aud.all) error = await saveAudience('event', ids, aud);
    } else {
      const sid = rep ? crypto.randomUUID() : null;
      const label = rep ? repeatLabel(rep, curRule) : '';
      const rows = dates.map((ds, k) => {
        const d = parse(ds);
        let rb: string | null = f.rsvpBy || null;
        if (rb && ds !== f.date) { const shift = Math.round((d.getTime() - parse(f.date).getTime()) / 864e5); const r = parse(rb); r.setDate(r.getDate() + shift); rb = iso(r); }
        return { ...row, circle_id: circleId, created_by: data.meId, date: ds, rsvp_by: rb, series_id: sid, series_index: k, repeat_label: label };
      });
      const ins = await sb.from('events').insert(rows).select('id');
      error = ins.error;
      if (!error && !aud.all) error = await saveAudience('event', (ins.data || []).map((r: { id: string }) => r.id), aud);
      // 二次会も一緒に作る
      const mainId = ((ins.data || []) as { id: string }[])[0]?.id;
      if (!error && withSecond && !rep && mainId) {
        const s2 = secondAt || f.end || (start ? addHours(start, 2) : '21:00');
        const e2 = secondLen ? addHours(s2, parseInt(secondLen, 10) / 60) : '';
        const second = {
          ...row, title: `${f.title.trim()}（二次会）`.slice(0, 40), start_time: s2, end_time: e2 && e2 > s2 ? e2 : null, description: '',
          capacity: null, fee_type: 'none', fee_amount: 0, slot: slotFor(s2, e2 && e2 > s2 ? e2 : null), icon: '🍻',
          circle_id: circleId, created_by: data.meId, date: f.date, rsvp_by: f.rsvpBy || null, series_id: null, series_index: 0, repeat_label: '', parent_event_id: mainId,
        } as Record<string, unknown>;
        delete second.notify_everyone; delete second.notify_channels; delete second.fee_expect; delete second.movie_card_id;
        const ins2 = await sb.from('events').insert(second).select('id');
        error = ins2.error;
        if (!error && !aud.all) error = await saveAudience('event', ((ins2.data || []) as { id: string }[]).map(r => r.id), aud);
      }
      // 二次会を一部の人だけに見せるときは、Discordに流れないので、その人たちにプッシュ通知で知らせる
      if (!error && parent && !aud.all) for (const r of (ins.data || []) as { id: string }[]) await supabase().rpc('notify_event_people', { p_event: r.id });
    }
    // 変更をDiscordにお知らせする（チェックしたときだけ）
    let noticeErr = '';
    if (!error && edit && notifyChange && aud.all) {
      const ch: string[] = [];
      if (f.title.trim() !== edit.title) ch.push('タイトル');
      if (f.date !== edit.date) ch.push('日にち');
      if ((start || '') !== (edit.start_time ? hm(edit.start_time) : '') || (end || '') !== (edit.end_time ? hm(edit.end_time) : '')) ch.push('時間');
      if (f.place.trim() !== (edit.place || '')) ch.push('場所');
      if (f.desc.trim() !== (edit.description || '')) ch.push('説明文');
      const r = await sb.rpc('notify_event_change', { p_event: edit.id, p_kind: 'update', p_changes: ch.join('・') });
      if (r.error) noticeErr = /notify_event_change|schema cache|Could not find/i.test(r.error.message) ? '（Discordへのお知らせは、データベースの更新 0035 のあとで使えます）' : `（Discordへのお知らせは送れませんでした：${errMsg(r.error)}）`;
    }
    setSaving(false);
    if (error) return setErr(errMsg(error));
    jump(dates[0] || f.date);
    close();
    await reload();
    toast(edit ? (notifyChange && aud.all ? `予定を保存しました${noticeErr || '。Discordにお知らせします（5分以内に流れます）'}` : '予定を保存しました') : withSecond && !rep ? '予定と二次会を作りました' : parent ? (aud.all ? `${partName(chainDepth(data, parent) + 1)}を作りました` : `${partName(chainDepth(data, parent) + 1)}を作りました。見せる相手の人に通知を送りました`) : rep ? `${dates.length}回分の予定を作成しました` : '予定を作成しました');
  }

  return (
    <form onSubmit={submit} className="evform">
      <div className="mh"><h2>{edit ? '予定を編集' : parent ? `${partName(chainDepth(data, parent) + 1)}を作る` : card ? '上映会を作る' : '予定を作る'}</h2><span className="muted">{parent ? `「${parent.title}」のつづき（${partName(chainDepth(data, parent) + 1)}）です。出欠は${partName(chainDepth(data, parent))}とは別に答えてもらいます。ふつうの予定と同じように、Discordにもお知らせが流れます` : `${c.name}のカレンダーに追加されます`}{!parent && card && `。推しカード「${card.title}」と結びつき、カードは「上映予定」に移ります`}</span></div>
      <div className="fsec">
        <label className="fl" htmlFor="f-title">✏️ タイトル</label>
        <input type="text" id="f-title" required maxLength={40} autoFocus value={f.title} onChange={e => set('title')(e.target.value)} placeholder="例：ゲームの集まり" />
        <div className="seg sm" role="radiogroup" aria-label="種類">
          <label><input type="radio" name="ty" checked={f.type === 'event'} onChange={() => set('type')('event')} /><span>⭐ イベント</span></label>
          <label><input type="radio" name="ty" checked={f.type === 'vc'} onChange={() => set('type')('vc')} /><span>🎧 ボイスチャット</span></label>
        </div>
        <div className="icon-pick-wrap"><small>アイコン（横にスクロールできます）</small>
        <div className="icon-pick" role="radiogroup" aria-label="アイコン">
          <button type="button" role="radio" aria-checked={!f.icon} className={`ip ip-auto ${!f.icon ? 'on' : ''}`} onClick={() => set('icon')('')} title="おまかせ">
            {eventIcon({ type: f.type, movie_card_id: card?.id || edit?.movie_card_id })}<small>おまかせ</small>
          </button>
          {EVENT_ICONS.map(ic => (
            <button key={ic} type="button" role="radio" aria-checked={f.icon === ic} className={`ip ${f.icon === ic ? 'on' : ''}`} onClick={() => set('icon')(ic)} aria-label={`アイコン ${ic}`}>{ic}</button>
          ))}
        </div>
        </div>
      </div>
      <div className="fsec">
        <span className="fl">📅 日にち</span>
        <div className="chips">
          {dateChips.map(([l, d]) => <button key={l} type="button" className={`chip2 ${f.date === d ? 'on' : ''}`} aria-pressed={f.date === d} onClick={() => set('date')(d)}>{l}</button>)}
          <label className="chip2 datechip"><span>📅 選ぶ</span><input type="date" id="f-date" required value={f.date} onChange={e => set('date')(e.target.value)} aria-label="日にちを選ぶ" /></label>
        </div>
        <p className="picked-date">{f.date ? fmt(f.date) : '日にちを選んでください'}</p>
      </div>
      <div className="fsec">
        <span className="fl">🕖 時間</span>
        <div className="g2">
          <TimeSelect id="f-start" label="開始" value={f.start} onChange={set('start')} />
          <TimeSelect id="f-end" label="終了" value={f.end} onChange={set('end')} />
        </div>
        <div className="chips">
          {TIME_CHIPS.map(t => <button key={t.l} type="button" className={`chip2 sm ${f.start === t.s && f.end === t.e ? 'on' : ''}`} onClick={() => setF(x => ({ ...x, start: t.s, end: t.e }))}>{t.l}</button>)}
        </div>
        {cl.length > 0 && <div className="warn">⚠ {clashText(cl)}と時間が重なっています。このまま保存することもできます。</div>}
        {!edit && !parent && (
          <div className="with-second">
            <label className="check"><input type="checkbox" checked={withSecond} onChange={x => setWithSecond(x.target.checked)} disabled={!!rep} />🍻 二次会も開く</label>
            {withSecond && !rep && (
              <div className="ws-row">
                <div className="g2">
                  <TimeSelect id="f-second" label="二次会の開始" value={secondAt || (f.end || (f.start ? addHours(f.start, 2) : '21:00'))} onChange={v => setSecondAt(v)} empty="（一次会の終わり）" />
                  <label>長さ
                    <select id="f-second-len" value={secondLen} onChange={x => setSecondLen(x.target.value)}>
                      {[30, 60, 90, 120, 150, 180, 210, 240, 300, 360].map(m => <option key={m} value={m}>{m < 60 ? `${m}分` : `${Math.floor(m / 60)}時間${m % 60 ? '30分' : ''}`}</option>)}
                      <option value="">決めない</option>
                    </select>
                  </label>
                </div>
                {(() => { const s2 = secondAt || f.end || (f.start ? addHours(f.start, 2) : '21:00'); return <small className="ws-time">二次会：{s2}{secondLen ? `〜${addHours(s2, parseInt(secondLen, 10) / 60)}` : '〜'}</small>; })()}
                <small className="muted">「{(f.title.trim() || 'この予定')}（二次会）」も一緒に作ります。出欠は別に答えてもらいます</small>
              </div>
            )}
            {rep && <small className="muted">繰り返しの予定では使えません。作ったあと、予定の詳細の「＋ 二次会を作る」から作れます</small>}
          </div>
        )}
      </div>
      <div className="fsec">
        <label className="fl" htmlFor="f-place">📍 場所</label>
        <input type="text" id="f-place" maxLength={60} value={f.place} onChange={e => set('place')(e.target.value)} placeholder="例：オンライン（Discord）／ VC：#雑談" />
      </div>
      <div className="fsec">
        <label className="fl" htmlFor="f-desc">📝 説明文<small className="muted" style={{ fontWeight: 400, fontSize: 12, marginLeft: 8 }}>Discordのお知らせにも載ります</small></label>
        <textarea id="f-desc" maxLength={500} value={f.desc} onChange={e => set('desc')(e.target.value)} placeholder="内容、持ち物、集合場所、初参加の方へのひとことなど" />
        <small className="muted" style={{ textAlign: 'right' }}>{f.desc.length}/500</small>
      </div>
      <div className="fsec"><AudiencePicker data={data} circleId={circleId} value={aud} onChange={setAud} what="予定" /></div>
      {!edit && chans !== null && (
        <div className="fsec dc-opts">
          <h3 className="fh">📣 Discordのお知らせ</h3>
          {!aud.all ? <p className="muted" style={{ margin: 0, fontSize: 13 }}>「サークルのみんな」に見せる予定だけ、Discordにお知らせが流れます。</p> : (
            <>
              <label className="check"><input type="checkbox" checked={everyone} onChange={x => setEveryone(x.target.checked)} />最初のお知らせに <b>@everyone</b> を付ける</label>
              {everyone && <p className="muted warn-s" style={{ margin: 0, fontSize: 12 }}>チャンネルの全員に通知が届きます。大事なお知らせのときだけ使ってください（前日などのリマインドには付きません）。</p>}
              {chans.length > 0 && (
                <div className="dc-ch">
                  <small>ほかにも告知するチャンネル（最初のお知らせだけ）</small>
                  {chans.map(c => (
                    <label key={c.id} className="check"><input type="checkbox" checked={pickCh.includes(c.id)} onChange={x => setPickCh(cur => x.target.checked ? [...cur, c.id] : cur.filter(i => i !== c.id))} />{c.name}</label>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}
      <details className="adv fsec" open={advOpen}>
        <summary>⚙️ くわしい設定<small>定員・締め切り・繰り返し・会費など</small></summary>
        <div className="in">
          {!edit && (
            <div className="g2">
              <label>繰り返し
                <select id="f-rep" value={rep} onChange={e => set('rep')(e.target.value)}>
                  <option value="">しない</option>
                  {repOpts.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </select>
              </label>
              <label>回数
                <select id="f-cnt" value={f.cnt} onChange={e => set('cnt')(e.target.value)} disabled={!rep}>
                  {[2, 3, 4, 5, 6, 8, 10, 12].map(n => <option key={n}>{n}</option>)}
                </select>
              </label>
            </div>
          )}
          {!edit && rep === 'monthly_nth' && (
            <div className="g2">
              <label>第何週
                <select id="f-nth" value={curRule.nth} onChange={e => setRule({ ...curRule, nth: parseInt(e.target.value, 10) })}>
                  {[1, 2, 3, 4].map(n => <option key={n} value={n}>第{n}</option>)}
                  <option value={5}>最終</option>
                </select>
              </label>
              <label>曜日
                <select id="f-wd" value={curRule.wd} onChange={e => setRule({ ...curRule, wd: parseInt(e.target.value, 10) })}>
                  {WD.map((w, i) => <option key={w} value={i}>{w}曜日</option>)}
                </select>
              </label>
            </div>
          )}
          {repDates.length > 0 && (
            <p className="rep-dates"><b>作られる日（{repDates.length}回）：</b>{repDates.map(fmt).join('、')}
              {repDates[0] !== f.date && <span className="warn-s">（{fmt(f.date)}は「{repeatLabel(rep, curRule).replace(/^毎月/, '')}」ではないので、{fmt(repDates[0])}から作ります）</span>}</p>
          )}
          <div className="g2">
            <label>定員（空欄で制限なし）<input type="number" id="f-cap" min={1} max={500} inputMode="numeric" value={f.cap} onChange={e => set('cap')(e.target.value)} placeholder="例：8" /></label>
            <label>出欠の締め切り<input type="date" id="f-rsvpby" value={f.rsvpBy} onChange={e => set('rsvpBy')(e.target.value)} /></label>
          </div>
          <div className="g2">
            <label>会費
              <select id="f-feetype" value={f.feeType} onChange={e => set('feeType')(e.target.value)}>
                <option value="none">なし</option><option value="per">1人あたりの金額</option><option value="split">合計を参加者で割り勘</option>
              </select>
            </label>
            <label>金額（円）<input type="number" id="f-fee" min={0} step={100} inputMode="numeric" value={f.fee} onChange={e => set('fee')(e.target.value)} placeholder="例：4000" /></label>
          </div>
          {f.feeType === 'split' && (() => {
            const total = parseInt(f.fee, 10); const n = parseInt(f.feeExp, 10);
            return (
              <div className="g2">
                <label>参加見込み（人）<input type="number" id="f-feeexp" min={1} max={500} inputMode="numeric" value={f.feeExp} onChange={e => set('feeExp')(e.target.value)} placeholder="例：8" /></label>
                <p className="muted" style={{ margin: 0, fontSize: 12, alignSelf: 'end' }}>
                  {total > 0 && n > 0 ? `${n}人集まったら 1人 約${splitFee(total, n).toLocaleString()}円。` : ''}
                  見込みを入れると、参加が少ないうちは見込みの人数で割った金額を出します。
                </p>
              </div>
            );
          })()}
          <p className="muted" style={{ margin: 0, fontSize: 12 }}>定員を超えて「参加」を押した人は、自動でキャンセル待ちになります。</p>
        </div>
      </details>
      {edit && aud.all && (
        <label className="check notify-change"><input type="checkbox" checked={notifyChange} onChange={x => setNotifyChange(x.target.checked)} />📣 変更をDiscordでお知らせする</label>
      )}
      {laterInSeries > 0 && (
        <label className="check"><input type="checkbox" checked={f.syncSeries} onChange={e => set('syncSeries')(e.target.checked)} />このあとの繰り返し（{laterInSeries}回）にも同じ変更を反映する（日付と締め切り以外）</label>
      )}
      {!edit && !card && <button type="button" className="linkish to-poll" onClick={() => open(<PollForm circleId={circleId} />)}>日にちが決まっていないときは「みんなの都合を聞く」 ›</button>}
      <div className="err">{err}</div>
      {(() => {
        if (!confirming) return null;
        const start = curStart, end = curEnd, dates = curDates;
        const exclude = new Set<string>(edit ? [edit.id, ...(edit.series_id ? data.events.filter(x => x.series_id === edit.series_id).map(x => x.id) : [])] : []);
        const hits = dates.flatMap(d => circleClashes(data, circleId, d, start, end, exclude));
        return (
          <div className="confirm-box" role="alert">
            {!edit && rep && <p><b>🔁 {dates.length}回分の予定をまとめて作ります。</b>日付をもう一度確かめてください：{dates.map(fmt).join('、')}</p>}
            {hits.length > 0 && (
              <div>
                <p><b>⚠ 同じサークルの予定と時間が重なっています（{hits.length}件）</b></p>
                <ul>{hits.slice(0, 6).map(x => <li key={x.id}>{fmt(x.date)} {x.start_time ? tm(x.start_time, x.end_time) : '時間未定'}「{x.title}」</li>)}{hits.length > 6 && <li>ほか{hits.length - 6}件</li>}</ul>
              </div>
            )}
            <p className="muted" style={{ margin: 0 }}>よければ、下の「{edit ? 'このまま保存する' : 'このまま作る'}」を押してください。</p>
          </div>
        );
      })()}
      <div className="fa">
        <button type="button" className="btn ghost" onClick={close}>キャンセル</button>
        <button className="btn primary" disabled={saving}>{confirming ? (edit ? 'このまま保存する' : 'このまま作る') : edit ? '保存する' : card ? '上映会を作る' : '予定を作る'}</button>
      </div>
    </form>
  );
}
