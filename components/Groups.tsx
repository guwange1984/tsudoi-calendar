'use client';
import { useState } from 'react';
import { supabase } from '@/lib/supabase/client';
import type { Circle, Group } from '@/lib/types';
import { errMsg, nameOf } from '@/lib/util';
import { ArmButton, Avatar, useApp } from './ctx';

/** グループ一覧（見られるものだけ）と、作成・編集・削除・抜ける */
export function GroupsPanel({ circle }: { circle: Circle }) {
  const { data, reload, toast, open } = useApp();
  const groups = data.groups.filter(g => g.circle_id === circle.id);
  const membersOf = (g: Group) => data.groupMembers.filter(m => m.group_id === g.id).map(m => m.user_id);

  async function remove(g: Group) {
    const { error } = await supabase().from('circle_groups').delete().eq('id', g.id);
    if (error) return toast(errMsg(error));
    await reload();
    toast(`グループ「${g.name}」を削除しました`);
  }
  async function leave(g: Group) {
    const { error } = await supabase().from('circle_group_members').delete().match({ group_id: g.id, user_id: data.meId });
    if (error) return toast(errMsg(error));
    await reload();
    toast(`グループ「${g.name}」から抜けました`);
  }

  return (
    <section className="panel" style={{ gridColumn: '1 / -1' }}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h2>グループ</h2>
        <button className="btn sm primary" onClick={() => open(<GroupForm circleId={circle.id} />)}>＋ グループを作る</button>
      </div>
      <p className="muted" style={{ margin: 0, fontSize: 14 }}>日程調整や予定を「この人たちにだけ」見せたいときに使います。非公開のグループは、作った人とメンバーだけが見られます。公開のグループは、サークルの誰でも見せる相手に選べます。</p>
      <div>
        {groups.length ? groups.map(g => {
          const ms = membersOf(g);
          const mine = g.owner_id === data.meId;
          return (
            <div className="grp" key={g.id}>
              <div className="gh">
                <b>{g.name}</b>
                <span className={`role ${g.is_public ? 'admin' : ''}`}>{g.is_public ? '公開' : '非公開'}</span>
                <span className="muted" style={{ fontSize: 12 }}>作成：{nameOf(data, g.owner_id)}</span>
                <span style={{ flex: 1 }} />
                {mine && <button className="btn sm" onClick={() => open(<GroupForm circleId={circle.id} edit={g} />)}>編集</button>}
                {mine && <ArmButton onConfirm={() => remove(g)}>削除</ArmButton>}
                {!mine && ms.includes(data.meId) && <ArmButton className="btn sm ghost" armedLabel="もう一度押すと抜ける" onConfirm={() => leave(g)}>抜ける</ArmButton>}
              </div>
              <div className="gm">{ms.length ? ms.map(u => nameOf(data, u)).join('、') : 'メンバーはまだいません'}（{ms.length}人）</div>
            </div>
          );
        }) : <div className="empty">まだグループはありません。</div>}
      </div>
    </section>
  );
}

