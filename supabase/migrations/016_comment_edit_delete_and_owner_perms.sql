create or replace function public.merge_studio_comments()
returns trigger
language plpgsql
security definer
set search_path = public
as $function$
declare
  c jsonb;
  v_uid uuid := auth.uid();
  v_is_owner boolean := false;
  v_my_name text := '';
  v_target_id text;
  v_target_uuid uuid;
  v_can_act boolean;
begin
  if jsonb_typeof(new.comments_json) is distinct from 'array' then
    new.comments_json := old.comments_json;
    return new;
  end if;

  if v_uid is not null then
    select exists (
      select 1
        from public.team_members tm
       where tm.team_id = old.team_id
         and tm.user_id = v_uid
         and tm.role = 'owner'
    ) into v_is_owner;

    select coalesce(lower(trim(display_name)), '')
      into v_my_name
      from public.profiles
     where id = v_uid;
  end if;

  for c in select value from jsonb_array_elements(new.comments_json) loop
    if c->>'removeAttachment' is not null then
      select coalesce(jsonb_agg(x), '[]'::jsonb)
        into old.comments_json
        from jsonb_array_elements(coalesce(old.comments_json, '[]'::jsonb)) x
       where not (coalesce(x->>'isAttachment', 'false') = 'true' and x->>'id' = c->>'removeAttachment');

    elsif c->>'removeComment' is not null then
      v_target_id := c->>'removeComment';
      begin
        v_target_uuid := v_target_id::uuid;
      exception when others then
        v_target_uuid := null;
      end;

      v_can_act := v_is_owner
        or (
          v_target_uuid is not null and exists (
            select 1 from public.bug_comments bc
             where bc.id = v_target_uuid and bc.author_id = v_uid
          )
        )
        or exists (
          select 1
            from jsonb_array_elements(coalesce(old.comments_json, '[]'::jsonb)) x
           where x->>'id' = v_target_id
             and coalesce(x->>'isAttachment', 'false') <> 'true'
             and (
               x->>'authorId' = v_uid::text
               or (v_my_name <> '' and lower(trim(coalesce(x->>'author', ''))) = v_my_name)
             )
        );

      if not v_can_act then
        raise exception 'Not authorized to delete this comment';
      end if;

      if v_target_uuid is not null then
        delete from public.bug_comments where id = v_target_uuid and bug_id = old.id;
      end if;

      select coalesce(jsonb_agg(x), '[]'::jsonb)
        into old.comments_json
        from jsonb_array_elements(coalesce(old.comments_json, '[]'::jsonb)) x
       where x->>'id' is distinct from v_target_id;

    elsif c->>'editComment' is not null then
      v_target_id := c->>'editComment';
      begin
        v_target_uuid := v_target_id::uuid;
      exception when others then
        v_target_uuid := null;
      end;

      v_can_act := v_is_owner
        or (
          v_target_uuid is not null and exists (
            select 1 from public.bug_comments bc
             where bc.id = v_target_uuid and bc.author_id = v_uid
          )
        )
        or exists (
          select 1
            from jsonb_array_elements(coalesce(old.comments_json, '[]'::jsonb)) x
           where x->>'id' = v_target_id
             and coalesce(x->>'isAttachment', 'false') <> 'true'
             and (
               x->>'authorId' = v_uid::text
               or (v_my_name <> '' and lower(trim(coalesce(x->>'author', ''))) = v_my_name)
             )
        );

      if not v_can_act then
        raise exception 'Not authorized to edit this comment';
      end if;

      if v_target_uuid is not null then
        update public.bug_comments
           set body = coalesce(c->>'body', '')
         where id = v_target_uuid and bug_id = old.id;
      end if;

      select coalesce(
        jsonb_agg(
          case
            when x->>'id' = v_target_id then
              (x || jsonb_build_object(
                'body', coalesce(c->>'body', ''),
                'editedAt', coalesce(c->>'editedAt', to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
              ))
            else x
          end
        ),
        '[]'::jsonb
      )
        into old.comments_json
        from jsonb_array_elements(coalesce(old.comments_json, '[]'::jsonb)) x;

    elsif c->>'id' is not null and not exists (
      select 1 from jsonb_array_elements(coalesce(old.comments_json, '[]'::jsonb)) x where x->>'id' = c->>'id'
    ) then
      insert into public.bug_comments(id, bug_id, author_id, body, attachment)
        values ((c->>'id')::uuid, old.id, v_uid, coalesce(c->>'body', ''), c->>'imageUrl')
        on conflict(id) do nothing;
      old.comments_json := coalesce(old.comments_json, '[]'::jsonb) || jsonb_build_array(c);
    end if;
  end loop;

  new.comments_json := old.comments_json;
  return new;
end
$function$;

drop policy if exists chat_delete_own on public.chat_messages;
create policy chat_delete_own on public.chat_messages
  for delete
  using (
    user_id = auth.uid()
    or exists (
      select 1
        from public.team_members tm
       where tm.team_id = chat_messages.team_id
         and tm.user_id = auth.uid()
         and tm.role = 'owner'
    )
  );
