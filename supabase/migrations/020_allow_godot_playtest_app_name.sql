alter table public.time_entries
  drop constraint if exists time_entries_app_name_check;

alter table public.time_entries
  add constraint time_entries_app_name_check
  check (app_name in ('godot', 'godot_playtest', 'blender', 'workspace', 'manual'));
