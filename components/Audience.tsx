'use client';
import { supabase } from '@/lib/supabase/client';
import type { Audience, Data } from '@/lib/types';
import { nameOf } from '@/lib/util';
import { Avatar } from './ctx';

/** 見せる相手を選ぶ：サークル全員／グループや人を選ぶ */
export function AudiencePicker({ data, circleId, value, onChange, what, title = '👥 だれに見せる？' }:
  { data: Data; circleId: string; value: Audience; onChange: (a: Audience) => void; what: string; title?: string }) {
  // ゲストは一人ずつは選べない（グループを選ぶと、そのグループのゲストにも見える）
  const members = data.members.filter(m => m.circle_id === circleId && m.user_id !== data.meId && m.role !== 'guest');
  const groups = data.groups.filter(g => g.circle_id === circleId);
  const toggle = (key: 'users' | 'groups', id: string) =>
    onChange({ ...value, [key]: value[key].includes(id) ? value[key].filter(x => x !== id) : [...value[key], id] });
  return (
    <div className="sec">
      <h3>{title}</h3>
      <div className="seg" role="radiogroup" aria-label={title}>
        <label><input type="radio" name="aud" checked={value.all} onChange={() => onChange({ ...value, all: true })} /><span>サークルのみんな</span></label>
        <label><input type="radio" name="aud" checked={!value.all} onChange={() => onChange({ ...value, all: false })} /><span>相手を選ぶ</span></label>
      </div>
      {!value.all && (
        <div className="audbox">
          {groups.length > 0 && (
            <div className="audcol">
              <div className="cap">グループ</div>
              {groups.map(g => {
                const n = data.groupMembers.filter(m => m.group_id === g.id).length;
                return (
                  <label key={g.id} className="check aud">
                    <input type="checkbox" checked={value.groups.includes(g.id)} onChange={() => toggle('groups', g.id)} />
                    <span>{g.name}<small>{g.is_public ? '公開' : '非公開'}・{n}人</small></span>
                  </label>
                );
              })}
            </div>
          )}
          <div className="audcol">
            <div className="cap">人</div>
            {members.map(m => (
              <label key={m.user_id} className="check aud">
                <input type="checkbox" checked={value.users.includes(m.user_id)} onChange={() => toggle('users', m.user_id)} />
                <Avatar p={data.profiles[m.user_id]} size={22} /><span>{nameOf(data, m.user_id)}</span>
              </label>
            ))}
            {members.length === 0 && <p className="muted" style={{ margin: 0, fontSize: 13 }}>ほかのメンバーがまだいません。</p>}
          </div>
          <p className="hint">選んだ人（グループのメンバーを含む）とあなただけが、この{what}を見られます。サークルの管理者にも見えません。Discordのチャンネルには流れません。</p>
        </div>
      )}
    </div>
  );
}

export function audienceError(a: Audience) {
  return !a.all && a.users.length === 0 && a.groups.length === 0 ? '見せる相手を1人（または1グループ）以上選んでください。' : '';
}

/**
 * 見せる相手を保存し直す。先に足りない相手を足し、そのあと外れた相手を消す
 * （先に消すと、相手に含まれていた編集者が途中で見られなくなり、足せなくなるため）
 */
export async function saveAudience(kind: 'poll' | 'event', ids: string[], a: Audience) {
  const sb = supabase();
  const table = kind === 'poll' ? 'poll_audience' : 'event_audience';
  const col = kind === 'poll' ? 'poll_id' : 'event_id';
  if (!ids.length) return null;
  const { data: cur, error: e0 } = await sb.from(table).select(`id,${col},user_id,group_id`).in(col, ids);
  if (e0) return e0;
  const rows = (cur || []) as { id: string; user_id: string | null; group_id: string | null; [k: string]: string | null }[];
  const want = a.all ? [] : ids.flatMap(id => [
    ...a.users.map(u => ({ [col]: id, user_id: u, group_id: null })),
    ...a.groups.map(g => ({ [col]: id, user_id: null, group_id: g })),
  ]);
  const same = (r: Record<string, string | null>, w: Record<string, string | null>) =>
    r[col] === w[col] && r.user_id === w.user_id && r.group_id === w.group_id;
  const add = want.filter(w => !rows.some(r => same(r, w))).map(w => (w.user_id ? { [col]: w[col], user_id: w.user_id } : { [col]: w[col], group_id: w.group_id }));
  const drop = rows.filter(r => !want.some(w => same(r, w))).map(r => r.id);
  if (add.length) { const { error } = await sb.from(table).insert(add); if (error) return error; }
  if (drop.length) { const { error } = await sb.from(table).delete().in('id', drop); if (error) return error; }
  return null;
}

export function LimitedBadge() {
  return <span className="badge" style={{ ['--cc' as string]: 'var(--wait)' }}>🔒 限定公開</span>;
}
