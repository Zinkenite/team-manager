-- Migration 009: Guarantee Team Roster visibility & Realtime sync for all project members.
-- Safe to run multiple times (idempotent).

-- 1. Ensure is_team_member has explicit search_path and execute grant
create or replace function public.is_team_member(target_team_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.team_members tm
    where tm.team_id = target_team_id
      and tm.user_id = auth.uid()
  );
$$;

grant execute on function public.is_team_member(uuid) to authenticated;

-- 2. Ensure profiles & team_members SELECT policies allow teammates to see each other
drop policy if exists "profiles_select_authenticated" on public.profiles;
create policy "profiles_select_authenticated" on public.profiles
  for select to authenticated using (true);

drop policy if exists "team_members_select" on public.team_members;
create policy "team_members_select" on public.team_members
  for select to authenticated
  using (public.is_team_member(team_id) or user_id = auth.uid());

-- 3. Backfill any missing profiles for auth.users (safety net)
insert into public.profiles (id, email, display_name)
select
  u.id,
  coalesce(u.email, ''),
  coalesce(u.raw_user_meta_data ->> 'display_name', split_part(coalesce(u.email, 'dev'), '@', 1))
from auth.users u
on conflict (id) do nothing;

-- 4. SECURITY DEFINER RPC to reliably fetch the full team roster for any verified member
create or replace function public.get_team_roster(p_team_id uuid)
returns table (
  user_id uuid,
  display_name text,
  email text,
  availability text,
  git_email text,
  git_name text,
  role text,
  weekly_target_hours double precision
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    return;
  end if;

  if not exists (
    select 1 from public.team_members tm
    where tm.team_id = p_team_id and tm.user_id = auth.uid()
  ) then
    return;
  end if;

  return query
  select
    tm.user_id,
    coalesce(nullif(trim(p.display_name), ''), split_part(coalesce(p.email, 'Member'), '@', 1)) as display_name,
    coalesce(p.email, '') as email,
    coalesce(p.availability, 'available') as availability,
    coalesce(p.git_email, '') as git_email,
    coalesce(p.git_name, '') as git_name,
    coalesce(tm.role, 'member') as role,
    coalesce(tm.weekly_target_hours, 20.0)::double precision as weekly_target_hours
  from public.team_members tm
  left join public.profiles p on p.id = tm.user_id
  where tm.team_id = p_team_id
  order by
    case tm.role when 'owner' then 0 when 'admin' then 1 else 2 end,
    tm.joined_at asc;
end;
$$;

grant execute on function public.get_team_roster(uuid) to authenticated;

-- 5. Ensure team_members is in supabase_realtime publication
do $$
begin
  alter publication supabase_realtime add table public.team_members;
exception when duplicate_object then null;
end $$;
