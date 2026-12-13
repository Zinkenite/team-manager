alter table public.tasks
  add column if not exists file_paths jsonb not null default '[]'::jsonb;
