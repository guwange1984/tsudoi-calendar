// Vercel に登録された値を、少し違う形で貼られていても使えるように整える。
// 例：末尾の「/」「/rest/v1/」、前後の空白や引用符、https:// の付け忘れ。
function clean(v: string | undefined) {
  return (v || '').trim().replace(/^["']+|["']+$/g, '').trim();
}

let url = clean(process.env.NEXT_PUBLIC_SUPABASE_URL).replace(/\/+$/, '').replace(/\/(rest|auth|storage|realtime)\/v1$/, '');
if (url && !/^https?:\/\//.test(url)) url = `https://${url}`;

export const SUPABASE_URL = url;
export const SUPABASE_KEY = clean(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
