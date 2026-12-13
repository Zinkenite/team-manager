alter table public.tasks
  add column if not exists attachments jsonb not null default '[]'::jsonb;
