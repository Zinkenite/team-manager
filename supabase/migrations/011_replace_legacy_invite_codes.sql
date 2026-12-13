-- Replace legacy invite codes using the HackTrack generator from migration 004.
do $$
declare
  legacy_team_id uuid;
begin
  for legacy_team_id in
    select id
    from public.teams
    where invite_code ilike 'RUNE-%'
    for update
  loop
    loop
      begin
        update public.teams
        set invite_code = public.generate_invite_code()
        where id = legacy_team_id;
        exit;
      exception when unique_violation then
        -- Generate another code if it is already assigned to a team.
        null;
      end;
    end loop;
  end loop;
end $$;
