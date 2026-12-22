import { supabase } from '@/lib/supabase/client';

/**
 * 削除した予定・サークルのチャット画像を、Storage から消す（0025 のごみ箱を空にする）。
 * 失敗しても画面の操作は止めない（残った分は次に開いたときにまた消す）。
 * 0025 より前のデータベースでは何もしない。
 */
export async function emptyChatTrash(): Promise<void> {
  try {
    const sb = supabase();
    for (let round = 0; round < 10; round++) {
      const { data, error } = await sb.rpc('my_chat_trash');
      if (error || !Array.isArray(data) || !data.length) return;
      const paths = (data as unknown[]).map(r => (typeof r === 'string' ? r : (r as Record<string, string>).my_chat_trash)).filter(Boolean);
      if (!paths.length) return;
      const rm = await sb.storage.from('chat').remove(paths);
      if (rm.error || !rm.data?.length) return; // 消せなかったときは繰り返さない
    }
  } catch { /* 次の機会にまた消す */ }
}
