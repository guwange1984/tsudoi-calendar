import { supabase } from './supabase/client';
import type { CardMark, CardTheme, MovieCard, ThemeEntry, ThemeVote, AudienceRow, AvailShare, Availability, Data, EventRow, AnswerSlot, Group, GroupMember, PollAnswer, PollStatus, ReminderPrefs, Personal, PollOption, Profile } from './types';
import { off } from './util';

const t5 = (t: string | null) => (t ? t.slice(0, 5) : null);
export const DEFAULT_PREFS: ReminderPrefs = {
  push_enabled: false, week_before: false, three_days: false, day_before: true, day_of: true, hour_before: false, poll_deadline: true,
};

/**
 * Supabase は1回の読み込みで最大1000件しか返さないので、1000件ずつ区切って最後まで読む。
 * 区切りがずれないよう、呼ぶ側で必ず並び順（order）を付けておく。
 */
const PAGE = 1000;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function all(make: () => any): Promise<{ data: any[]; error: { message: string } | null }> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const out: any[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await make().range(from, from + PAGE - 1);
    if (error) return { data: [], error };
    const rows = data || [];
    out.push(...rows);
    if (rows.length < PAGE) return { data: out, error: null };
  }
}

/** ログイン中の人が見られるデータをまとめて読み込む（アクセス制御はデータベース側で行う） */
export async function loadData(meId: string): Promise<Data> {
  const sb = supabase();
  const since = off(-120);
  const [profiles, circles, members, events, responses, polls, options, votes, personal, groups, groupMembers, pollAud, eventAud, auds, avail, shares, answers, status, aslots, prefs] = await Promise.all([
    all(() => sb.from('profiles').select('id,display_name,avatar_url').order('id')),
    all(() => sb.from('circles').select('*').order('created_at').order('id')),
    all(() => sb.from('circle_members').select('circle_id,user_id,role').order('circle_id').order('user_id')),
    all(() => sb.from('events').select('*').gte('date', since).order('date').order('id')),
    all(() => sb.from('event_responses').select('event_id,user_id,status,updated_at').order('event_id').order('user_id')),
    all(() => sb.from('polls').select('*').order('created_at', { ascending: false }).order('id')),
    all(() => sb.from('poll_options').select('*').order('id')),
    all(() => sb.from('poll_votes').select('poll_id,option_id,user_id,value').order('option_id').order('user_id')),
    all(() => sb.from('personal_events').select('*').gte('date', since).order('date').order('id')),
    all(() => sb.from('circle_groups').select('id,circle_id,owner_id,name,is_public').order('created_at').order('id')),
    all(() => sb.from('circle_group_members').select('group_id,user_id').order('group_id').order('user_id')),
    all(() => sb.from('poll_audience').select('id,poll_id,user_id,group_id').order('id')),
    all(() => sb.from('event_audience').select('id,event_id,user_id,group_id').order('id')),
    all(() => sb.rpc('my_audiences').order('kind').order('target_id').order('user_id')),
    all(() => sb.from('availability').select('id,user_id,date,slot,value,private').gte('date', since).order('id')),
    all(() => sb.from('availability_share').select('id,availability_id,poll_id,user_id,group_id').order('id')),
    all(() => sb.from('poll_answers').select('poll_id,user_id').order('poll_id').order('user_id')),
    all(() => sb.rpc('my_poll_status').order('poll_id').order('user_id')),
    all(() => sb.from('poll_answer_slots').select('poll_id,user_id,date,slot,value').order('poll_id').order('user_id').order('date').order('slot')),
    sb.from('reminder_prefs').select('*').eq('user_id', meId).maybeSingle(),
  ]);
  // 推しカード（0012 をまだ実行していなくても、ほかの画面は動くようにする）
  const [cards, marks, themes, entries, tvotes, tips, editors, eguests] = await Promise.all([
    all(() => sb.from('movie_cards').select('*').order('created_at', { ascending: false }).order('id')),
    all(() => sb.from('movie_card_marks').select('card_id,user_id,kind').order('card_id').order('user_id').order('kind')),
    all(() => sb.from('card_themes').select('*').order('created_at', { ascending: false }).order('id')),
    all(() => sb.from('theme_entries').select('theme_id,card_id,added_by,created_at').order('created_at').order('theme_id').order('card_id')),
    all(() => sb.from('theme_votes').select('theme_id,card_id,user_id').order('theme_id').order('card_id')),
    sb.from('tutorial_seen').select('seen').eq('user_id', meId).maybeSingle(),
    all(() => sb.from('event_editors').select('event_id,user_id').order('event_id').order('user_id')),
    all(() => sb.from('event_guests').select('event_id,user_id').order('event_id').order('user_id')),
  ]);
  const err = [profiles, circles, members, events, responses, polls, options, votes, personal, groups, groupMembers, pollAud, eventAud, auds, avail, shares, answers, status, aslots, prefs].find(r => r.error);
  if (err?.error) throw err.error;
  const profileMap: Record<string, Profile> = {};
  for (const p of (profiles.data || []) as Profile[]) profileMap[p.id] = p;
  return {
    meId,
    profiles: profileMap,
    circles: circles.data || [],
    members: members.data || [],
    events: ((events.data || []) as EventRow[]).map(e => ({ ...e, start_time: t5(e.start_time), end_time: t5(e.end_time) })),
    responses: responses.data || [],
    polls: polls.data || [],
    options: ((options.data || []) as PollOption[]).map(o => ({ ...o, start_time: t5(o.start_time), end_time: t5(o.end_time) })),
    votes: votes.data || [],
    personal: ((personal.data || []) as Personal[]).map(p => ({ ...p, start_time: t5(p.start_time), end_time: t5(p.end_time) })),
    groups: (groups.data || []) as Group[],
    groupMembers: (groupMembers.data || []) as GroupMember[],
    pollAudience: (pollAud.data || []) as AudienceRow[],
    eventAudience: (eventAud.data || []) as AudienceRow[],
    audiences: audienceMap((auds.data || []) as { kind: string; target_id: string; user_id: string }[]),
    availability: (avail.data || []) as Availability[],
    availShares: (shares.data || []) as AvailShare[],
    pollAnswers: (answers.data || []) as PollAnswer[],
    pollStatus: (status.data || []) as PollStatus[],
    answerSlots: (aslots.data || []) as AnswerSlot[],
    tips: tips.error ? null : ((tips.data as { seen?: string[] } | null)?.seen || []),
    cards: (cards.error ? [] : cards.data || []) as MovieCard[],
    cardMarks: (marks.error ? [] : marks.data || []) as CardMark[],
    themes: (themes.error ? [] : themes.data || []) as CardTheme[],
    themeEntries: (entries.error ? [] : entries.data || []) as ThemeEntry[],
    themeVotes: (tvotes.error ? [] : tvotes.data || []) as ThemeVote[],
    eventEditors: (editors.error ? [] : editors.data || []) as { event_id: string; user_id: string }[],
    eventGuests: (eguests.error ? [] : eguests.data || []) as { event_id: string; user_id: string }[],
    prefs: { ...DEFAULT_PREFS, ...((prefs.data || {}) as Partial<ReminderPrefs>) },
  };
}

