-- Migration 010: Guarantee Realtime broadcasts (including filtered UPDATE/DELETE) & authenticated grants.
-- Safe to run multiple times (idempotent).

-- 1. Ensure authenticated role has full schema/table grants (RLS enforces per-team access)
grant usage on schema public to authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
alter default privileges in schema public
  grant select, insert, update, delete on tables to authenticated;

-- 2. Set REPLICA IDENTITY FULL so team_id-filtered Realtime UPDATE/DELETE events are never dropped
alter table public.chat_messages replica identity full;
alter table public.team_members replica identity full;
alter table public.live_presence replica identity full;
alter table public.tasks replica identity full;
alter table public.bugs replica identity full;
alter table public.feedback_items replica identity full;
alter table public.boards replica identity full;
alter table public.projects replica identity full;
alter table public.project_repos replica identity full;
alter table public.time_entries replica identity full;

-- 3. Ensure every synced table is in the supabase_realtime publication
do $$
declare
  tbl text;
begin
  foreach tbl in array array[
    'teams',
    'team_members',
    'profiles',
    'projects',
    'project_repos',
    'boards',
    'tasks',
    'bugs',
    'feedback_items',
    'chat_messages',
    'live_presence',
    'time_entries'
  ]
  loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', tbl);
    exception when duplicate_object then
      null;
    end;
  end loop;
end $$;
