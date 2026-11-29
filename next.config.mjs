// 公開されるキーの欄に「秘密のキー」が入っていたら、公開（ビルド）を止める。
// NEXT_PUBLIC_ で始まる値はブラウザに配られるため、秘密のキーを入れると誰でも読めてしまう。
function assertPublicKey() {
  const key = (process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '').trim().replace(/^["']+|["']+$/g, '');
  let secret = key.startsWith('sb_secret_');
  if (!secret && key.split('.').length === 3) {
    try {
      const payload = JSON.parse(Buffer.from(key.split('.')[1], 'base64url').toString('utf8'));
      secret = payload.role === 'service_role';
    } catch { /* JWT でなければ判定しない */ }
  }
  if (secret) {
    throw new Error(
      'NEXT_PUBLIC_SUPABASE_ANON_KEY に秘密のキー（secret / service_role）が設定されています。' +
      'Supabase の「Publishable key」または「anon public」キーに差し替えてください。',
    );
  }
}
assertPublicKey();

/** @type {import('next').NextConfig} */
const nextConfig = { reactStrictMode: true };
export default nextConfig;