function audienceMap(rows: { kind: string; target_id: string; user_id: string }[]) {
  const m: Record<string, string[]> = {};
  for (const r of rows) (m[`${r.kind}:${r.target_id}`] = m[`${r.kind}:${r.target_id}`] || []).push(r.user_id);
  return m;
}

export async function signInWithDiscord(next = '/') {
  const origin = window.location.origin;
  await supabase().auth.signInWithOAuth({
    provider: 'discord',
    options: { redirectTo: `${origin}/auth/callback?next=${encodeURIComponent(next)}`, scopes: 'identify' },
  });
}

/** 「データベースの更新がまだ」のときに、どのファイルを実行すればよいかを返す */
export function migrationHint(msg: string): string | null {
  const m = msg || '';
  if (/poll_options_slot_time/.test(m)) return '0016_free_times.sql';
  if (/fee_expect/.test(m)) return '0020_fee_expect.sql';
  const missing = /schema cache|does not exist|Could not find/i.test(m);
  if (!missing) return null;
  const files: [RegExp, string][] = [
    [/card_themes|theme_entries|theme_votes|theme_results/, '0014_themes.sql'],
    [/movie_card|use_cards/, '0012_cards.sql'],
    [/reminder_prefs|push_subscriptions|get_vapid_public/, '0010_push_reminders.sql'],
    [/my_poll_status|poll_answer_slots/, '0006_answer_status.sql'],
    [/availability|set_availability|poll_answers/, '0005_availability.sql'],
    [/circle_groups|circle_group_members|poll_audience|event_audience|my_audiences|audience_all/, '0004_audience.sql'],
  ];
  const hit = files.find(([re]) => re.test(m));
  return hit ? hit[1] : '最新のファイル';
}
