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
  // Discord側・Supabase側でエラーになったときは、その理由も渡す（例：Discordのメールアドレスが未確認）
  const desc = url.searchParams.get('error_description');
  back.searchParams.set('login_error', code ? '1' : desc ? '3' : '2');
  if (desc) back.searchParams.set('login_detail', desc.slice(0, 200));
  return NextResponse.redirect(back);
}
