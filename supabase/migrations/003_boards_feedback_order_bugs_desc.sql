-- Migration 003: Multi-Board To-Do, Editable Columns, Simplified Bug Description, Feedback Ordering
-- Safe to run on top of 001 + 002 (idempotent).

-- 1. Studio Boards table (vertical stack of boards with editable columns)
create table if not exists public.boards (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams(id) on delete cascade,
  name text not null,
  columns jsonb not null default '[
    {"id":"ideas","title":"Ideas","color":"#94A3B8"},
    {"id":"todo","title":"To Do","color":"#38BDF8"},
    {"id":"in_progress","title":"In Progress","color":"#7C6AF6"},
    {"id":"done","title":"Done","color":"#22C55E"}
  ]'::jsonb,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

alter table public.boards enable row level security;

do $$
begin
  create policy "boards_team_access" on public.boards
    for all to authenticated
    using (public.is_team_member(team_id))
    with check (public.is_team_member(team_id));
exception when duplicate_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.boards;
exception when duplicate_object then null;
end $$;

-- 2. Tasks: allow any custom column id on status + link to board_id
alter table public.tasks
  add column if not exists board_id uuid references public.boards(id) on delete set null;

-- Drop rigid status check constraint so custom/renamed columns work freely
do $$
declare
  c_name text;
begin
  select conname into c_name
  from pg_constraint
  where conrelid = 'public.tasks'::regclass
    and contype = 'c'
    and pg_get_constraintdef(oid) like '%status%';
  if c_name is not null then
    execute format('alter table public.tasks drop constraint %I', c_name);
  end if;
end $$;

-- 3. Bugs: add clean description column
alter table public.bugs
  add column if not exists description text not null default '';

-- 4. Feedback: add sort_order for drag-and-drop ordering
alter table public.feedback_items
  add column if not exists sort_order integer not null default 0;
