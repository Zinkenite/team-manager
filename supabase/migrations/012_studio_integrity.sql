-- Refresh privileged functions on databases that ran older versions.
create or replace function public.regenerate_team_invite_code(p_team_id uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_role text;
  v_code text;
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;

  select role into v_role
  from public.team_members
  where team_id = p_team_id and user_id = v_uid;

  if v_role is null or v_role not in ('owner', 'admin') then
    raise exception 'Only team owners or admins can regenerate the invite code';
  end if;

  v_code := public.generate_invite_code();
  update public.teams set invite_code = v_code where id = p_team_id;
  return v_code;
end;
$$;

-- Migration 005: Owner Kick Member RPC + Delete Own Account RPC
-- Run this in Supabase SQL Editor.

-- 1. Kick a member from a project (owner/admin only, cannot kick owner or self)
create or replace function public.kick_project_member(
  p_team_id uuid,
  p_target_user_id uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_caller uuid := auth.uid();
  v_caller_role text;
  v_target_role text;
begin
  if v_caller is null then
    raise exception 'Not authenticated';
  end if;
  if v_caller = p_target_user_id then
    raise exception 'You cannot kick yourself';
  end if;

  select role into v_caller_role
  from public.team_members
  where team_id = p_team_id and user_id = v_caller;

  if v_caller_role is null or v_caller_role not in ('owner', 'admin') then
    raise exception 'Only the project owner or an admin can remove members';
  end if;

  select role into v_target_role
  from public.team_members
  where team_id = p_team_id and user_id = p_target_user_id;

  if v_target_role = 'owner' then
    raise exception 'Cannot remove the project owner';
  end if;

  delete from public.team_members
  where team_id = p_team_id and user_id = p_target_user_id;

  delete from public.live_presence
  where team_id = p_team_id and user_id = p_target_user_id;
end;
$$;

-- 2. Delete the currently authenticated user's own account (cascades to profile, memberships, time entries)
create or replace function public.delete_own_account()
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;

  delete from auth.users where id = v_uid;
end;
$$;

grant execute on function public.kick_project_member(uuid, uuid) to authenticated;
grant execute on function public.delete_own_account() to authenticated;
create or replace function public.delete_project(p_team_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_role text;
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;

  select role into v_role
  from public.team_members
  where team_id = p_team_id and user_id = v_uid;

  if v_role is distinct from 'owner' then
    raise exception 'Only the project owner can delete this project';
  end if;

  delete from public.teams where id = p_team_id;
end;
$$;

-- HackTrack v0.10.2. Run after migrations 001 through 011.
-- Existing team creation and joining use authenticated server functions.
drop policy if exists team_members_insert on public.team_members;
revoke insert, update, delete on public.team_members from public, anon, authenticated;
grant update(weekly_target_hours) on public.team_members to authenticated;
drop policy if exists teams_update_member on public.teams;
drop policy if exists teams_insert_authenticated on public.teams;
drop policy if exists profiles_select_authenticated on public.profiles;
drop policy if exists profiles_select_team on public.profiles;
create policy profiles_select_team on public.profiles for select to authenticated
using (id=auth.uid() or exists (select 1 from public.team_members m
  where m.user_id=profiles.id and public.is_team_member(m.team_id)));

-- Keep private project screenshots accessible through existing team-prefixed paths.
insert into storage.buckets(id,name,public) values ('studio-media','studio-media',false)
on conflict(id) do update set public=false;
drop policy if exists studio_media_public_read on storage.objects;
drop policy if exists studio_media_auth_upload on storage.objects;
drop policy if exists studio_media_auth_delete on storage.objects;
drop policy if exists studio_member_read on storage.objects;
drop policy if exists studio_member_upload on storage.objects;
drop policy if exists studio_member_delete on storage.objects;
create policy studio_member_read on storage.objects for select to authenticated
using (bucket_id='studio-media' and exists (select 1 from public.team_members m
  where m.user_id=auth.uid() and m.team_id::text=split_part(objects.name,'/',1)));
create policy studio_member_upload on storage.objects for insert to authenticated
with check (bucket_id='studio-media' and exists (select 1 from public.team_members m
  where m.user_id=auth.uid() and m.team_id::text=split_part(objects.name,'/',1)));
create policy studio_member_delete on storage.objects for delete to authenticated
using (bucket_id='studio-media' and exists (select 1 from public.team_members m
  where m.user_id=auth.uid() and m.team_id::text=split_part(objects.name,'/',1)
  and (m.role in ('owner','admin') or objects.owner_id=auth.uid()::text)));

-- Merge new comments by ID under the bug row lock, including writes by older clients.
-- Keep comments_json as a compatible projection for Realtime and legacy clients.
alter table public.bug_comments add column if not exists attachment text;
create or replace function public.merge_studio_comments() returns trigger
language plpgsql security invoker set search_path=public as $$
declare c jsonb;
begin
  if jsonb_typeof(new.comments_json) is distinct from 'array' then
    new.comments_json := old.comments_json;
    return new;
  end if;
  for c in select value from jsonb_array_elements(new.comments_json) loop
    if c->>'removeAttachment' is not null then
      select coalesce(jsonb_agg(x),'[]') into old.comments_json from jsonb_array_elements(old.comments_json) x
      where not (coalesce(x->>'isAttachment','false')='true' and x->>'id'=c->>'removeAttachment');
    elsif c->>'id' is not null and not exists (
      select 1 from jsonb_array_elements(coalesce(old.comments_json,'[]')) x where x->>'id'=c->>'id'
    ) then
      insert into public.bug_comments(id,bug_id,author_id,body,attachment)
        values ((c->>'id')::uuid,old.id,auth.uid(),coalesce(c->>'body',''),c->>'imageUrl')
        on conflict(id) do nothing;
      old.comments_json := coalesce(old.comments_json,'[]') || jsonb_build_array(c);
    end if;
  end loop;
  new.comments_json := old.comments_json;
  return new;
end $$;
drop trigger if exists studio_comment_merge on public.bugs;
create trigger studio_comment_merge before update of comments_json on public.bugs
for each row execute function public.merge_studio_comments();
drop policy if exists bug_comments_team_access on public.bug_comments;
drop policy if exists studio_comment_read on public.bug_comments;
drop policy if exists studio_comment_add on public.bug_comments;
create policy studio_comment_read on public.bug_comments for select to authenticated
using (exists(select 1 from public.bugs b where b.id=bug_id and public.is_team_member(b.team_id)));
create policy studio_comment_add on public.bug_comments for insert to authenticated
with check (author_id=auth.uid() and exists(select 1 from public.bugs b where b.id=bug_id and public.is_team_member(b.team_id)));

create or replace function public.convert_studio_feedback(p_team uuid,p_feedback uuid,p_task uuid,p_board uuid,p_status text)
returns uuid language plpgsql security invoker set search_path=public as $$
declare f public.feedback_items;
begin
  select * into strict f from public.feedback_items where id=p_feedback and team_id=p_team for update;
  if f.converted_task_id is not null then return f.converted_task_id; end if;
  if p_board is not null and not exists(select 1 from public.boards b where b.team_id=p_team and b.id=p_board
    and exists(select 1 from jsonb_array_elements(b.columns) c where c->>'id'=p_status))
    then raise exception 'Choose an existing board and column' using errcode='22023'; end if;
  insert into public.tasks(id,team_id,board_id,project_id,title,description,status,priority,assignee_name,estimated_hours,created_by)
  values(p_task,p_team,p_board,f.project_id,f.title,'Feedback ('||f.category||')'||chr(10)||f.body,p_status,'medium','All',2,auth.uid());
  update public.feedback_items set status='converted',converted_task_id=p_task where id=f.id;
  return p_task;
end $$;

create or replace function public.move_and_remove_board(p_team uuid,p_board uuid,p_destination uuid,p_column text)
returns void language plpgsql security invoker set search_path=public as $$
begin
  perform 1 from public.boards where id=p_board and team_id=p_team for update;
  if not found then return; end if;
  if p_destination=p_board or not exists(select 1 from public.boards b where b.team_id=p_team and b.id=p_destination
    and exists(select 1 from jsonb_array_elements(b.columns) c where c->>'id'=p_column))
    then raise exception 'Choose a destination board and column' using errcode='22023'; end if;
  update public.tasks set board_id=p_destination,status=p_column,updated_at=now() where team_id=p_team and board_id=p_board;
  delete from public.boards where id=p_board and team_id=p_team;
end $$;

-- Daily totals use the reporting timezone, including DST and sessions crossing midnight.
create or replace function public.studio_daily_time(p_team uuid,p_from timestamptz,p_to timestamptz,p_zone text)
returns table(work_day date,user_id uuid,app_name text,seconds bigint)
language sql stable security invoker set search_path=public as $$
  with source as (
    select t.user_id,t.app_name,t.id,date_trunc('second',t.started_at) a,
      date_trunc('second',t.started_at)+t.duration_seconds*interval '1 second' b
    from public.time_entries t where t.team_id=p_team and t.started_at<p_to
      and t.ended_at>=p_from
  ), spans as (
    select s.user_id,s.app_name,greatest(p_from,s.a,
      max(s.b) over(partition by s.user_id order by s.a,s.id rows between unbounded preceding and 1 preceding)) a,
      least(s.b,p_to) b from source s
  )
  select day_start::date,s.user_id,s.app_name,
    sum(floor(extract(epoch from least(s.b,(day_start+interval '1 day') at time zone p_zone)-s.a))
        -floor(extract(epoch from greatest(s.a,day_start at time zone p_zone)-s.a)))::bigint
  from spans s cross join lateral generate_series(date_trunc('day',s.a at time zone p_zone),
    date_trunc('day',(s.b-interval '1 microsecond') at time zone p_zone),interval '1 day') day_start
  where s.b>s.a group by 1,2,3 order by 1,2,3;
$$;
create index if not exists studio_session_cursor on public.time_entries(team_id,started_at desc,id desc);
create index if not exists studio_tasks_board on public.tasks(team_id,board_id);
create index if not exists studio_members_user on public.team_members(user_id,team_id);
notify pgrst,'reload schema';
create or replace function public.studio_roster(p_team_id uuid)
returns table (
  user_id uuid,
  display_name text,
  email text,
  availability text,
  git_email text,
  git_name text,
  role text,
  weekly_target_hours double precision
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    return;
  end if;

  if not exists (
    select 1 from public.team_members tm
    where tm.team_id = p_team_id and tm.user_id = auth.uid()
  ) then
    return;
  end if;

  return query
  select
    tm.user_id,
    coalesce(nullif(trim(p.display_name), ''), split_part(coalesce(p.email, 'Member'), '@', 1)) as display_name,
    coalesce(p.email, '') as email,
    coalesce(p.availability, 'available') as availability,
    coalesce(p.git_email, '') as git_email,
    coalesce(p.git_name, '') as git_name,
    coalesce(tm.role, 'member') as role,
    coalesce(tm.weekly_target_hours, 20.0)::double precision as weekly_target_hours
  from public.team_members tm
  left join public.profiles p on p.id = tm.user_id
  where tm.team_id = p_team_id
  order by
    case tm.role when 'owner' then 0 when 'admin' then 1 else 2 end,
    tm.joined_at asc;
end;
$$;

grant execute on function public.studio_roster(uuid) to authenticated;
