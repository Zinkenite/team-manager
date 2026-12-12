-- Runetrack Studio Schema for Supabase (PostgreSQL 15+)
-- Run this in Supabase SQL Editor or via `supabase db push`.

create extension if not exists "pgcrypto";

-- ============================================================================
-- 1. PROFILES & TEAMS
-- ============================================================================

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  display_name text not null,
  avatar_url text,
  availability text not null default 'available'
    check (availability in ('available', 'busy', 'away', 'offline')),
  weekly_target_hours numeric(5,2) not null default 20.0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.teams (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique,
  discord_webhook_url text,
  github_repo text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.team_members (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  role text not null default 'member'
    check (role in ('owner', 'admin', 'member')),
  weekly_target_hours numeric(5,2) not null default 20.0,
  joined_at timestamptz not null default now(),
  unique (team_id, user_id)
);

create table if not exists public.team_invitations (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams(id) on delete cascade,
  email text not null,
  role text not null default 'member'
    check (role in ('admin', 'member')),
  invited_by uuid references auth.users(id) on delete set null,
  status text not null default 'pending'
    check (status in ('pending', 'accepted', 'revoked')),
  created_at timestamptz not null default now()
);

-- ============================================================================
-- 2. APPROVED PROJECTS & GIT REPOSITORY IDENTITIES
-- ============================================================================

create table if not exists public.projects (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams(id) on delete cascade,
  name text not null,
  slug text not null,
  color text not null default '#7C6AF6',
  weekly_target_hours numeric(5,2) not null default 40.0,
  description text default '',
  created_at timestamptz not null default now(),
  unique (team_id, slug)
);

create table if not exists public.project_repos (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  normalized_url text not null,
  raw_url text not null,
  root_commit text,
  label text not null default 'Primary Repo',
  created_at timestamptz not null default now(),
  unique (project_id, normalized_url)
);

-- ============================================================================
-- 3. TIME ENTRIES & LIVE PRESENCE
-- ============================================================================

create table if not exists public.time_entries (
  id uuid primary key,
  team_id uuid references public.teams(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  project_id uuid references public.projects(id) on delete set null,
  project_name text not null,
  repo_identity text,
  app_name text not null check (app_name in ('godot', 'blender', 'manual')),
  source text not null check (source in ('automatic', 'manual')),
  started_at timestamptz not null,
  ended_at timestamptz not null,
  duration_seconds integer not null check (duration_seconds >= 0),
  verified boolean not null default true,
  category text default 'development',
  notes text default '',
  task_id uuid,
  created_at timestamptz not null default now()
);

create index if not exists idx_time_entries_user_started
  on public.time_entries (user_id, started_at desc);

create index if not exists idx_time_entries_team_started
  on public.time_entries (team_id, started_at desc);

create table if not exists public.live_presence (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  team_id uuid references public.teams(id) on delete cascade,
  display_name text not null,
  state text not null check (state in ('tracking', 'idle', 'paused', 'inactive', 'unverified')),
  app_name text,
  project_name text,
  session_started_at timestamptz,
  updated_at timestamptz not null default now()
);

-- ============================================================================
-- 4. TASKS (KANBAN / TO-DO), MILESTONES (ROADMAP), BUGS, FEEDBACK
-- ============================================================================

create table if not exists public.milestones (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams(id) on delete cascade,
  project_id uuid references public.projects(id) on delete set null,
  title text not null,
  description text default '',
  status text not null default 'planned'
    check (status in ('planned', 'in_progress', 'completed', 'delayed')),
  start_date date,
  target_date date,
  progress integer not null default 0 check (progress >= 0 and progress <= 100),
  created_at timestamptz not null default now()
);

create table if not exists public.tasks (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams(id) on delete cascade,
  project_id uuid references public.projects(id) on delete set null,
  milestone_id uuid references public.milestones(id) on delete set null,
  title text not null,
  description text default '',
  status text not null default 'todo'
    check (status in ('backlog', 'todo', 'in_progress', 'review', 'done')),
  priority text not null default 'medium'
    check (priority in ('urgent', 'high', 'medium', 'low')),
  assignee_id uuid references public.profiles(id) on delete set null,
  due_date date,
  estimated_hours numeric(6,2) default 0,
  tracked_seconds integer not null default 0,
  subtasks jsonb not null default '[]'::jsonb,
  depends_on uuid[] not null default '{}',
  github_pr_url text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.bugs (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams(id) on delete cascade,
  project_id uuid references public.projects(id) on delete set null,
  title text not null,
  severity text not null default 'medium'
    check (severity in ('critical', 'high', 'medium', 'low')),
  status text not null default 'open'
    check (status in ('open', 'triaged', 'in_progress', 'fixed', 'closed')),
  repro_steps text not null default '',
  expected_behavior text default '',
  screenshot_url text,
  assignee_id uuid references public.profiles(id) on delete set null,
  reporter_id uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.bug_comments (
  id uuid primary key default gen_random_uuid(),
  bug_id uuid not null references public.bugs(id) on delete cascade,
  author_id uuid not null references public.profiles(id) on delete cascade,
  body text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.feedback_items (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams(id) on delete cascade,
  project_id uuid references public.projects(id) on delete set null,
  title text not null,
  body text not null default '',
  category text not null default 'gameplay'
    check (category in ('gameplay', 'art', 'audio', 'ux', 'performance', 'other')),
  status text not null default 'open'
    check (status in ('open', 'under_review', 'accepted', 'converted', 'declined')),
  upvotes integer not null default 0,
  converted_task_id uuid references public.tasks(id) on delete set null,
  author_id uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.feedback_votes (
  feedback_id uuid not null references public.feedback_items(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (feedback_id, user_id)
);

-- ============================================================================
-- 5. AUTO-CREATE PROFILE ON SIGNUP
-- ============================================================================

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, display_name)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data ->> 'display_name', split_part(new.email, '@', 1))
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ============================================================================
-- 6. ROW LEVEL SECURITY (RLS)
-- ============================================================================

alter table public.profiles enable row level security;
alter table public.teams enable row level security;
alter table public.team_members enable row level security;
alter table public.team_invitations enable row level security;
alter table public.projects enable row level security;
alter table public.project_repos enable row level security;
alter table public.time_entries enable row level security;
alter table public.live_presence enable row level security;
alter table public.milestones enable row level security;
alter table public.tasks enable row level security;
alter table public.bugs enable row level security;
alter table public.bug_comments enable row level security;
alter table public.feedback_items enable row level security;
alter table public.feedback_votes enable row level security;

create or replace function public.is_team_member(target_team_id uuid)
returns boolean
language sql
stable
security definer
as $$
  select exists (
    select 1 from public.team_members tm
    where tm.team_id = target_team_id
      and tm.user_id = auth.uid()
  );
$$;

-- Profiles: users can view teammates and edit their own profile
create policy "profiles_select_authenticated" on public.profiles
  for select to authenticated using (true);

create policy "profiles_update_own" on public.profiles
  for update to authenticated using (id = auth.uid());

-- Teams
create policy "teams_select_member" on public.teams
  for select to authenticated using (public.is_team_member(id) or created_by = auth.uid());

create policy "teams_insert_authenticated" on public.teams
  for insert to authenticated with check (created_by = auth.uid());

create policy "teams_update_member" on public.teams
  for update to authenticated using (public.is_team_member(id));

-- Team Members
create policy "team_members_select" on public.team_members
  for select to authenticated using (public.is_team_member(team_id) or user_id = auth.uid());

create policy "team_members_insert" on public.team_members
  for insert to authenticated with check (user_id = auth.uid() or public.is_team_member(team_id));

-- Projects & Repos
create policy "projects_team_access" on public.projects
  for all to authenticated
  using (public.is_team_member(team_id))
  with check (public.is_team_member(team_id));

create policy "project_repos_team_access" on public.project_repos
  for all to authenticated
  using (exists (
    select 1 from public.projects p
    where p.id = project_id and public.is_team_member(p.team_id)
  ))
  with check (exists (
    select 1 from public.projects p
    where p.id = project_id and public.is_team_member(p.team_id)
  ));

-- Time entries: users write only their own entries; teammates can read team entries
create policy "time_entries_select" on public.time_entries
  for select to authenticated
  using (user_id = auth.uid() or (team_id is not null and public.is_team_member(team_id)));

create policy "time_entries_insert_own" on public.time_entries
  for insert to authenticated with check (user_id = auth.uid());

create policy "time_entries_update_own" on public.time_entries
  for update to authenticated using (user_id = auth.uid());

create policy "time_entries_delete_own" on public.time_entries
  for delete to authenticated using (user_id = auth.uid());

-- Live presence
create policy "live_presence_select" on public.live_presence
  for select to authenticated
  using (user_id = auth.uid() or (team_id is not null and public.is_team_member(team_id)));

create policy "live_presence_upsert_own" on public.live_presence
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

-- Milestones, Tasks, Bugs, Feedback
create policy "milestones_team_access" on public.milestones
  for all to authenticated
  using (public.is_team_member(team_id))
  with check (public.is_team_member(team_id));

create policy "tasks_team_access" on public.tasks
  for all to authenticated
  using (public.is_team_member(team_id))
  with check (public.is_team_member(team_id));

create policy "bugs_team_access" on public.bugs
  for all to authenticated
  using (public.is_team_member(team_id))
  with check (public.is_team_member(team_id));

create policy "bug_comments_team_access" on public.bug_comments
  for all to authenticated
  using (exists (
    select 1 from public.bugs b
    where b.id = bug_id and public.is_team_member(b.team_id)
  ))
  with check (author_id = auth.uid());

create policy "feedback_team_access" on public.feedback_items
  for all to authenticated
  using (public.is_team_member(team_id))
  with check (public.is_team_member(team_id));

create policy "feedback_votes_access" on public.feedback_votes
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

-- Enable Realtime on live tables
alter publication supabase_realtime add table public.live_presence;
alter publication supabase_realtime add table public.time_entries;
alter publication supabase_realtime add table public.tasks;
alter publication supabase_realtime add table public.bugs;
alter publication supabase_realtime add table public.feedback_items;
