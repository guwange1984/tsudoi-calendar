import { NextResponse } from 'next/server';
import { supabaseServer } from '@/lib/supabase/server';

// Discordでログインしたあとに戻ってくる場所
export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get('code');
  const next = url.searchParams.get('next') || '/';
  const safeNext = next.startsWith('/') && !next.startsWith('//') ? next : '/';
  if (code) {
    const { error } = await supabaseServer().auth.exchangeCodeForSession(code);
    if (!error) return NextResponse.redirect(new URL(safeNext, url.origin));
  }
  // 失敗しても、招待ページなど元の場所に戻す（トップに戻すと、招待リンクがわからなくなるため）
  // 1 = 戻ってきたが続きができなかった（ログインを始めたブラウザと違う、など）／2 = Discordの画面で取り消した
  const back = new URL(safeNext, url.origin);
  back.searchParams.set('login_error', code ? '1' : '2');
  return NextResponse.redirect(back);
}
