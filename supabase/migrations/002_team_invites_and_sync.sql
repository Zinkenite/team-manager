-- Migration 002: Team Invite Codes, Atomic Team Creation/Join RPCs, and Full Team Sync Support
-- Safe to run on top of 001_initial_schema.sql (idempotent).

-- 1. Add invite_code to teams
alter table public.teams
  add column if not exists invite_code text unique;

-- Backfill any existing teams without an invite_code
update public.teams
set invite_code = upper(
  'HACK-' || substr(md5(id::text || random()::text), 1, 4) || '-' || substr(md5(random()::text || id::text), 5, 4)
)
where invite_code is null;

-- 2. Add lightweight display fields to tasks, bugs, feedback so team members see names without extra joins
alter table public.tasks
  add column if not exists assignee_name text not null default 'Unassigned';

alter table public.bugs
  add column if not exists assignee_name text not null default 'Unassigned',
  add column if not exists reporter_name text not null default 'Team Member',
  add column if not exists comments_json jsonb not null default '[]'::jsonb;

alter table public.feedback_items
  add column if not exists author_name text not null default 'Team Member';

-- 3. Ensure realtime includes projects, project_repos, milestones, team_members
do $$
begin
  alter publication supabase_realtime add table public.projects;
exception when duplicate_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.project_repos;
exception when duplicate_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.milestones;
exception when duplicate_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.team_members;
exception when duplicate_object then null;
end $$;

-- 4. Helper to generate clean invite codes like HACK-7K4M-9X2P
create or replace function public.generate_invite_code()
returns text
language plpgsql
as $$
declare
  chars text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  part1 text := '';
  part2 text := '';
  i int;
begin
  for i in 1..4 loop
    part1 := part1 || substr(chars, floor(random() * length(chars) + 1)::int, 1);
    part2 := part2 || substr(chars, floor(random() * length(chars) + 1)::int, 1);
  end loop;
  return 'HACK-' || part1 || '-' || part2;
end;
$$;

-- 5. Atomic Create Team RPC: creates team, generates invite code, adds caller as owner
create or replace function public.create_team_with_owner(p_team_name text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_team_id uuid;
  v_slug text;
  v_code text;
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;
  if trim(coalesce(p_team_name, '')) = '' then
    raise exception 'Team name cannot be empty';
  end if;

  -- Ensure caller has a profile row
  insert into public.profiles (id, email, display_name)
  select u.id, coalesce(u.email, ''), coalesce(u.raw_user_meta_data ->> 'display_name', split_part(coalesce(u.email, 'dev'), '@', 1))
  from auth.users u
  where u.id = v_uid
  on conflict (id) do nothing;

  v_slug := lower(regexp_replace(trim(p_team_name), '[^a-zA-Z0-9]+', '-', 'g')) || '-' || substr(gen_random_uuid()::text, 1, 6);
  v_code := public.generate_invite_code();

  insert into public.teams (name, slug, invite_code, created_by)
  values (trim(p_team_name), v_slug, v_code, v_uid)
  returning id into v_team_id;

  insert into public.team_members (team_id, user_id, role, weekly_target_hours)
  values (v_team_id, v_uid, 'owner', 20.0)
  on conflict (team_id, user_id) do nothing;

  return jsonb_build_object(
    'team_id', v_team_id,
    'team_name', trim(p_team_name),
    'invite_code', v_code,
    'role', 'owner'
  );
end;
$$;

-- 6. Atomic Join Team by Invite Code RPC: bypasses RLS lookup safely so non-members can join
create or replace function public.join_team_by_invite_code(p_invite_code text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_team record;
  v_clean_code text := upper(trim(coalesce(p_invite_code, '')));
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;
  if v_clean_code = '' then
    raise exception 'Invite code is required';
  end if;

  select id, name, invite_code into v_team
  from public.teams
  where upper(invite_code) = v_clean_code
  limit 1;

  if not found then
    raise exception 'Invalid or expired team invite code';
  end if;

  -- Ensure caller has a profile row
  insert into public.profiles (id, email, display_name)
  select u.id, coalesce(u.email, ''), coalesce(u.raw_user_meta_data ->> 'display_name', split_part(coalesce(u.email, 'dev'), '@', 1))
  from auth.users u
  where u.id = v_uid
  on conflict (id) do nothing;

  insert into public.team_members (team_id, user_id, role, weekly_target_hours)
  values (v_team.id, v_uid, 'member', 20.0)
  on conflict (team_id, user_id) do nothing;

  return jsonb_build_object(
    'team_id', v_team.id,
    'team_name', v_team.name,
    'invite_code', v_team.invite_code,
    'role', 'member'
  );
end;
$$;

-- 7. Rotate invite code (owner/admin only)
create or replace function public.regenerate_team_invite_code(p_team_id uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_role text;
  v_code text;
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;

  select role into v_role
  from public.team_members
  where team_id = p_team_id and user_id = v_uid;

  if v_role is null or v_role not in ('owner', 'admin') then
    raise exception 'Only team owners or admins can regenerate the invite code';
  end if;

  v_code := public.generate_invite_code();
  update public.teams set invite_code = v_code where id = p_team_id;
  return v_code;
end;
$$;

grant execute on function public.create_team_with_owner(text) to authenticated;
grant execute on function public.join_team_by_invite_code(text) to authenticated;
grant execute on function public.regenerate_team_invite_code(uuid) to authenticated;
