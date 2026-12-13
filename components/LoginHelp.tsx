'use client';
import { useEffect, useState } from 'react';

/** Discordなどのアプリの中のブラウザかどうか（わかる範囲で） */
function inAppBrowser(ua: string) {
  return /Discord|Line\/|Instagram|FBAN|FBAV|Twitter|; wv\)/i.test(ua);
}

/** ログインの前に出す案内：失敗したとき・アプリの中のブラウザで開いたとき */
export default function LoginHelp() {
  const [reason, setReason] = useState<string | null>(null);
  const [inApp, setInApp] = useState(false);
  const [copied, setCopied] = useState(false);
  const [link, setLink] = useState('');

  useEffect(() => {
    const u = new URL(window.location.href);
    setReason(u.searchParams.get('login_error'));
    u.searchParams.delete('login_error');
    setLink(u.toString());
    setInApp(inAppBrowser(navigator.userAgent));
  }, []);

  async function copy() {
    try { await navigator.clipboard.writeText(link); setCopied(true); }
    catch { window.prompt('このリンクをコピーしてください', link); }
  }
  const copyBtn = (
    <button type="button" className="btn sm" onClick={copy}>{copied ? 'コピーしました ✓' : 'このページのリンクをコピー'}</button>
  );

  if (reason === '2') {
    return <div className="warn">ログインが取り消されました。もう一度「Discordでログイン」を押し、Discordの画面で「認証」を押してください。</div>;
  }
  if (reason) {
    return (
      <div className="warn login-help">
        <b>ログインできませんでした</b>
        <p>Discordアプリの中でリンクを開くと、ログインの途中で別の画面に切り替わり、失敗することがあります。次の方法で試してください。</p>
        <ol>
          <li>下のボタンで、このページのリンクをコピー</li>
          <li><b>Safari</b>（iPhone）か<b>Chrome</b>（Android）を開いて、アドレス欄に貼り付けて開く</li>
          <li>「Discordでログイン」を押す</li>
        </ol>
        {copyBtn}
      </div>
    );
  }
  if (inApp) {
    return (
      <div className="note login-help">
        <p>Discordなどのアプリの中で開いているようです。ログインがうまくいかないときは、リンクをコピーして<b>Safari</b>や<b>Chrome</b>で開いてください。</p>
        {copyBtn}
      </div>
    );
  }
  return null;
}
