import type { Data, EventRow, Poll, Status } from './types';

export const WD = ['日', '月', '火', '水', '木', '金', '土'];
export const REACTIONS = ['👍', '🎉', '😂', '🙏', '👀', '🔥'];
export const TIMES = Array.from({ length: 96 }, (_, i) => `${p2(Math.floor(i / 4))}:${p2((i % 4) * 15)}`);
export const REPEAT: Record<string, [string, number]> = { weekly: ['毎週', 7], biweekly: ['隔週', 14], monthly: ['毎月', 0] };
/** 予定のアイコン：選んだもの、なければボイスチャット🎧・上映会🎬・それ以外⭐ */
export const EVENT_ICONS = ['⭐', '🔔', '🍵', '☕', '🍽️', '🍻', '🎂', '🎉', '🎤', '🎵', '🎮', '🎲', '📚', '🎨', '📷', '🎬', '🎧', '🚶', '🏃', '🎢', '✈️', '♨️', '🛍️', '💼', '🗣️'];
export function eventIcon(e: { icon?: string | null; type: string; movie_card_id?: string | null }) {
  return e.icon || (e.type === 'vc' ? '🎧' : e.movie_card_id ? '🎬' : '⭐');
}
/** その日が「第何◯曜日」か。最後の週なら last=true */
export function nthWeekday(date: string) {
  const d = parse(date);
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  return { nth: Math.ceil(d.getDate() / 7), wd: d.getDay(), last: d.getDate() + 7 > last };
}
/** 「毎月 第◯◯曜日」の決め方。nth は 1〜4、または 5 = 最終 */
export type NthRule = { nth: number; wd: number };
/** 繰り返しの名前（Discordのお知らせ・予定の印に使う） */
export function repeatLabel(rep: string, rule?: NthRule) {
  if (rep === 'monthly_nth' && rule) return rule.nth === 5 ? `毎月最終${WD[rule.wd]}曜` : `毎月第${rule.nth}${WD[rule.wd]}曜`;
  return REPEAT[rep]?.[0] || '';
}
/** 繰り返しで作る日付。「毎月 第◯◯曜日」は、始める日より前の回はとばす */
export function repeatDates(start: string, rep: string, n: number, rule?: NthRule): string[] {
  const s = parse(start);
  const out: string[] = [];
  if (rep === 'monthly_nth' && rule) {
    for (let k = 0; out.length < n && k < n + 2; k++) {
      const y = s.getFullYear(), m = s.getMonth() + k;
      const first = new Date(y, m, 1);
      const firstWd = (rule.wd - first.getDay() + 7) % 7 + 1; // その月の最初の◯曜日
      const days = new Date(y, m + 1, 0).getDate();
      let day = firstWd + (Math.min(rule.nth, 4) - 1) * 7;
      if (rule.nth === 5) while (day + 7 <= days) day += 7;
      const d = iso(new Date(y, m, day));
      if (d >= start) out.push(d);
    }
    return out;
  }
  for (let k = 0; k < n; k++) {
    if (rep === 'monthly') {
      // 31日などがない月は、その月の最後の日にする
      const y = s.getFullYear(), m = s.getMonth() + k;
      const days = new Date(y, m + 1, 0).getDate();
      out.push(iso(new Date(y, m, Math.min(s.getDate(), days))));
    } else {
      const d = new Date(s); d.setDate(d.getDate() + (REPEAT[rep]?.[1] || 0) * k); out.push(iso(d));
    }
  }
  return out;
}
/** 同じサークルで、時間が重なる予定（時刻なしの予定は、その日いっぱいとみなす） */
export function circleClashes(data: Data, circleId: string, date: string, start: string | null, end: string | null, exclude: Set<string>) {
  const range = (a: string | null, b: string | null): [number, number] => {
    if (!a) return [0, 24 * 60];
    const s0 = mins(a); let e0 = b ? mins(b) : s0 + 60;
    if (e0 <= s0) e0 += 24 * 60;
    return [s0, e0];
  };
  const [s1, e1] = range(start, end);
  return data.events.filter(x => x.circle_id === circleId && x.date === date && !exclude.has(x.id) && (() => {
    const [s2, e2] = range(x.start_time, x.end_time);
    return s1 < e2 && s2 < e1;
  })());
}

