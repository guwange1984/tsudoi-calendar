import { createClient } from '@supabase/supabase-js';
import webpush from 'web-push';
import { SUPABASE_KEY, SUPABASE_URL } from '@/lib/supabase/env';

// データベースの定期実行から呼ばれ、各端末へプッシュ通知を送る
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Msg = { endpoint: string; p256dh: string; auth: string; title: string; body: string; url?: string };

export async function POST(req: Request) {
  let payload: { token?: string; vapidPublic?: string; vapidPrivate?: string; messages?: Msg[] };
  try { payload = await req.json(); } catch { return new Response('bad request', { status: 400 }); }
  const { token, vapidPublic, vapidPrivate, messages } = payload;
  if (!token || !vapidPublic || !vapidPrivate || !Array.isArray(messages)) return new Response('bad request', { status: 400 });

  const sb = createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: false } });
  const { data: ok } = await sb.rpc('push_token_ok', { p_token: token });
  if (ok !== true) return new Response('forbidden', { status: 403 });

  const origin = new URL(req.url).origin;
  webpush.setVapidDetails(origin, vapidPublic, vapidPrivate);
  const gone: string[] = [];
  const results: { endpoint: string; ok: boolean; error?: string }[] = [];
  let sent = 0;
  await Promise.all(messages.slice(0, 200).map(async m => {
    try {
      await webpush.sendNotification(
        { endpoint: m.endpoint, keys: { p256dh: m.p256dh, auth: m.auth } },
        JSON.stringify({ title: m.title, body: m.body, url: m.url || '/' }),
        { TTL: 60 * 60 * 12 },
      );
      sent++;
      results.push({ endpoint: m.endpoint, ok: true });
    } catch (e) {
      const err = e as { statusCode?: number; body?: string; message?: string };
      const code = err.statusCode;
      if (code === 404 || code === 410) gone.push(m.endpoint);
      results.push({ endpoint: m.endpoint, ok: false, error: `${code ?? ''} ${(err.body || err.message || '').toString().slice(0, 200)}`.trim() });
    }
  }));
  // 送れたか・失敗した理由を端末ごとに記録（0011 より前のデータベースでは何もしない）
  await sb.rpc('push_report', { p_token: token, p_results: results }).then(() => null, () => null);
  if (gone.length) await sb.rpc('push_forget', { p_token: token, p_endpoints: gone });
  return Response.json({ sent, gone: gone.length });
}
