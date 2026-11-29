import { createClient } from '@supabase/supabase-js';

// 外部カレンダー（Google・iPhone）向けの購読フィード（.ics）
export const dynamic = 'force-dynamic';

type Row = { uid: string; title: string; date: string; start_time: string | null; end_time: string | null; place: string; description: string; circle_name: string | null };

function esc(s: string) { return s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n'); }
function d8(date: string) { return date.replace(/-/g, ''); }
function t6(t: string) { return t.slice(0, 5).replace(':', '') + '00'; }
function nextDay(date: string) { const [y, m, d] = date.split('-').map(Number); const x = new Date(Date.UTC(y, m - 1, d + 1)); return x.toISOString().slice(0, 10).replace(/-/g, ''); }

export async function GET(_req: Request, { params }: { params: { token: string } }) {
  const token = params.token.replace(/\.ics$/, '');
  const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
  const { data, error } = await sb.rpc('calendar_feed', { p_token: token });
  if (error) return new Response('error', { status: 500 });
  const rows = (data || []) as Row[];
  if (!rows.length) {
    // トークンが無効でも、存在するかどうかは知らせない
  }
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//tsudoi-calendar//JA', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'X-WR-CALNAME:つどいカレンダー', 'X-WR-TIMEZONE:Asia/Tokyo',
    'BEGIN:VTIMEZONE', 'TZID:Asia/Tokyo', 'BEGIN:STANDARD', 'DTSTART:19700101T000000', 'TZOFFSETFROM:+0900', 'TZOFFSETTO:+0900', 'TZNAME:JST', 'END:STANDARD', 'END:VTIMEZONE',
  ];
  for (const r of rows) {
    lines.push('BEGIN:VEVENT', `UID:${r.uid}@tsudoi-calendar`, `DTSTAMP:${stamp}`);
    if (r.start_time) {
      lines.push(`DTSTART;TZID=Asia/Tokyo:${d8(r.date)}T${t6(r.start_time)}`);
      if (r.end_time) lines.push(`DTEND;TZID=Asia/Tokyo:${d8(r.date)}T${t6(r.end_time)}`);
      else lines.push('DURATION:PT1H');
    } else {
      lines.push(`DTSTART;VALUE=DATE:${d8(r.date)}`, `DTEND;VALUE=DATE:${nextDay(r.date)}`);
    }
    lines.push(`SUMMARY:${esc(r.circle_name ? `${r.title}（${r.circle_name}）` : r.title)}`);
    if (r.place) lines.push(`LOCATION:${esc(r.place)}`);
    if (r.description) lines.push(`DESCRIPTION:${esc(r.description)}`);
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return new Response(lines.join('\r\n'), {
    headers: { 'Content-Type': 'text/calendar; charset=utf-8', 'Cache-Control': 'private, max-age=900' },
  });
}
