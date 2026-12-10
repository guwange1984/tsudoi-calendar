import { SUPABASE_KEY, SUPABASE_URL } from '@/lib/supabase/env';
import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';

// ログイン状態（Cookie）を毎回新しくする
export async function middleware(request: NextRequest) {
  let response = NextResponse.next({ request });
  // 接続先の設定がない環境（お試し用の設定漏れなど）では、ここで止めずに画面側で知らせる
  if (!SUPABASE_URL || !SUPABASE_KEY) return response;
  const sb = createServerClient(SUPABASE_URL, SUPABASE_KEY, {
    cookies: {
      getAll() { return request.cookies.getAll(); },
      setAll(list) {
        list.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        list.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
      },
    },
  });
  try { await sb.auth.getUser(); } catch { /* つながらなくても画面は出す */ }
  return response;
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|api/cal|api/push/send|sw.js|manifest.webmanifest|icon-192.png|icon-512.png|apple-touch-icon.png).*)'],
};
