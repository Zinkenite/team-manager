alter table public.tasks
  add column if not exists comments jsonb not null default '[]'::jsonb;
