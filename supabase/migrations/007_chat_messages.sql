-- Migration 007: Team Chat Messages with Realtime & Own-Message Edit/Delete RLS
-- Safe to run multiple times (idempotent).

create table if not exists public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  author_name text not null,
  body text not null,
  edited_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_chat_messages_team_created
  on public.chat_messages (team_id, created_at asc);

alter table public.chat_messages enable row level security;

grant select, insert, update, delete on public.chat_messages to authenticated;

drop policy if exists "chat_select_member" on public.chat_messages;
create policy "chat_select_member" on public.chat_messages
  for select to authenticated
  using (public.is_team_member(team_id));

drop policy if exists "chat_insert_own" on public.chat_messages;
create policy "chat_insert_own" on public.chat_messages
  for insert to authenticated
  with check (public.is_team_member(team_id) and user_id = auth.uid());

drop policy if exists "chat_update_own" on public.chat_messages;
create policy "chat_update_own" on public.chat_messages
  for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists "chat_delete_own" on public.chat_messages;
create policy "chat_delete_own" on public.chat_messages
  for delete to authenticated
  using (user_id = auth.uid());

do $$
begin
  alter publication supabase_realtime add table public.chat_messages;
exception when duplicate_object then null;
end $$;