export function p2(n: number) { return String(n).padStart(2, '0'); }
export function iso(d: Date) { return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`; }
export function today() { return iso(new Date()); }
export function off(n: number) { const t = new Date(); t.setHours(0, 0, 0, 0); t.setDate(t.getDate() + n); return iso(t); }
export function parse(s: string) { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); }
export function fmt(s: string) { const d = parse(s); return `${d.getMonth() + 1}月${d.getDate()}日(${WD[d.getDay()]})`; }
export function hm(t: string | null | undefined) { return t ? t.slice(0, 5) : ''; }
export function tm(a: string | null, b: string | null) { return a ? (b ? `${hm(a)}–${hm(b)}` : `${hm(a)}〜`) : '終日'; }
export function mins(t: string) { const [h, m] = t.split(':').map(Number); return h * 60 + m; }
/** その日の時刻（時刻なしなら23:59）をローカル時刻の Date にする */
export function at(d: string, t?: string | null) { const x = parse(d); if (t) { const [h, m] = t.split(':').map(Number); x.setHours(h, m); } else x.setHours(23, 59); return x; }
export function fmtDT(x: Date) { return `${x.getMonth() + 1}月${x.getDate()}日(${WD[x.getDay()]}) ${p2(x.getHours())}:${p2(x.getMinutes())}`; }
export function left(x: Date) {
  const ms = x.getTime() - Date.now();
  if (ms <= 0) return '締め切りました';
  const h = Math.floor(ms / 36e5);
  return h < 24 ? `あと${Math.max(h, 1)}時間` : `あと${Math.floor(h / 24)}日`;
}
export function yen(n: number) { return n.toLocaleString('ja-JP') + '円'; }
export function circleVar(color: number) { return { ['--cc' as string]: `var(--c${color % 6})` } as React.CSSProperties; }
export function firstName(name: string) { return name.split(' ')[0]; }

/* ---------- 出欠 ---------- */
export function responsesOf(data: Data, eventId: string) { return data.responses.filter(r => r.event_id === eventId); }
export function myStatus(data: Data, eventId: string): Status | undefined {
  return data.responses.find(r => r.event_id === eventId && r.user_id === data.meId)?.status;
}
export function yesCount(data: Data, eventId: string) { return responsesOf(data, eventId).filter(r => r.status === 'yes').length; }
export function waitlist(data: Data, eventId: string) {
  return responsesOf(data, eventId).filter(r => r.status === 'wait').sort((a, b) => a.updated_at.localeCompare(b.updated_at)).map(r => r.user_id);
}
export function isFull(data: Data, e: EventRow) { return !!e.capacity && yesCount(data, e.id) >= e.capacity; }
export function rsvpClosed(e: EventRow) { return !!e.rsvp_by && new Date() > at(e.rsvp_by); }
/** 割り勘：10円単位で切り上げ */
export function splitFee(total: number, n: number) { return Math.ceil(total / n / 10) * 10; }
/** 割り勘で、見込み人数より参加が少ないあいだは true（金額は「見込み」で表示） */
export function feeByExpect(data: Data, e: EventRow) { return e.fee_type === 'split' && !!e.fee_expect && yesCount(data, e.id) < e.fee_expect; }
export function feePer(data: Data, e: EventRow): number | null {
  if (e.fee_type === 'per') return e.fee_amount;
  if (e.fee_type === 'split') { const n = Math.max(yesCount(data, e.id), e.fee_expect || 0); return n ? splitFee(e.fee_amount, n) : null; }
  return null;
}

/* ---------- 権限 ---------- */
export function roleIn(data: Data, circleId: string, userId = data.meId) {
  return data.members.find(m => m.circle_id === circleId && m.user_id === userId)?.role;
}
/** 自分がゲストとして入っているサークルか（ゲストは答えるだけで、作れない） */
export function isGuestIn(data: Data, circleId: string) { return roleIn(data, circleId) === 'guest'; }
/** グループだけに招待するリンク */
export function groupInviteLink(code: string) {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  return `${origin}/g/${code}`;
}
export function canManage(data: Data, x: { id?: string; circle_id: string; created_by: string | null }) {
  return x.created_by === data.meId || roleIn(data, x.circle_id) === 'admin'
    || (!!x.id && (data.eventEditors || []).some(r => r.event_id === x.id && r.user_id === data.meId));
}
/** 予定の「編集できる人」（作った人以外） */
export function editorsOf(data: Data, eventId: string) {
  return (data.eventEditors || []).filter(r => r.event_id === eventId).map(r => r.user_id);
}
export function myCircles(data: Data) {
  const ids = new Set(data.members.filter(m => m.user_id === data.meId).map(m => m.circle_id));
  return data.circles.filter(c => ids.has(c.id));
}
export function nameOf(data: Data, id: string | null | undefined) { return (id && data.profiles[id]?.display_name) || '(退会したメンバー)'; }

/* ---------- 都合を聞く・投票 ---------- */
export function pollPast(p: Poll) { return !!p.deadline && new Date() >= new Date(p.deadline); }
export function votingClosed(p: Poll) { return p.kind === 'choice' ? p.closed || pollPast(p) : !!p.decided_option_id || pollPast(p); }
/** 回答状況：日程調整は候補すべてに（その日程調整で）答えたら done、一部なら partial。投票は1つ選べば done */
export function answerState(data: Data, p: Poll, userId = data.meId): { state: 'done' | 'partial' | 'none'; answered: number; total: number } {
  if (p.kind === 'choice') {
    const v = data.votes.some(x => x.poll_id === p.id && x.user_id === userId);
    return { state: v ? 'done' : 'none', answered: v ? 1 : 0, total: 1 };
  }
  const st = data.pollStatus.find(x => x.poll_id === p.id && x.user_id === userId);
  const answered = st?.answered ?? 0;
  const total = st?.total ?? 0;
  return { state: total > 0 && answered >= total ? 'done' : answered > 0 ? 'partial' : 'none', answered, total };
}
export function answered(data: Data, p: Poll, userId = data.meId) { return answerState(data, p, userId).state === 'done'; }
/** その人がこの「都合を聞く」で答えた候補か（ほかの「都合を聞く」から引き継いだだけの空きは false） */
export function answeredHere(data: Data, pollId: string, date: string, slot: number, userId = data.meId) {
  return data.answerSlots.some(s => s.poll_id === pollId && s.user_id === userId && s.date === date && s.slot === slot);
}
export function optionsOf(data: Data, pollId: string) { return data.options.filter(o => o.poll_id === pollId).sort((a, b) => a.position - b.position); }

/* ---------- 予定の重なり ---------- */
export type Busy = { id: string; date: string; start: string | null; end: string | null; title: string; src: string };
export function busyOf(data: Data): Busy[] {
  const mine = new Set(myCircles(data).map(c => c.id));
  const a: Busy[] = data.personal.map(p => ({ id: p.id, date: p.date, start: p.start_time, end: p.end_time, title: p.title, src: '自分の予定' }));
  for (const e of data.events) {
    if (mine.has(e.circle_id) && myStatus(data, e.id) === 'yes') {
      a.push({ id: e.id, date: e.date, start: e.start_time, end: e.end_time, title: e.title, src: data.circles.find(c => c.id === e.circle_id)?.name || '' });
    }
  }
  return a;
}
function span(start: string | null, end: string | null): [number, number] {
  if (!start) return [0, 1440];
  const s = mins(start);
  let e = end ? mins(end) : s + 60;
  if (e <= s) e = s + 15;
  return [s, e];
}
export function clashes(x: { date: string; start: string | null; end: string | null }, busy: Busy[], exId?: string) {
  const [s, e] = span(x.start, x.end);
  return busy.filter(b => {
    if (b.id === exId || b.date !== x.date) return false;
    const [bs, be] = span(b.start, b.end);
    return bs < e && s < be;
  });
}
export function clashText(l: Busy[]) { return l.map(b => `「${b.title}」（${b.src}・${tm(b.start, b.end)}）`).join('、'); }

/* ---------- Googleカレンダー追加リンク ---------- */
export function gcalUrl(x: { title: string; date: string; start: string | null; end: string | null; place?: string; desc?: string }) {
  const s = x.date.replace(/-/g, '');
  let dates: string;
  if (!x.start) { const n = parse(x.date); n.setDate(n.getDate() + 1); dates = `${s}/${iso(n).replace(/-/g, '')}`; }
  else {
    const [, em] = span(x.start, x.end);
    let ed = x.date; let eh = Math.floor(em / 60);
    if (eh >= 24) { eh -= 24; const n = parse(x.date); n.setDate(n.getDate() + 1); ed = iso(n); }
    dates = `${s}T${hm(x.start).replace(':', '')}00/${ed.replace(/-/g, '')}T${p2(eh)}${p2(em % 60)}00`;
  }
  const q = new URLSearchParams({ action: 'TEMPLATE', text: x.title, dates, ctz: 'Asia/Tokyo' });
  if (x.place) q.set('location', x.place);
  if (x.desc) q.set('details', x.desc);
  return `https://calendar.google.com/calendar/render?${q.toString()}`;
}

