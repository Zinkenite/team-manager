-- Migration 004: Grant authenticated role table privileges (required by Supabase with RLS)
-- + HACK- invite code prefix + atomic create_project_with_repos RPC.

grant usage on schema public to authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
alter default privileges in schema public
  grant select, insert, update, delete on tables to authenticated;

-- Update invite code generator to use HACK- prefix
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

-- Atomic RPC: Creates a Project (workspace/team) + binds its initial tracked Git repositories
-- so teammates immediately inherit all tracked repos when they join!
create or replace function public.create_project_with_repos(
  p_project_name text,
  p_repos jsonb default '[]'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_team_id uuid;
  v_project_id uuid;
  v_slug text;
  v_code text;
  v_repo jsonb;
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;
  if trim(coalesce(p_project_name, '')) = '' then
    raise exception 'Project name cannot be empty';
  end if;

  -- Ensure caller profile exists
  insert into public.profiles (id, email, display_name)
  select u.id, coalesce(u.email, ''), coalesce(u.raw_user_meta_data ->> 'display_name', split_part(coalesce(u.email, 'dev'), '@', 1))
  from auth.users u
  where u.id = v_uid
  on conflict (id) do nothing;

  v_slug := lower(regexp_replace(trim(p_project_name), '[^a-zA-Z0-9]+', '-', 'g')) || '-' || substr(gen_random_uuid()::text, 1, 6);
  v_code := public.generate_invite_code();

  -- Create workspace/team row (represents the Project workspace)
  insert into public.teams (name, slug, invite_code, created_by)
  values (trim(p_project_name), v_slug, v_code, v_uid)
  returning id into v_team_id;

  insert into public.team_members (team_id, user_id, role, weekly_target_hours)
  values (v_team_id, v_uid, 'owner', 20.0)
  on conflict (team_id, user_id) do nothing;

  -- Create primary tracked project row under this workspace
  insert into public.projects (team_id, name, slug, color, weekly_target_hours, description)
  values (v_team_id, trim(p_project_name), v_slug, '#10B981', 20.0, '')
  returning id into v_project_id;

  -- Insert all initial tracked Git repositories
  if jsonb_typeof(p_repos) = 'array' then
    for v_repo in select * from jsonb_array_elements(p_repos)
    loop
      if coalesce(v_repo ->> 'normalized_url', '') != '' then
        insert into public.project_repos (project_id, normalized_url, raw_url, label)
        values (
          v_project_id,
          lower(trim(v_repo ->> 'normalized_url')),
          trim(coalesce(v_repo ->> 'raw_url', v_repo ->> 'normalized_url')),
          coalesce(nullif(trim(v_repo ->> 'label'), ''), 'Tracked Repo')
        )
        on conflict (project_id, normalized_url) do nothing;
      end if;
    end loop;
  end if;

  return jsonb_build_object(
    'team_id', v_team_id,
    'project_id', v_project_id,
    'project_name', trim(p_project_name),
    'invite_code', v_code,
    'role', 'owner'
  );
end;
$$;

grant execute on function public.create_project_with_repos(text, jsonb) to authenticated;
