-- Migration 006: Studio Overhaul
-- Tightens owner-only RLS on tracked repos, adds Git identity fields on profiles,
-- allows members to update their own weekly target, and adds leave_project / delete_project RPCs.
-- Safe to run multiple times (idempotent).

-- 1. Add Git identity fields to profiles for accurate commit attribution
alter table public.profiles
  add column if not exists git_email text default '',
  add column if not exists git_name text default '';

-- 2. Allow members to update their own weekly_target_hours in team_members
do $$
begin
  create policy "team_members_update_own" on public.team_members
    for update to authenticated
    using (user_id = auth.uid())
    with check (user_id = auth.uid());
exception when duplicate_object then null;
end $$;

-- 3. Helper to check owner/admin status for stricter RLS
create or replace function public.is_team_admin(target_team_id uuid)
returns boolean
language sql
stable
security definer
as $$
  select exists (
    select 1 from public.team_members tm
    where tm.team_id = target_team_id
      and tm.user_id = auth.uid()
      and tm.role in ('owner', 'admin')
  );
$$;

-- 4. Tighten RLS on projects & project_repos: members can SELECT, only owner/admin can mutate
drop policy if exists "projects_team_access" on public.projects;
drop policy if exists "projects_select_member" on public.projects;
drop policy if exists "projects_write_admin" on public.projects;

create policy "projects_select_member" on public.projects
  for select to authenticated
  using (public.is_team_member(team_id));

create policy "projects_write_admin" on public.projects
  for all to authenticated
  using (public.is_team_admin(team_id))
  with check (public.is_team_admin(team_id));

drop policy if exists "project_repos_team_access" on public.project_repos;
drop policy if exists "project_repos_select_member" on public.project_repos;
drop policy if exists "project_repos_write_admin" on public.project_repos;

create policy "project_repos_select_member" on public.project_repos
  for select to authenticated
  using (exists (
    select 1 from public.projects p
    where p.id = project_id and public.is_team_member(p.team_id)
  ));

create policy "project_repos_write_admin" on public.project_repos
  for all to authenticated
  using (exists (
    select 1 from public.projects p
    where p.id = project_id and public.is_team_admin(p.team_id)
  ))
  with check (exists (
    select 1 from public.projects p
    where p.id = project_id and public.is_team_admin(p.team_id)
  ));

-- 5. Leave Project RPC (non-owners can leave cleanly)
create or replace function public.leave_project(p_team_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_role text;
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;

  select role into v_role
  from public.team_members
  where team_id = p_team_id and user_id = v_uid;

  if v_role is null then
    return;
  end if;

  if v_role = 'owner' then
    raise exception 'Project owners cannot leave directly. Delete the project instead.';
  end if;

  delete from public.team_members
  where team_id = p_team_id and user_id = v_uid;

  delete from public.live_presence
  where team_id = p_team_id and user_id = v_uid;
end;
$$;

-- 6. Delete Project RPC (owner only — cascades cleanly to members, boards, tasks, bugs, repos, etc.)
create or replace function public.delete_project(p_team_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_role text;
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;

  select role into v_role
  from public.team_members
  where team_id = p_team_id and user_id = v_uid;

  if v_role is distinct from 'owner' then
    raise exception 'Only the project owner can delete this project';
  end if;

  delete from public.teams where id = p_team_id;
end;
$$;

grant execute on function public.leave_project(uuid) to authenticated;
grant execute on function public.delete_project(uuid) to authenticated;

-- 7. Ensure team_members is published for Realtime (for instant kick / join detection)
do $$
begin
  alter publication supabase_realtime add table public.team_members;
exception when duplicate_object then null;
end $$;
