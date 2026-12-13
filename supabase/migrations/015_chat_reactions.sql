alter table public.chat_messages
  add column if not exists reactions jsonb not null default '[]'::jsonb;

create or replace function public.toggle_chat_reaction(
  p_message_id uuid,
  p_emoji text default '👍'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_team_id uuid;
  v_reactions jsonb;
  v_name text;
  v_exists boolean;
  v_next jsonb;
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;

  select team_id, coalesce(reactions, '[]'::jsonb)
    into v_team_id, v_reactions
    from public.chat_messages
   where id = p_message_id;

  if v_team_id is null then
    raise exception 'Message not found';
  end if;

  if not public.is_team_member(v_team_id) then
    raise exception 'Not authorized';
  end if;

  select coalesce(nullif(trim(display_name), ''), split_part(email, '@', 1), 'Teammate')
    into v_name
    from public.profiles
   where id = v_uid;

  v_name := coalesce(v_name, 'Teammate');

  select exists (
    select 1
      from jsonb_array_elements(v_reactions) elem
     where elem->>'userId' = v_uid::text
       and elem->>'emoji' = p_emoji
  ) into v_exists;

  if v_exists then
    select coalesce(jsonb_agg(elem), '[]'::jsonb)
      into v_next
      from jsonb_array_elements(v_reactions) elem
     where not (elem->>'userId' = v_uid::text and elem->>'emoji' = p_emoji);
  else
    v_next := v_reactions || jsonb_build_array(
      jsonb_build_object(
        'userId', v_uid::text,
        'userName', v_name,
        'emoji', p_emoji
      )
    );
  end if;

  update public.chat_messages
     set reactions = v_next
   where id = p_message_id;

  return v_next;
end;
$$;

grant execute on function public.toggle_chat_reaction(uuid, text) to authenticated;