/* ---------- 招待 ---------- */
export function inviteLink(code: string) {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  return `${origin}/join/${code}`;
}
export function inviteMessage(circleName: string, code: string) {
  return `📅「${circleName}」の予定カレンダーに招待します！\n下のリンクを押して、Discordでログインするだけで参加できます。\n${inviteLink(code)}`;
}
export function errMsg(e: unknown) {
  const m = (e as { message?: string })?.message || String(e);
  // 電波が弱い・オフラインなどで通信できなかったとき（ブラウザごとに英語の文が違う）
  if (/Failed to fetch|NetworkError|Load failed|Network request failed|fetch failed/i.test(m)) {
    return '通信できませんでした。電波のよいところで、もう一度押してください。';
  }
  if (/poll_options_slot_time/.test(m)) return 'データベースの更新（supabase/migrations/0016_free_times.sql）がまだのため、この時刻では保存できません。管理者に伝えてください。';
  if (/'icon' column|column "icon"|events\.icon|icon of 'events'/.test(m)) return 'データベースの更新（supabase/migrations/0029_event_icon.sql）がまだのため、アイコンを保存できません。管理者に伝えてください。';
  if (/parent_event_id|notify_event_people/.test(m)) return 'データベースの更新（supabase/migrations/0031_second_party.sql）がまだのため、二次会を作れません。管理者に伝えてください。';
  if (/fee_expect/.test(m)) return 'データベースの更新（supabase/migrations/0020_fee_expect.sql）がまだのため、参加見込みを保存できません。管理者に伝えてください。';
  if (/ゲストの役割は変えられません|役割が正しくありません/.test(m)) return 'データベースの更新（supabase/migrations/0021_guest_role.sql）がまだのため、ゲスト・メンバーの切り替えができません。';
  return m.replace(/^.*?ERROR:\s*/, '');
}

