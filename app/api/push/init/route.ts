import { createClient } from '@supabase/supabase-js';
import webpush from 'web-push';
import { SUPABASE_KEY, SUPABASE_URL } from '@/lib/supabase/env';

// 通知の署名に使う鍵を用意し、公開鍵を返す。鍵はデータベースの中だけに保存する
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const auth = req.headers.get('authorization') || '';
  if (!auth.startsWith('Bearer ')) return new Response('unauthorized', { status: 401 });
  const sb = createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: { persistSession: false },
    global: { headers: { Authorization: auth } },
  });
  const { data: existing, error: e1 } = await sb.rpc('get_vapid_public');
  if (e1) return Response.json({ error: e1.message }, { status: 500 });
  const origin = new URL(req.url).origin;
  // お試し用（Vercel のブランチごとのURL）や手元の開発環境のURLは、Discordのリンク先として保存しない
  const isPreview = process.env.VERCEL_ENV === 'preview' || /localhost|127\.0\.0\.1/.test(origin);
  // まだ鍵がなければ作って渡す（保存されるのは管理者が呼んだときだけ。すでにあれば今の鍵のまま）
  const keys = existing ? { publicKey: '', privateKey: '' } : webpush.generateVAPIDKeys();
  const { data: publicKey, error: e2 } = await sb.rpc('push_init', {
    p_public: keys.publicKey || null, p_private: keys.privateKey || null, p_url: isPreview ? null : origin,
  });
  if (e2) return Response.json({ error: e2.message }, { status: 500 });
  if (!publicKey) return Response.json({ error: 'not_ready' }, { status: 409 });
  return Response.json({ publicKey });
}
