-- 0021：管理者が、ゲストをメンバーにしたり、メンバーをゲストにしたりできるようにする
-- ・ゲスト → メンバー：サークルの予定がすべて見えるようになる
-- ・メンバー → ゲスト：入っているグループ向けの予定・都合を聞くだけが見えるようになる
--   （グループに1つも入っていない人、グループを作った人はゲストにできない）
-- ・管理者 ⇔ メンバーは今まで通り。管理者をゲストにするときは、先にメンバーにする
create or replace function public.set_member_role(p_circle uuid, p_user uuid, p_role text)
returns void language plpgsql security definer set search_path = public as $$
declare
  cur text;
begin
  if not is_admin(p_circle) then raise exception '管理者だけが操作できます'; end if;
  if p_user = auth.uid() then raise exception '自分の役割は変えられません'; end if;
  if p_role not in ('admin','member','guest') then raise exception '役割が正しくありません'; end if;
  select role into cur from circle_members where circle_id = p_circle and user_id = p_user;
  if cur is null then raise exception 'このサークルのメンバーではありません'; end if;
  if cur = p_role then return; end if;
  if cur = 'guest' and p_role = 'admin' then raise exception 'ゲストは、先にメンバーにしてください'; end if;
  if p_role = 'guest' then
    if cur = 'admin' then raise exception '管理者は、先にメンバーにしてください'; end if;
    if not exists (select 1 from circle_group_members gm join circle_groups g on g.id = gm.group_id
                   where g.circle_id = p_circle and gm.user_id = p_user) then
      raise exception 'グループに入っていない人はゲストにできません（何も見えなくなるため）。先にグループに入れてください';
    end if;
    if exists (select 1 from circle_groups g where g.circle_id = p_circle and g.owner_id = p_user) then
      raise exception 'グループを作った人はゲストにできません';
    end if;
  end if;
  update circle_members set role = p_role where circle_id = p_circle and user_id = p_user;
end $$;