export function GroupForm({ circleId, edit }: { circleId: string; edit?: Group }) {
  const { data, reload, toast, close } = useApp();
  const members = data.members.filter(m => m.circle_id === circleId);
  const [name, setName] = useState(edit?.name || '');
  const [isPublic, setIsPublic] = useState(edit?.is_public ?? false);
  const [picked, setPicked] = useState<string[]>(edit ? data.groupMembers.filter(m => m.group_id === edit.id).map(m => m.user_id) : [data.meId]);
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);
  const toggle = (u: string) => setPicked(p => (p.includes(u) ? p.filter(x => x !== u) : [...p, u]));

  async function submit(ev: React.FormEvent) {
    ev.preventDefault();
    if (saving) return;
    if (!picked.length) return setErr('メンバーを1人以上選んでください。');
    setSaving(true);
    const sb = supabase();
    let gid = edit?.id;
    if (edit) {
      const { error } = await sb.from('circle_groups').update({ name: name.trim(), is_public: isPublic }).eq('id', edit.id);
      if (error) { setSaving(false); return setErr(errMsg(error)); }
      const cur = data.groupMembers.filter(m => m.group_id === edit.id).map(m => m.user_id);
      const drop = cur.filter(u => !picked.includes(u));
      if (drop.length) {
        const { error: e2 } = await sb.from('circle_group_members').delete().eq('group_id', edit.id).in('user_id', drop);
        if (e2) { setSaving(false); return setErr(errMsg(e2)); }
      }
      const add = picked.filter(u => !cur.includes(u));
      if (add.length) {
        const { error: e3 } = await sb.from('circle_group_members').insert(add.map(u => ({ group_id: edit.id, user_id: u })));
        if (e3) { setSaving(false); return setErr(errMsg(e3)); }
      }
    } else {
      const { data: g, error } = await sb.from('circle_groups').insert({ circle_id: circleId, owner_id: data.meId, name: name.trim(), is_public: isPublic }).select('id').single();
      if (error || !g) { setSaving(false); return setErr(errMsg(error)); }
      gid = g.id;
      const { error: e2 } = await sb.from('circle_group_members').insert(picked.map(u => ({ group_id: gid, user_id: u })));
      if (e2) { setSaving(false); return setErr(errMsg(e2)); }
    }
    setSaving(false);
    close();
    await reload();
    toast(edit ? 'グループを保存しました' : 'グループを作りました');
  }

  return (
    <form onSubmit={submit}>
      <div className="mh"><h2>{edit ? 'グループを編集' : 'グループを作る'}</h2></div>
      <label>グループ名<input type="text" required maxLength={24} autoFocus value={name} onChange={e => setName(e.target.value)} placeholder="例：運営メンバー" /></label>
      <div className="seg" role="radiogroup" aria-label="公開範囲">
        <label><input type="radio" name="gp" checked={!isPublic} onChange={() => setIsPublic(false)} /><span>非公開</span></label>
        <label><input type="radio" name="gp" checked={isPublic} onChange={() => setIsPublic(true)} /><span>公開</span></label>
      </div>
      <p className="muted" style={{ margin: 0, fontSize: 13 }}>
        {isPublic ? 'サークルの誰でも、このグループと中のメンバーを見られ、見せる相手に選べます。' : 'あなたとメンバーだけが、このグループを見られます。見せる相手に選べるのはあなただけです。'}
      </p>
      <div className="sec"><h3>メンバー</h3>
        <div className="audbox">
          <div className="audcol">
            {members.map(m => (
              <label key={m.user_id} className="check aud">
                <input type="checkbox" checked={picked.includes(m.user_id)} onChange={() => toggle(m.user_id)} />
                <Avatar p={data.profiles[m.user_id]} size={22} /><span>{nameOf(data, m.user_id)}{m.user_id === data.meId && '（あなた）'}</span>
              </label>
            ))}
          </div>
        </div>
      </div>
      <div className="err">{err}</div>
      <div className="fa">
        <button type="button" className="btn ghost" onClick={close}>キャンセル</button>
        <button className="btn primary" disabled={saving}>{edit ? '保存する' : '作る'}</button>
      </div>
    </form>
  );
}

/** サークルを抜ける（メンバー）／サークルを削除する（管理者） */
export function CircleDangerZone({ circle }: { circle: Circle }) {
  const { data, reload, toast, go } = useApp();
  const role = data.members.find(m => m.circle_id === circle.id && m.user_id === data.meId)?.role;
  const admins = data.members.filter(m => m.circle_id === circle.id && m.role === 'admin').length;
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);

  async function leave() {
    const { error } = await supabase().from('circle_members').delete().match({ circle_id: circle.id, user_id: data.meId });
    if (error) return toast(errMsg(error));
    go('home');
    await reload();
    toast(`「${circle.name}」から抜けました`);
  }
  async function remove() {
    if (typed.trim() !== circle.name) return;
    setBusy(true);
    const { error } = await supabase().from('circles').delete().eq('id', circle.id);
    setBusy(false);
    if (error) return toast(errMsg(error));
    go('home');
    await reload();
    toast(`サークル「${circle.name}」を削除しました`);
  }

  return (
    <details className="panel danger-zone">
      <summary>{role === 'admin' ? '⚠️ 危険な操作（サークルを削除する）' : 'サークルを抜ける'}</summary>
      {role === 'admin' ? (
        <>
          <p className="muted" style={{ margin: 0, fontSize: 14 }}>
            サークルを削除すると、予定・日程調整・投票・出欠・グループ・お知らせの記録がすべて消え、元に戻せません。メンバー全員が見られなくなります。
          </p>
          <label>確認のため、サークル名「{circle.name}」を入力してください
            <input type="text" value={typed} onChange={e => setTyped(e.target.value)} placeholder={circle.name} autoComplete="off" />
          </label>
          <div className="row">
            <button className="btn danger" disabled={busy || typed.trim() !== circle.name}
              style={typed.trim() === circle.name ? { background: 'var(--danger)', color: 'var(--surface)', borderColor: 'var(--danger)' } : undefined}
              onClick={remove}>このサークルを削除する</button>
          </div>
          {admins === 1 && <p className="hint">管理者がサークルを抜けるときは、先にほかの人を「管理者にする」か、サークルを削除してください。</p>}
        </>
      ) : (
        <>
          <p className="muted" style={{ margin: 0, fontSize: 14 }}>サークルを抜けると、このサークルの予定や日程調整が見られなくなります。もう一度入るには、招待リンクが必要です。</p>
          <div className="row"><ArmButton armedLabel="もう一度押すと抜ける" onConfirm={leave}>このサークルを抜ける</ArmButton></div>
        </>
      )}
    </details>
  );
}
