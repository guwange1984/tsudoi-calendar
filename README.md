# つどいカレンダー

Discordのサークル向け、会員制の予定共有カレンダーです。

- Discordでログイン、招待リンクで参加（有効期限・回数制限つき）
- 複数サークルの共有カレンダーと、本人だけが見られるマイカレンダー
- 出欠（参加・未定・不参加）、定員とキャンセル待ち、締め切り、会費・割り勘
- 日程調整（○△×）と投票、繰り返し予定、予定の重なり表示
- Discordへのお知らせとリマインド、Google・iPhoneカレンダー連携

## 使っているもの

| 役割 | サービス |
|---|---|
| 画面 | Next.js（Vercel で公開） |
| データベース・ログイン | Supabase（Discordログイン） |
| お知らせ | Supabase の定期実行（pg_cron）から Discord の Webhook へ投稿 |

誰が何を見られるかは、データベースの行単位のアクセス制御（RLS）で守っています。
マイカレンダーの予定は本人以外は読めず、招待コードとWebhook URLは管理者だけが読めます。

## セットアップ

1. Supabase でプロジェクトを作り、SQL Editor で次の27個を順に実行する
   - `supabase/migrations/0001_init.sql`
   - `supabase/migrations/0002_discord_dispatch.sql`
   - `supabase/migrations/0003_grants.sql`
   - `supabase/migrations/0004_audience.sql`
   - `supabase/migrations/0005_availability.sql`
   - `supabase/migrations/0006_answer_status.sql`
   - `supabase/migrations/0007_backfill_private_answers.sql`
   - `supabase/migrations/0008_open_answers.sql`
   - `supabase/migrations/0009_per_poll_answers.sql`
   - `supabase/migrations/0010_push_reminders.sql`（実行後、管理者が画面の「🔔 通知」で「この端末で通知を受け取る」を一度押すと、プッシュ通知の鍵が作られます）
   - `supabase/migrations/0011_notify_fixes.sql`
   - `supabase/migrations/0012_cards.sql`
   - `supabase/migrations/0013_card_details.sql`
   - `supabase/migrations/0014_themes.sql`
   - `supabase/migrations/0015_theme_reminders.sql`
   - `supabase/migrations/0016_free_times.sql`
   - `supabase/migrations/0017_tutorial.sql`
   - `supabase/migrations/0018_event_links.sql`
   - `supabase/migrations/0019_guests.sql`
   - `supabase/migrations/0020_fee_expect.sql`
   - `supabase/migrations/0021_guest_role.sql`
   - `supabase/migrations/0022_event_chat.sql`
   - `supabase/migrations/0023_chat_edit_push.sql`
   - `supabase/migrations/0024_chat_image_limit.sql`
   - `supabase/migrations/0025_chat_image_cleanup.sql`
   - `supabase/migrations/0026_chat_realtime.sql`
   - `supabase/migrations/0027_chat_image_expire.sql`
   - `supabase/migrations/0028_event_editors.sql`
   - `supabase/migrations/0029_event_icon.sql`
   - `supabase/migrations/0030_discord_channels.sql`
   - `supabase/migrations/0031_second_party.sql`
   - `supabase/migrations/0032_second_party_cascade.sql`
   - `supabase/migrations/0033_notice_merge.sql`
   - `supabase/migrations/0034_event_guests.sql`
   - `supabase/migrations/0035_change_notices.sql`
2. Discord Developer Portal でアプリを作り、OAuth2 の Redirect に
   `https://<SupabaseのプロジェクトURL>/auth/v1/callback` を登録する
3. Supabase の Authentication → Providers → Discord を有効にし、Client ID と Client Secret を入れる
4. Supabase の Authentication → URL Configuration で
   - Site URL：公開したサイトのURL（例 `https://tsudoi-calendar.vercel.app`）
   - Redirect URLs：`https://<公開URL>/auth/callback`
5. Vercel にこのリポジトリを読み込み、環境変数を設定する
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - `TMDB_API_KEY`（任意。推しカードの「調べる」に使う。TMDBの「APIキー」または「APIの読み取りアクセストークン」。`NEXT_PUBLIC_` は付けない）

## 開発

```bash
npm install
npm run dev
```

`.env.local` に上の2つの環境変数を書くと、手元で動かせます。
