import type { CardTheme, Data, EventRow, MovieCard } from './types';
import { fmt, fmtDT, nameOf, tm } from './util';

const stars = (n: number | null) => (n ? '★'.repeat(n) + '☆'.repeat(5 - n) : '');

/** 推しカードをDiscordに貼るための文面（Discordの書式つき。あらすじはネタバレ防止の伏せ字） */
export function cardShareText(data: Data, c: MovieCard, origin: string) {
  const meta = [c.year && `${c.year}年`, c.country].filter(Boolean).join('・');
  const lines = [
    `🎬 **${c.title}**${meta ? `（${meta}）` : ''}`,
    [c.genre, c.runtime ? `約${c.runtime}分` : ''].filter(Boolean).join('／'),
    [c.fun ? `エンタメ度 ${stars(c.fun)}` : '', c.depth ? `歯ごたえ ${stars(c.depth)}` : ''].filter(Boolean).join('　'),
    c.caution ? `⚠ ${c.caution}` : '',
    c.where_to_watch ? `📺 ${c.where_to_watch}` : '',
    c.point ? `💬 ${c.point}` : '',
    c.for_whom ? `こんな人に：${c.for_whom}` : '',
    c.synopsis ? `あらすじ：||${c.synopsis.replace(/\|/g, '｜')}||` : '',
    `推した人：${nameOf(data, c.created_by)}`,
    `👉 ${origin}/?card=${c.id}`,
  ];
  return lines.filter(Boolean).join('\n').slice(0, 1700);
}

/** お題募集をDiscordに貼るための文面 */
export function themeShareText(data: Data, t: CardTheme, origin: string) {
  const now = new Date();
  const n = data.themeEntries.filter(e => e.theme_id === t.id).length;
  const phase = t.decided_card_id ? 'decided' : now < new Date(t.submit_until) ? 'submit' : now < new Date(t.vote_until) ? 'vote' : 'tally';
  const decided = t.decided_card_id ? data.cards.find(c => c.id === t.decided_card_id) : null;
  const lines = [
    `🎞 お題「**${t.title}**」`,
    t.description,
    phase === 'submit' ? `候補を募集中です（いま${n}本）。締め切り：${fmtDT(new Date(t.submit_until))}` : '',
    phase === 'vote' ? `投票受付中です！候補${n}本・1人${t.votes_per_person}票まで。締め切り：${fmtDT(new Date(t.vote_until))}` : '',
    phase === 'tally' ? '投票は締め切られました。企画担当が決めます' : '',
    phase === 'decided' && decided ? `上映作品は「**${decided.title}**」に決まりました！` : '',
    t.screening_date ? `上映日：${fmt(t.screening_date)}` : '',
    `👉 ${phase === 'submit' ? '候補を出す' : phase === 'vote' ? '投票する' : '見る'}：${origin}/?theme=${t.id}`,
  ];
  return lines.filter(Boolean).join('\n').slice(0, 1700);
}

/** 予定をDiscordに自分で貼るための文面（説明文込み） */
export function eventShareText(data: Data, e: EventRow, origin: string) {
  const fee = e.fee_type === 'per' ? `1人 ${e.fee_amount.toLocaleString()}円`
    : e.fee_type === 'split' ? `合計 ${e.fee_amount.toLocaleString()}円を割り勘${e.fee_expect ? `（${e.fee_expect}人集まったら1人 約${(Math.ceil(e.fee_amount / e.fee_expect / 10) * 10).toLocaleString()}円）` : ''}` : '';
  const lines = [
    `${e.type === 'vc' ? '🎧' : '📅'} **${e.title}**`,
    `🗓 ${fmt(e.date)} ${e.start_time ? tm(e.start_time, e.end_time) : '時間未定'}`,
    e.place ? `📍 ${e.type === 'vc' ? 'チャンネル：' : ''}${e.place}` : '',
    e.capacity ? `🎟 定員 ${e.capacity}人` : '',
    e.rsvp_by ? `⏰ 出欠の締め切り ${fmt(e.rsvp_by)}` : '',
    fee ? `💴 会費 ${fee}` : '',
    e.description ? `\n${e.description}\n` : '',
    `👉 出欠・チャットはこちら：${origin}/?event=${e.id}`,
  ];
  return lines.filter(Boolean).join('\n').replace(/\n{3,}/g, '\n\n').slice(0, 1900);
}