/* ---------- 時間帯（6区分・すき間なし） ----------
 * 時刻は15分刻みで自由に決める。時間帯は開始時刻から自動で決まり、
 * 「週で調整」の表の行と、ほかの「都合を聞く」の回答を「下書き」として使い回すときに使う。
 * 深夜（0〜6時）は、前の日の夜の続きとして扱う（日付は前の日で保存する）。 */
export const SLOTS = [
  { n: 1, label: '朝〜昼（〜12時）', short: '〜12', start: '06:00', end: '12:00' },
  { n: 2, label: '昼（12–15時）', short: '12–15', start: '12:00', end: '15:00' },
  { n: 3, label: '夕方（15–18時）', short: '15–18', start: '15:00', end: '18:00' },
  { n: 4, label: '夜（18–21時）', short: '18–21', start: '18:00', end: '21:00' },
  { n: 5, label: '夜遅め（21–24時）', short: '21–24', start: '21:00', end: '24:00' },
  { n: 6, label: '深夜（0–6時）', short: '深夜', start: '00:00', end: '06:00' },
];
export function slotOf(n: number | null | undefined) { return SLOTS.find(s => s.n === n); }
/** 時刻が時間帯の中に収まっているか（データベースの slot_time_ok と同じ判定）。終わりは時間帯をはみ出してよい */
export function slotTimeOk(n: number | null, start: string | null, end: string | null) {
  const s = slotOf(n);
  if (!s || (!start && !end)) return true;
  if (!start) return false;
  return start >= s.start && start < s.end && (!end || end > start);
}
/** 開始時刻から時間帯を決める（時刻がなければ null） */
export function slotFor(start: string | null, _end?: string | null) {
  if (!start) return null;
  return SLOTS.find(s => start >= s.start && start < s.end)?.n ?? null;
}
/** 「昼・午後・夜・夜遅め」の時間（予定を作る・都合を聞くで共通） */
export const TIME_PRESETS = [
  { key: 'noon', label: '昼', start: '12:00', end: '15:00' },
  { key: 'aft', label: '午後', start: '15:00', end: '18:00' },
  { key: 'eve', label: '夜', start: '19:00', end: '21:00' },
  { key: 'late', label: '夜遅め', start: '21:00', end: '23:00' },
] as const;
/** 15分刻みの時刻（0:00〜23:45） */
export const QUARTERS = Array.from({ length: 96 }, (_, i) => `${p2(Math.floor(i / 4))}:${p2((i % 4) * 15)}`);
/** 画面で入れた「日付と時刻」を、保存する形（日付・時間帯）にする。0〜6時は前の日の深夜として保存 */
export function toOptionRow(date: string, start: string, end: string) {
  const slot = slotFor(start);
  let d = date;
  if (slot === 6) { const x = parse(date); x.setDate(x.getDate() - 1); d = iso(x); }
  return { date: d, slot, start_time: start || null, end_time: start ? end || null : null };
}
/** 保存されている候補を、画面で入れる形（実際の日付と時刻）に戻す */
export function fromOptionRow(o: { date: string | null; slot: number | null; start_time: string | null; end_time: string | null }) {
  const w = optionWhen(o);
  return { date: w.date, start: hm(o.start_time) || (slotOf(o.slot)?.start ?? ''), end: hm(o.end_time) || '' };
}
/** 都合を聞く候補の、実際の日付・時刻と表示用の文字。深夜の時間帯は次の日の日付で表す */
export function optionWhen(o: { date: string | null; slot: number | null; start_time: string | null; end_time: string | null }) {
  const s = slotOf(o.slot);
  const d = o.date!;
  if (!s) return { date: d, start: o.start_time, end: o.end_time, label: `${fmt(d)} ${hm(o.start_time) || '時間未定'}` };
  let real = d;
  if (s.n === 6) { const x = parse(d); x.setDate(x.getDate() + 1); real = iso(x); }
  const time = o.start_time ? `${hm(o.start_time)}${o.end_time ? '–' + hm(o.end_time) : '〜'}` : s.label;
  return {
    date: real,
    start: o.start_time || s.start,
    end: o.start_time ? o.end_time : (s.end === '24:00' ? '23:59' : s.end),
    label: `${fmt(real)} ${time}`,
  };
}

