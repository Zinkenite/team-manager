-- Migration 005: Owner Kick Member RPC + Delete Own Account RPC
-- Run this in Supabase SQL Editor.

-- 1. Kick a member from a project (owner/admin only, cannot kick owner or self)
create or replace function public.kick_project_member(
  p_team_id uuid,
  p_target_user_id uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_caller uuid := auth.uid();
  v_caller_role text;
  v_target_role text;
begin
  if v_caller is null then
    raise exception 'Not authenticated';
  end if;
  if v_caller = p_target_user_id then
    raise exception 'You cannot kick yourself';
  end if;

  select role into v_caller_role
  from public.team_members
  where team_id = p_team_id and user_id = v_caller;

  if v_caller_role is null or v_caller_role not in ('owner', 'admin') then
    raise exception 'Only the project owner or an admin can remove members';
  end if;

  select role into v_target_role
  from public.team_members
  where team_id = p_team_id and user_id = p_target_user_id;

  if v_target_role = 'owner' then
    raise exception 'Cannot remove the project owner';
  end if;

  delete from public.team_members
  where team_id = p_team_id and user_id = p_target_user_id;

  delete from public.live_presence
  where team_id = p_team_id and user_id = p_target_user_id;
end;
$$;

-- 2. Delete the currently authenticated user's own account (cascades to profile, memberships, time entries)
create or replace function public.delete_own_account()
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;

  delete from auth.users where id = v_uid;
end;
$$;

grant execute on function public.kick_project_member(uuid, uuid) to authenticated;
grant execute on function public.delete_own_account() to authenticated;
