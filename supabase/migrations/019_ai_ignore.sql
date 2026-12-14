alter table public.tasks
  add column if not exists ai_ignore boolean not null default false;

alter table public.bugs
  add column if not exists ai_ignore boolean not null default false;