/* ---------- 見せる相手 ---------- */
import type { Audience } from './types';
export const AUDIENCE_ALL: Audience = { all: true, users: [], groups: [] };
/** 見せる相手全員（サークル全員なら全メンバー） */
export function audienceUsers(data: Data, kind: 'poll' | 'event', x: { id: string; circle_id: string; audience_all: boolean }) {
  // 「サークルのみんな」にゲストは入らない
  if (x.audience_all) return data.members.filter(m => m.circle_id === x.circle_id && m.role !== 'guest').map(m => m.user_id);
  return data.audiences[`${kind}:${x.id}`] || [];
}
/** 保存されている見せる相手の指定 */
export function audienceOf(data: Data, kind: 'poll' | 'event', x: { id: string; audience_all: boolean }): Audience {
  if (x.audience_all) return { ...AUDIENCE_ALL };
  const rows = kind === 'poll' ? data.pollAudience.filter(a => a.poll_id === x.id) : data.eventAudience.filter(a => a.event_id === x.id);
  return { all: false, users: rows.filter(r => r.user_id).map(r => r.user_id!), groups: rows.filter(r => r.group_id).map(r => r.group_id!) };
}
/** 「サークル全員」や「グループ「内輪」、佐藤 みさき」のような説明 */
export function audienceText(data: Data, kind: 'poll' | 'event', x: { id: string; audience_all: boolean }) {
  const a = audienceOf(data, kind, x);
  if (a.all) return 'サークル全員';
  const groups = a.groups.map(g => { const gr = data.groups.find(y => y.id === g); return gr ? `グループ「${gr.name}」` : '非公開のグループ'; });
  return [...groups, ...a.users.map(u => nameOf(data, u))].join('、') || '作成者だけ';
}

