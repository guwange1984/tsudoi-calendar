import { supabase } from './supabase/client';
import type { Data, EventRow, Personal, PollOption, Profile } from './types';
import { off } from './util';

const t5 = (t: string | null) => (t ? t.slice(0, 5) : null);

/** ログイン中の人が見られるデータをまとめて読み込む（アクセス制御はデータベース側で行う） */
export async function loadData(meId: string): Promise<Data> {
  const sb = supabase();
  const since = off(-120);
  const [profiles, circles, members, events, responses, polls, options, votes, personal] = await Promise.all([
    sb.from('profiles').select('id,display_name,avatar_url'),
    sb.from('circles').select('*').order('created_at'),
    sb.from('circle_members').select('circle_id,user_id,role'),
    sb.from('events').select('*').gte('date', since).order('date'),
    sb.from('event_responses').select('event_id,user_id,status,updated_at'),
    sb.from('polls').select('*').order('created_at', { ascending: false }),
    sb.from('poll_options').select('*'),
    sb.from('poll_votes').select('poll_id,option_id,user_id,value'),
    sb.from('personal_events').select('*').gte('date', since).order('date'),
  ]);
  const err = [profiles, circles, members, events, responses, polls, options, votes, personal].find(r => r.error);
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
    options: ((options.data || []) as PollOption[]).map(o => ({ ...o, start_time: t5(o.start_time) })),
    votes: votes.data || [],
    personal: ((personal.data || []) as Personal[]).map(p => ({ ...p, start_time: t5(p.start_time), end_time: t5(p.end_time) })),
  };
}

export async function signInWithDiscord(next = '/') {
  const origin = window.location.origin;
  await supabase().auth.signInWithOAuth({
    provider: 'discord',
    options: { redirectTo: `${origin}/auth/callback?next=${encodeURIComponent(next)}`, scopes: 'identify' },
  });
}
