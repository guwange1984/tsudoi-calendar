// Vercel に登録された値を、少し違う形で貼られていても使えるように整える。
// 例：末尾の「/」「/rest/v1/」、前後の空白や引用符、https:// の付け忘れ。
function clean(v: string | undefined) {
  return (v || '').trim().replace(/^["']+|["']+$/g, '').trim();
}

let url = clean(process.env.NEXT_PUBLIC_SUPABASE_URL).replace(/\/+$/, '').replace(/\/(rest|auth|storage|realtime)\/v1$/, '');
if (url && !/^https?:\/\//.test(url)) url = `https://${url}`;

export const SUPABASE_URL = url;
export const SUPABASE_KEY = clean(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);

/** 困ったときの確認用：いま使っているキーの種類（値そのものは出さない） */
export function keyKind() {
  const k = SUPABASE_KEY;
  if (!k) return '未設定';
  if (k.startsWith('sb_publishable_')) return 'Publishable key（正しい）';
  if (k.startsWith('sb_secret_')) return 'Secret key（間違い：公開用のキーに差し替えてください）';
  if (k.split('.').length === 3) {
    try {
      const role = JSON.parse(atob(k.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).role;
      if (role === 'anon') return 'anon public（正しい）';
      if (role === 'service_role') return 'service_role（間違い：公開用のキーに差し替えてください）';
    } catch { /* 判定できない */ }
  }
  return '不明な形式（貼り付けを確認してください）';
}

export function projectHost() {
  try { return new URL(SUPABASE_URL).host; } catch { return SUPABASE_URL || '未設定'; }
}