/* ---------- 空き予定 ---------- */
/** その日・その時間帯の空きのうち、自分に見えているもの（見せる相手に入っている人だけ） */
export function availFor(data: Data, date: string, slot: number, people?: string[]) {
  return data.availability.filter(a => a.date === date && a.slot === slot && (!people || people.includes(a.user_id)));
}
export function myAvail(data: Data, date: string, slot: number) {
  return data.availability.find(a => a.date === date && a.slot === slot && a.user_id === data.meId);
}
/** 自分の空きを、いまどう見せているか（この「都合を聞く」の文脈で） */
export function myShareState(data: Data, availId: string, pollId: string) {
  const a = data.availability.find(x => x.id === availId);
  const shares = data.availShares.filter(s => s.availability_id === availId);
  if (a?.private || !shares.length) return { kind: 'self' as const, users: [] as string[], groups: [] as string[] };
  if (shares.some(s => s.poll_id === pollId)) return { kind: 'poll' as const, users: [] as string[], groups: [] as string[] };
  const users = shares.filter(s => s.user_id).map(s => s.user_id!);
  const groups = shares.filter(s => s.group_id).map(s => s.group_id!);
  if (users.length || groups.length) return { kind: 'listed' as const, users, groups };
  return { kind: 'other' as const, users, groups };
}

/* ---------- 日程調整ごとの回答と、自分だけの下書き ---------- */
/** その日程調整の、その枠への回答（見せる相手に入っている人の分） */
export function pollAnswersAt(data: Data, pollId: string, date: string, slot: number, people?: string[]) {
  return data.answerSlots.filter(s => s.poll_id === pollId && s.date === date && s.slot === slot && (!people || people.includes(s.user_id)));
}
export function myAnswerHere(data: Data, pollId: string, date: string, slot: number) {
  return data.answerSlots.find(s => s.poll_id === pollId && s.user_id === data.meId && s.date === date && s.slot === slot)?.value;
}
/** ほかの「都合を聞く」で答えた、同じ日・時間帯の自分の空き（この「都合を聞く」ではまだ答えていないときだけ。本人にしか見えない） */
export function myDraft(data: Data, pollId: string, date: string, slot: number) {
  if (myAnswerHere(data, pollId, date, slot)) return undefined;
  return myAvail(data, date, slot)?.value;
}

/** これからの予定のうち、自分に見えていて出欠をまだ答えていないもの */
export function rsvpPending(data: Data) {
  const mine = new Set(myCircles(data).map(c => c.id));
  const t = off(0);
  return data.events.filter(e => mine.has(e.circle_id) && e.date >= t && !myStatus(data, e.id) && !rsvpClosed(e))
    .sort((a, b) => (a.date + (a.start_time || '')).localeCompare(b.date + (b.start_time || '')));
}
