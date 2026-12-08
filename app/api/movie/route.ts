import { supabaseServer } from '@/lib/supabase/server';

// 推しカード用：作品名から映画の情報を調べる（TMDB）
// キーはサーバー側の環境変数 TMDB_API_KEY にだけ置く（ブラウザには渡さない）
//   GET /api/movie?q=作品名   → 候補の一覧
//   GET /api/movie?id=123     → 1作品のくわしい情報
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const BASE = 'https://api.themoviedb.org/3';

function tmdbKey() {
  return (process.env.TMDB_API_KEY || '').trim().replace(/^["']+|["']+$/g, '');
}

async function tmdb(path: string, params: Record<string, string>) {
  const key = tmdbKey();
  const url = new URL(BASE + path);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const headers: Record<string, string> = { accept: 'application/json' };
  // 「APIの読み取りアクセストークン」（長い eyJ… の文字列）と「APIキー」（32文字）のどちらでも動くようにする
  if (key.startsWith('eyJ')) headers.Authorization = `Bearer ${key}`;
  else url.searchParams.set('api_key', key);
  const res = await fetch(url, { headers, cache: 'no-store' });
  if (!res.ok) throw Object.assign(new Error(`tmdb ${res.status}`), { status: res.status });
  return res.json();
}

const regionJa = (() => {
  try { return new Intl.DisplayNames(['ja'], { type: 'region' }); } catch { return null; }
})();

type SearchHit = { id: number; title: string; original_title: string; release_date?: string; poster_path?: string | null; overview?: string };
type Detail = {
  id: number; title: string; original_title: string; release_date?: string; runtime?: number | null; overview?: string;
  poster_path?: string | null; genres?: { name: string }[]; production_countries?: { iso_3166_1: string; name: string }[];
  'watch/providers'?: { results?: Record<string, { flatrate?: Prov[]; free?: Prov[]; ads?: Prov[]; rent?: Prov[]; buy?: Prov[] }> };
};
type Prov = { provider_name: string; display_priority?: number };

/** 日本で観られる配信サービス（見放題・無料・レンタル）を短くまとめる。データは JustWatch 提供 */
function whereJP(d: Detail) {
  const jp = d['watch/providers']?.results?.JP;
  if (!jp) return '';
  const names = (xs?: Prov[]) => [...new Set([...(xs || [])].sort((a, b) => (a.display_priority ?? 99) - (b.display_priority ?? 99)).map(x => x.provider_name))];
  const sub = names([...(jp.flatrate || []), ...(jp.free || []), ...(jp.ads || [])]).slice(0, 4);
  const rent = names([...(jp.rent || []), ...(jp.buy || [])]).filter(n => !sub.includes(n)).slice(0, 3);
  const parts = [sub.length ? `見放題：${sub.join('、')}` : '', rent.length ? `レンタル・購入：${rent.join('、')}` : ''].filter(Boolean);
  let out = parts.join('／');
  if (out.length > 100) out = out.slice(0, 99) + '…';
  return out;
}

export async function GET(req: Request) {
  // ログインしている人だけが使える
  const { data: { user } } = await supabaseServer().auth.getUser();
  if (!user) return Response.json({ error: 'login' }, { status: 401 });
  if (!tmdbKey()) return Response.json({ error: 'no_key' }, { status: 503 });

  const u = new URL(req.url);
  const q = (u.searchParams.get('q') || '').trim().slice(0, 80);
  const id = (u.searchParams.get('id') || '').trim();
  try {
    if (id) {
      if (!/^\d{1,9}$/.test(id)) return Response.json({ error: 'bad_id' }, { status: 400 });
      const d = (await tmdb(`/movie/${id}`, { language: 'ja-JP', append_to_response: 'watch/providers' })) as Detail;
      return Response.json({
        tmdb_id: d.id,
        title: d.title || d.original_title,
        original_title: d.original_title,
        year: d.release_date ? Number(d.release_date.slice(0, 4)) || null : null,
        runtime: d.runtime || null,
        genre: (d.genres || []).map(g => g.name).slice(0, 4).join('／'),
        country: (d.production_countries || []).map(c => regionJa?.of(c.iso_3166_1) || c.name).slice(0, 3).join('・'),
        synopsis: (d.overview || '').trim(),
        poster_path: d.poster_path || null,
        where_to_watch: whereJP(d),
      });
    }
    if (!q) return Response.json({ results: [] });
    const r = (await tmdb('/search/movie', { query: q, language: 'ja-JP', include_adult: 'false' })) as { results: SearchHit[] };
    return Response.json({
      results: (r.results || []).slice(0, 8).map(h => ({
        tmdb_id: h.id,
        title: h.title || h.original_title,
        original_title: h.original_title,
        year: h.release_date ? Number(h.release_date.slice(0, 4)) || null : null,
        poster_path: h.poster_path || null,
      })),
    });
  } catch (e) {
    const status = (e as { status?: number }).status;
    return Response.json({ error: status === 401 ? 'bad_key' : 'failed' }, { status: 502 });
  }
}
