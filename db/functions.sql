-- Beyforce phase 1 server functions.
set search_path = public, extensions;

-- ---------- players ----------
create or replace function public.create_player(p_first text, p_last text, p_dob date, p_pin text) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare v_id text;
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = 'P0001'; end if;
  if p_pin !~ '^[0-9]{4}$' then raise exception 'The PIN must be 4 digits' using errcode = 'P0001'; end if;
  if p_dob > current_date - interval '3 years' then raise exception 'Check the date of birth' using errcode = 'P0001'; end if;
  insert into public.players (account_id, first_name, last_name, dob, pin_hash)
    values (auth.uid(), trim(p_first), trim(p_last), p_dob, crypt(p_pin, gen_salt('bf')))
    returning id into v_id;
  return v_id;
end $$;

create or replace function public.update_player(p_id text, p_first text, p_last text, p_pin text, p_hidden boolean) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  if not exists (select 1 from public.players where id = p_id and (account_id = auth.uid() or public.is_organiser())) then
    raise exception 'Not your player profile' using errcode = 'P0001'; end if;
  if coalesce(p_pin, '') <> '' and p_pin !~ '^[0-9]{4}$' then raise exception 'The PIN must be 4 digits' using errcode = 'P0001'; end if;
  update public.players set first_name = trim(p_first), last_name = trim(p_last), hidden = coalesce(p_hidden, hidden),
    pin_hash = case when coalesce(p_pin, '') <> '' then crypt(p_pin, gen_salt('bf')) else pin_hash end,
    pin_fails = case when coalesce(p_pin, '') <> '' then 0 else pin_fails end,
    pin_locked_until = case when coalesce(p_pin, '') <> '' then null else pin_locked_until end
  where id = p_id;
end $$;

-- POPIA erasure: removes the player's personal information. Match results stay, shown as "Player BF-xxxx".
create or replace function public.delete_player(p_id text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.players where id = p_id and account_id = auth.uid()) then
    raise exception 'Not your player profile' using errcode = 'P0001'; end if;
  if exists (select 1 from public.registrations r join public.matches m on r.id in (m.p1, m.p2)
             where r.player_id = p_id and m.status in ('queued','live')) then
    raise exception 'This player is in a match right now. Try again after it ends.' using errcode = 'P0001'; end if;
  update public.waivers set signer_name = 'Erased', signature = '' where player_id = p_id;
  update public.players set account_id = null, first_name = 'Erased', last_name = 'player', dob = date '1900-01-02',
    pin_hash = '!', judge_level = '', hidden = true where id = p_id;
end $$;

-- ---------- decks ----------
-- A deck is a JSON array of Beys: [{"line":"BX","parts":{"blade":{"id":12},"ratchet":{"id":40},"bit":{"custom":"Gear Rush"}}}, ...]
-- Returns a list of problems; an empty list means the deck is legal.
create or replace function public.deck_problems(p_deck jsonb, p_banned int[], p_size int) returns text[]
language plpgsql stable security definer set search_path = public as $$
declare probs text[] := '{}'; bey jsonb; slot text; val jsonb; k text; seen jsonb := '{}'::jsonb; i int := 0; pname text; cnt int;
begin
  if jsonb_typeof(p_deck) <> 'array' then return array['The deck is not filled in']; end if;
  if jsonb_array_length(p_deck) <> p_size then probs := probs || format('The deck needs %s Beys', p_size); end if;
  for bey in select * from jsonb_array_elements(p_deck) loop
    i := i + 1; cnt := 0;
    for slot, val in select * from jsonb_each(coalesce(bey->'parts', '{}'::jsonb)) loop
      if val ? 'id' then
        k := 'p' || (val->>'id');
        select name into pname from public.parts where id = (val->>'id')::int;
        if pname is null then probs := probs || format('Bey %s: unknown part', i); continue; end if;
        if (val->>'id')::int = any(coalesce(p_banned, '{}')) then probs := probs || format('Bey %s: %s is banned at this event', i, pname); end if;
      elsif coalesce(trim(val->>'custom'), '') <> '' then
        k := 'c' || slot || ':' || lower(trim(val->>'custom')); pname := trim(val->>'custom');
      else continue; end if;
      cnt := cnt + 1;
      if seen ? k then probs := probs || format('%s is used on Bey %s and Bey %s', pname, seen->>k, i);
      else seen := seen || jsonb_build_object(k, i); end if;
    end loop;
    if cnt < 2 then probs := probs || format('Bey %s is missing parts', i); end if;
  end loop;
  return probs;
end $$;

-- ---------- registration ----------
create or replace function public.register_player(p_event uuid, p_player text, p_code text, p_email text, p_deck jsonb, p_waiver jsonb, p_division uuid default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare ev public.events; pl public.players; tk public.tickets; dv public.divisions; v_age int; v_reg uuid; probs text[];
  v_banned int[]; v_block boolean;
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = 'P0001'; end if;
  select * into ev from public.events where id = p_event;
  if not found or ev.status not in ('open', 'running') then raise exception 'Registration for this event is closed' using errcode = 'P0001'; end if;
  select * into pl from public.players where id = p_player and account_id = auth.uid();
  if not found then raise exception 'Not your player profile' using errcode = 'P0001'; end if;
  if exists (select 1 from public.registrations where event_id = p_event and player_id = p_player) then
    raise exception 'This player is already registered for this event' using errcode = 'P0001'; end if;

  select * into tk from public.tickets where event_id = p_event and upper(code) = upper(trim(p_code)) for update;
  if not found then raise exception 'That ticket or door code isn''t recognised for this event' using errcode = 'P0001'; end if;
  if tk.source = 'shopify' and lower(coalesce(tk.email, '')) <> lower(trim(coalesce(p_email, ''))) then
    raise exception 'The email doesn''t match the one used for that order' using errcode = 'P0001'; end if;
  if tk.used >= tk.quantity then raise exception 'All tickets on that order have been used' using errcode = 'P0001'; end if;

  v_age := public.age_on(pl.dob, ev.event_date);
  -- the chosen division if given (it must fit the player's age), otherwise the first that fits
  select * into dv from public.divisions where event_id = p_event and (p_division is null or id = p_division)
    and (min_age is null or v_age >= min_age) and (max_age is null or v_age <= max_age) order by sort limit 1;
  if not found then raise exception 'That division doesn''t fit this player''s age on the event day' using errcode = 'P0001'; end if;

  select coalesce(array_agg(x::int), '{}') into v_banned from jsonb_array_elements_text(coalesce(ev.settings->'banned', '[]')) x;
  v_block := ev.tier in ('X1', 'X2') or coalesce((ev.settings->>'blockDeckProblems')::boolean, false);
  probs := public.deck_problems(p_deck, v_banned, coalesce((ev.settings->>'deckSize')::int, 3));
  if v_block and array_length(probs, 1) > 0 then raise exception 'Deck problem: %', array_to_string(probs, '; ') using errcode = 'P0001'; end if;

  if coalesce(trim(p_waiver->>'signer_name'), '') = '' or coalesce(p_waiver->>'signature', '') = ''
     or not coalesce((p_waiver->>'agree')::boolean, false) or not coalesce((p_waiver->>'data_consent')::boolean, false) then
    raise exception 'The waiver must be signed' using errcode = 'P0001'; end if;
  if public.age_on(pl.dob, current_date) < 18 and p_waiver->>'signer_role' <> 'guardian' then
    raise exception 'A parent or guardian must sign for players under 18' using errcode = 'P0001'; end if;

  insert into public.registrations (event_id, division_id, player_id, ticket_id, deck)
    values (p_event, dv.id, p_player, tk.id, p_deck) returning id into v_reg;
  update public.tickets set used = used + 1 where id = tk.id;
  insert into public.waivers (registration_id, player_id, signer_name, signer_role, signature, wording_version, media_consent, data_consent, signed_by_account)
    values (v_reg, p_player, trim(p_waiver->>'signer_name'), coalesce(p_waiver->>'signer_role', 'self'), p_waiver->>'signature',
            coalesce(p_waiver->>'version', '1'), coalesce((p_waiver->>'media_consent')::boolean, false), true, auth.uid());
  return v_reg;
end $$;

create or replace function public.update_deck(p_reg uuid, p_deck jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare r public.registrations; ev public.events; probs text[]; v_banned int[];
begin
  select * into r from public.registrations where id = p_reg and player_id in (select id from public.players where account_id = auth.uid());
  if not found then raise exception 'Not your registration' using errcode = 'P0001'; end if;
  if r.deck_status = 'verified' then raise exception 'This deck has been checked by a judge and is locked' using errcode = 'P0001'; end if;
  select * into ev from public.events where id = r.event_id;
  if ev.status not in ('draft', 'open') or exists (select 1 from public.rounds where event_id = ev.id) then
    raise exception 'Decks are locked: the event has started' using errcode = 'P0001'; end if;
  select coalesce(array_agg(x::int), '{}') into v_banned from jsonb_array_elements_text(coalesce(ev.settings->'banned', '[]')) x;
  probs := public.deck_problems(p_deck, v_banned, coalesce((ev.settings->>'deckSize')::int, 3));
  if (ev.tier in ('X1', 'X2') or coalesce((ev.settings->>'blockDeckProblems')::boolean, false)) and array_length(probs, 1) > 0 then
    raise exception 'Deck problem: %', array_to_string(probs, '; ') using errcode = 'P0001'; end if;
  update public.registrations set deck = p_deck where id = p_reg;
end $$;

-- ---------- judges ----------
-- Judges send their player ID + PIN with every call. Each function returns {"error": "..."} for a bad PIN
-- (so the lockout count is kept) and raises for anything else.
create or replace function public.judge_login(p_judge text, p_pin text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare e text; p public.players;
begin
  e := public.pin_error(p_judge, p_pin, true); if e is not null then return jsonb_build_object('error', e); end if;
  select * into p from public.players where id = upper(trim(p_judge));
  return jsonb_build_object('id', p.id, 'name', p.first_name || ' ' || p.last_name, 'level', p.judge_level);
end $$;

-- Who may open a registered deck for a deck check: only on the event day (or once it's running),
-- and never a deck in a division the judge is playing in.
create or replace function public.judge_deck_guard(p_judge text, r public.registrations) returns void
language plpgsql security definer set search_path = public as $$
declare ev public.events; jid text := upper(trim(p_judge));
begin
  select * into ev from public.events where id = r.event_id;
  if ev.status = 'finished' then raise exception 'This event has finished' using errcode = 'P0001'; end if;
  if ev.status <> 'running' and ev.event_date <> (now() at time zone 'Africa/Johannesburg')::date then
    raise exception 'Decks can only be opened on the event day' using errcode = 'P0001'; end if;
  if r.player_id = jid then raise exception 'You can''t check your own deck' using errcode = 'P0001'; end if;
  if exists (select 1 from public.registrations x where x.event_id = r.event_id and x.division_id = r.division_id and x.player_id = jid and not x.dropped) then
    raise exception 'You''re playing in this division, so another judge or an organiser checks these decks' using errcode = 'P0001'; end if;
end $$;

create or replace function public.judge_deck(p_judge text, p_pin text, p_reg uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare e text; r public.registrations;
begin
  e := public.pin_error(p_judge, p_pin, true); if e is not null then return jsonb_build_object('error', e); end if;
  select * into r from public.registrations where id = p_reg;
  if not found then raise exception 'Registration not found' using errcode = 'P0001'; end if;
  perform public.judge_deck_guard(p_judge, r);
  insert into public.audit_log (event_id, actor, action, detail)
    values (r.event_id, upper(trim(p_judge)), 'deck_viewed', jsonb_build_object('player', r.player_id, 'via', 'deck check'));
  return jsonb_build_object('id', r.id, 'player_id', r.player_id, 'deck', r.deck, 'deck_status', r.deck_status, 'deck_note', r.deck_note,
    'verified_by', r.deck_verified_by, 'event_id', r.event_id);
end $$;

create or replace function public.judge_verify_deck(p_judge text, p_pin text, p_reg uuid, p_deck jsonb, p_note text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare e text; j public.players; r public.registrations;
begin
  e := public.pin_error(p_judge, p_pin, true); if e is not null then return jsonb_build_object('error', e); end if;
  select * into j from public.players where id = upper(trim(p_judge));
  select * into r from public.registrations where id = p_reg for update;
  if not found then raise exception 'Registration not found' using errcode = 'P0001'; end if;
  perform public.judge_deck_guard(p_judge, r);
  if r.deck_status = 'verified' and j.judge_level <> 'head' then raise exception 'This deck is locked. A head judge can change it.' using errcode = 'P0001'; end if;
  if p_deck is not null and p_deck <> r.deck and coalesce(trim(p_note), '') = '' then
    raise exception 'Give a reason for changing the deck' using errcode = 'P0001'; end if;
  update public.registrations set deck = coalesce(p_deck, deck), deck_status = 'verified', deck_verified_by = j.id,
    deck_note = coalesce(nullif(trim(p_note), ''), deck_note) where id = p_reg;
  insert into public.audit_log (event_id, actor, action, detail) values (r.event_id, j.id, 'deck_verified',
    jsonb_build_object('registration', p_reg, 'changed', p_deck is not null and p_deck <> r.deck, 'note', p_note));
  return '{}'::jsonb;
end $$;

-- Stations: a judge can cover several; handing over swaps them out.
create or replace function public.judge_station(p_judge text, p_pin text, p_station uuid, p_action text, p_to text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare e text; jid text := upper(trim(p_judge)); s public.stations;
begin
  e := public.pin_error(p_judge, p_pin, true); if e is not null then return jsonb_build_object('error', e); end if;
  select * into s from public.stations where id = p_station for update;
  if not found then raise exception 'Station not found' using errcode = 'P0001'; end if;
  if p_action = 'take' then
    update public.stations set judges = array_append(array_remove(judges, jid), jid) where id = s.id;
  elsif p_action = 'leave' then
    update public.stations set judges = array_remove(judges, jid) where id = s.id;
  elsif p_action = 'handover' then
    if not exists (select 1 from public.players where id = upper(trim(p_to)) and judge_level <> '') then
      raise exception 'That player ID isn''t a judge' using errcode = 'P0001'; end if;
    update public.stations set judges = array_append(array_remove(array_remove(judges, jid), upper(trim(p_to))), upper(trim(p_to))) where id = s.id;
  else raise exception 'Unknown action' using errcode = 'P0001'; end if;
  insert into public.audit_log (event_id, actor, action, detail) values (s.event_id, jid, 'station_' || p_action, jsonb_build_object('station', s.number, 'to', p_to));
  perform public.assign_stations(s.event_id);
  return '{}'::jsonb;
end $$;

-- Send waiting matches to free stations. A station never gets a match that every one of its judges is playing in,
-- and a player is never put in two matches at once.
create or replace function public.assign_stations(p_event uuid) returns int
language plpgsql security definer set search_path = public as $$
declare s record; m record; n int := 0; busy uuid[];
begin
  for s in select st.* from public.stations st where st.event_id = p_event and st.active
             and not exists (select 1 from public.matches x where x.station_id = st.id and x.status in ('queued','live'))
           order by st.number loop
    select coalesce(array_agg(r), '{}') into busy from (
      select p1 as r from public.matches where event_id = p_event and status in ('queued','live') and p1 is not null
      union all select p2 from public.matches where event_id = p_event and status in ('queued','live') and p2 is not null) z;
    select mt.* into m from public.matches mt
      join public.rounds rd on rd.id = mt.round_id
      left join public.registrations r1 on r1.id = mt.p1
      left join public.registrations r2 on r2.id = mt.p2
      where mt.event_id = p_event and mt.status = 'waiting' and mt.p1 is not null and mt.p2 is not null
        and not (mt.p1 = any(busy)) and not (mt.p2 = any(busy))
        and (cardinality(s.judges) = 0 or exists (select 1 from unnest(s.judges) jj where jj <> r1.player_id and jj <> r2.player_id))
      order by mt.queued_at, rd.number, mt.slot limit 1;
    if found then
      update public.matches set status = 'queued', station_id = s.id, updated_at = now() where id = m.id;
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;

create or replace function public.recalc_match(p_match uuid) returns void
language plpgsql security definer set search_path = public as $$
declare m public.matches; s1 int; s2 int;
begin
  select * into m from public.matches where id = p_match;
  select coalesce(sum(points) filter (where scorer = m.p1), 0), coalesce(sum(points) filter (where scorer = m.p2), 0)
    into s1, s2 from public.battles where match_id = p_match and not voided;
  update public.matches set score1 = s1, score2 = s2,
    winner = case when s1 >= m.target and s1 > s2 then m.p1 when s2 >= m.target and s2 > s1 then m.p2 else null end,
    updated_at = now() where id = p_match;
end $$;

-- Checks shared by the scoring functions. The PIN is checked by the caller first.
create or replace function public.judge_match_guard(p_judge text, p_match uuid, p_allow_done boolean default false) returns public.matches
language plpgsql security definer set search_path = public as $$
declare m public.matches;
begin
  select * into m from public.matches where id = p_match for update;
  if not found then raise exception 'Match not found' using errcode = 'P0001'; end if;
  if exists (select 1 from public.registrations where id in (m.p1, m.p2) and player_id = upper(trim(p_judge))) then
    raise exception 'You can''t judge a match you are playing in' using errcode = 'P0001'; end if;
  if m.status = 'done' and not p_allow_done then raise exception 'This match is already confirmed' using errcode = 'P0001'; end if;
  if m.status = 'waiting' then raise exception 'This match hasn''t been sent to a station yet' using errcode = 'P0001'; end if;
  return m;
end $$;

create or replace function public.judge_undo(p_judge text, p_pin text, p_match uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare e text; m public.matches;
begin
  e := public.pin_error(p_judge, p_pin, true); if e is not null then return jsonb_build_object('error', e); end if;
  m := public.judge_match_guard(p_judge, p_match);
  update public.battles set voided = true where id = (select id from public.battles where match_id = p_match and not voided order by seq desc limit 1);
  perform public.recalc_match(p_match);
  return '{}'::jsonb;
end $$;

create or replace function public.judge_set(p_judge text, p_pin text, p_match uuid, p_target int, p_swap boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare e text; m public.matches;
begin
  e := public.pin_error(p_judge, p_pin, true); if e is not null then return jsonb_build_object('error', e); end if;
  m := public.judge_match_guard(p_judge, p_match);
  if p_target is not null then
    if p_target not in (4, 7) then raise exception 'Matches go to 4 or 7' using errcode = 'P0001'; end if;
    update public.matches set target = p_target where id = p_match;
  end if;
  if coalesce(p_swap, false) then
    update public.matches set b_side = case when coalesce(b_side, p1) = p1 then p2 else p1 end where id = p_match;
  end if;
  perform public.recalc_match(p_match);
  return '{}'::jsonb;
end $$;

create or replace function public.judge_confirm(p_judge text, p_pin text, p_match uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare e text; m public.matches;
begin
  e := public.pin_error(p_judge, p_pin, true); if e is not null then return jsonb_build_object('error', e); end if;
  m := public.judge_match_guard(p_judge, p_match);
  if m.winner is null then raise exception 'Nobody has reached the target yet' using errcode = 'P0001'; end if;
  update public.matches set status = 'done', confirmed_by = upper(trim(p_judge)), confirmed_at = now(), updated_at = now() where id = p_match;
  insert into public.audit_log (event_id, actor, action, detail) values (m.event_id, upper(trim(p_judge)), 'match_confirmed',
    jsonb_build_object('match', p_match, 'score1', m.score1, 'score2', m.score2));
  perform public.assign_stations(m.event_id);
  return '{}'::jsonb;
end $$;

-- Reopen a confirmed match to correct it. Logged with the reason.
create or replace function public.judge_reopen(p_judge text, p_pin text, p_match uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare e text; m public.matches;
begin
  e := public.pin_error(p_judge, p_pin, true); if e is not null then return jsonb_build_object('error', e); end if;
  m := public.judge_match_guard(p_judge, p_match, true);
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give a reason for reopening' using errcode = 'P0001'; end if;
  update public.matches set status = 'live', confirmed_by = null, confirmed_at = null where id = p_match;
  insert into public.audit_log (event_id, actor, action, detail) values (m.event_id, upper(trim(p_judge)), 'match_reopened',
    jsonb_build_object('match', p_match, 'reason', p_reason));
  return '{}'::jsonb;
end $$;

create or replace function public.update_account(p_name text, p_phone text) returns void
language sql security definer set search_path = public as $$
  update public.accounts set full_name = trim(p_name), phone = trim(p_phone) where id = auth.uid()
$$;

create or replace function public.set_nickname(p_id text, p_nickname text, p_show boolean) returns void
language plpgsql security definer set search_path = public as $$
declare v text := nullif(trim(coalesce(p_nickname, '')), '');
begin
  if not exists (select 1 from public.players where id = p_id and (account_id = auth.uid() or public.is_organiser())) then
    raise exception 'Not your player profile' using errcode = 'P0001'; end if;
  if v is not null and v !~ '^[A-Za-z0-9 _.\-]{2,24}$' then
    raise exception 'Nicknames are 2 to 24 letters, numbers, spaces, dots, dashes or underscores' using errcode = 'P0001'; end if;
  if v is not null and exists (select 1 from public.players where lower(trim(nickname)) = lower(v) and id <> p_id) then
    raise exception 'That nickname is taken. Try another.' using errcode = 'P0001'; end if;
  update public.players set nickname = v, show_nickname = (v is not null and coalesce(p_show, false)) where id = p_id;
end $$;

create or replace function public.nickname_taken(p_nickname text, p_except text default null) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.players where lower(trim(nickname)) = lower(trim(p_nickname)) and id is distinct from p_except)
$$;

revoke execute on all functions in schema public from public;
revoke execute on all functions in schema public from anon, authenticated;
grant execute on function public.set_nickname, public.nickname_taken, public.update_account, public.create_player, public.update_player, public.delete_player, public.register_player, public.update_deck to authenticated;
grant execute on function public.deck_problems, public.age_on, public.is_organiser to anon, authenticated;
grant execute on function public.judge_login, public.judge_deck, public.judge_verify_deck, public.judge_station, 
  public.judge_undo, public.judge_set, public.judge_confirm, public.judge_reopen to anon, authenticated;
grant execute on function public.assign_stations to authenticated;

create or replace function public.admin_set_result(p_match uuid, p_score1 int, p_score2 int, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare m public.matches; v_target int;
begin
  if not public.is_organiser() then raise exception 'Only organisers can enter results' using errcode = 'P0001'; end if;
  select * into m from public.matches where id = p_match for update;
  if not found then raise exception 'Match not found' using errcode = 'P0001'; end if;
  if m.p2 is null then raise exception 'This is a bye' using errcode = 'P0001'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give a reason' using errcode = 'P0001'; end if;
  v_target := m.target;
  if p_score1 < 0 or p_score2 < 0 or p_score1 = p_score2 or greatest(p_score1, p_score2) < v_target or greatest(p_score1, p_score2) > v_target + 2 then
    raise exception 'The winner needs % to % points and the scores can''t be level', v_target, v_target + 2 using errcode = 'P0001'; end if;
  update public.matches set score1 = p_score1, score2 = p_score2, winner = case when p_score1 > p_score2 then p1 else p2 end,
    status = 'done', confirmed_by = 'organiser', confirmed_at = now(), updated_at = now() where id = p_match;
  insert into public.audit_log (event_id, actor, action, detail) values (m.event_id,
    coalesce((select email from public.accounts where id = auth.uid()), 'organiser'), 'result_entered_by_organiser',
    jsonb_build_object('match', p_match, 'score1', p_score1, 'score2', p_score2, 'reason', trim(p_reason)));
  perform public.assign_stations(m.event_id);
end $$;
revoke execute on function public.admin_set_result from public, anon;
grant execute on function public.admin_set_result to authenticated;


-- ---------- Bey selection per battle ----------
-- bey1 / bey2 = which Bey (1..deck size) player 1 / player 2 launched; 0 = judge wasn't sure; null = misc point.
-- bey1_build / bey2_build = a copy of that Bey's parts at the time, so later part replacements don't rewrite history.

-- Beys a player has already used in the current cycle (every Bey is used once before any repeats).
-- Misc points don't move the cycle. A "not sure" pick counts as a used slot without a known Bey.
create or replace function public.bey_cycle_used(p_match uuid, p_side int, p_skip bigint default null) returns int[]
language plpgsql stable security definer set search_path = public as $$
declare m public.matches; sz int; used int[] := '{}'; n int := 0; b record; v int;
begin
  select * into m from public.matches where id = p_match;
  select jsonb_array_length(deck) into sz from public.registrations where id = case when p_side = 1 then m.p1 else m.p2 end;
  sz := greatest(coalesce(sz, 3), 1);
  for b in select * from public.battles where match_id = p_match and not voided and finish <> 'misc' and (p_skip is null or id <> p_skip) order by seq loop
    v := case when p_side = 1 then b.bey1 else b.bey2 end;
    n := n + 1; if coalesce(v, 0) > 0 then used := used || v; end if;
    if n >= sz then n := 0; used := '{}'; end if;
  end loop;
  return used;
end $$;

create or replace function public.bey_check(p_match uuid, p_side int, p_bey int, p_skip bigint default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare m public.matches; d jsonb;
begin
  if p_bey is null then raise exception 'Pick the Bey each player launched' using errcode = 'P0001'; end if;
  if p_bey = 0 then return null; end if;
  select * into m from public.matches where id = p_match;
  select deck into d from public.registrations where id = case when p_side = 1 then m.p1 else m.p2 end;
  if p_bey < 1 or p_bey > jsonb_array_length(coalesce(d, '[]')) then raise exception 'That Bey isn''t in the deck' using errcode = 'P0001'; end if;
  if p_bey = any(public.bey_cycle_used(p_match, p_side, p_skip)) then
    raise exception 'That Bey was already used this cycle: all three are used before any repeats' using errcode = 'P0001'; end if;
  return d -> (p_bey - 1);
end $$;


-- Correct the Beys recorded for the last battle (not misc points).
create or replace function public.judge_fix_beys(p_judge text, p_pin text, p_match uuid, p_bey1 int, p_bey2 int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare e text; m public.matches; b public.battles;
begin
  e := public.pin_error(p_judge, p_pin, true); if e is not null then return jsonb_build_object('error', e); end if;
  m := public.judge_match_guard(p_judge, p_match, true);
  select * into b from public.battles where match_id = p_match and not voided and finish <> 'misc' order by seq desc limit 1;
  if not found then raise exception 'No battle to correct yet' using errcode = 'P0001'; end if;
  update public.battles set bey1 = p_bey1, bey2 = p_bey2,
    bey1_build = public.bey_check(p_match, 1, p_bey1, b.id), bey2_build = public.bey_check(p_match, 2, p_bey2, b.id) where id = b.id;
  insert into public.audit_log (event_id, actor, action, detail) values (m.event_id, upper(trim(p_judge)), 'beys_corrected',
    jsonb_build_object('match', p_match, 'battle', b.seq, 'from', jsonb_build_array(b.bey1, b.bey2), 'to', jsonb_build_array(p_bey1, p_bey2)));
  return '{}'::jsonb;
end $$;


-- Swap a broken or replaced part during an event. Earlier battles keep the build they were played with.
create or replace function public.replace_part_core(p_actor text, p_reg uuid, p_bey int, p_slot text, p_part jsonb, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare r public.registrations; ev public.events; d jsonb; old jsonb; v_banned int[]; probs text[];
begin
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give a reason, for example "blade cracked"' using errcode = 'P0001'; end if;
  select * into r from public.registrations where id = p_reg for update;
  if not found then raise exception 'Registration not found' using errcode = 'P0001'; end if;
  d := r.deck;
  if p_bey < 1 or p_bey > jsonb_array_length(d) then raise exception 'That Bey isn''t in the deck' using errcode = 'P0001'; end if;
  if p_part is null or (p_part->>'id' is null and coalesce(trim(p_part->>'custom'), '') = '') then raise exception 'Pick the new part' using errcode = 'P0001'; end if;
  old := d -> (p_bey - 1) -> 'parts' -> p_slot;
  if old is null then raise exception 'That Bey has no % slot', p_slot using errcode = 'P0001'; end if;
  d := jsonb_set(d, array[(p_bey - 1)::text, 'parts', p_slot], p_part);
  select * into ev from public.events where id = r.event_id;
  select coalesce(array_agg(x::int), '{}') into v_banned from jsonb_array_elements_text(coalesce(ev.settings->'banned', '[]')) x;
  probs := public.deck_problems(d, v_banned, coalesce((ev.settings->>'deckSize')::int, 3));
  if array_length(probs, 1) > 0 then raise exception 'Deck problem: %', array_to_string(probs, '; ') using errcode = 'P0001'; end if;
  update public.registrations set deck = d where id = p_reg;
  insert into public.audit_log (event_id, actor, action, detail) values (r.event_id, p_actor, 'part_replaced',
    jsonb_build_object('registration', p_reg, 'player', r.player_id, 'bey', p_bey, 'slot', p_slot, 'from', old, 'to', p_part, 'reason', trim(p_reason)));
end $$;

create or replace function public.judge_replace_part(p_judge text, p_pin text, p_reg uuid, p_bey int, p_slot text, p_part jsonb, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare e text;
begin
  e := public.pin_error(p_judge, p_pin, true); if e is not null then return jsonb_build_object('error', e); end if;
  if exists (select 1 from public.registrations where id = p_reg and player_id = upper(trim(p_judge))) then
    raise exception 'You can''t change your own deck' using errcode = 'P0001'; end if;
  perform public.replace_part_core(upper(trim(p_judge)), p_reg, p_bey, p_slot, p_part, p_reason);
  return '{}'::jsonb;
end $$;

create or replace function public.admin_replace_part(p_reg uuid, p_bey int, p_slot text, p_part jsonb, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_organiser() then raise exception 'Only organisers can do this' using errcode = 'P0001'; end if;
  perform public.replace_part_core(coalesce((select email from public.accounts where id = auth.uid()), 'organiser'), p_reg, p_bey, p_slot, p_part, p_reason);
end $$;

-- Everything the public stats pages need, in one call. Only events that are running or finished.
-- Battles include the Bey builds the Bey builds per battle (index 7 = player 1's, 8 = player 2's)
create or replace function public.stats_data() returns jsonb
language sql stable security definer set search_path = public as $$
  with ev as (select id, name, event_date, region, tier, status from public.events where status in ('running', 'finished')),
  rg as (select r.id, r.event_id, r.division_id, r.player_id, r.dropped,
           case when (select status from ev where ev.id = r.event_id) = 'finished' then r.deck end as deck
         from public.registrations r where r.event_id in (select id from ev)),
  mt as (select m.id, m.event_id, m.division_id, m.round_id, m.slot, m.p1, m.p2, m.score1, m.score2, m.winner, m.target, m.status, m.started_at, m.confirmed_at, m.confirmed_by
         from public.matches m where m.event_id in (select id from ev))
  select jsonb_build_object(
    'events', (select coalesce(jsonb_agg(to_jsonb(ev) order by event_date), '[]') from ev),
    'divisions', (select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'event_id', d.event_id, 'name', d.name)), '[]') from public.divisions d where d.event_id in (select id from ev)),
    'rounds', (select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'division_id', r.division_id, 'stage', r.stage, 'number', r.number)), '[]') from public.rounds r where r.event_id in (select id from ev)),
    'matches', (select coalesce(jsonb_agg(to_jsonb(mt)), '[]') from mt),
    'battles', (select coalesce(jsonb_agg(jsonb_build_array(b.match_id, b.seq, b.scorer, b.finish, b.points, b.reason, b.b_side,
                  case when fin then b.bey1_build end, case when fin then b.bey2_build end) order by b.match_id, b.seq), '[]')
                from public.battles b join (select mt.id, ev.status = 'finished' as fin from mt join ev on ev.id = mt.event_id) f on f.id = b.match_id where not b.voided),
    'regs', (select coalesce(jsonb_agg(to_jsonb(rg)), '[]') from rg),
    'players', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name)), '[]') from public.player_cards c where c.id in (select player_id from rg)),
    'parts', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'abbr', p.abbr, 'slot', p.slot)), '[]') from public.parts p)
  )
$$;

revoke execute on function public.bey_cycle_used, public.bey_check, public.replace_part_core from public, anon, authenticated;
grant execute on function public.admin_replace_part to authenticated;

-- Organisers can check decks too (for when every judge is playing in that division)
create or replace function public.admin_verify_deck(p_reg uuid, p_deck jsonb, p_note text) returns void
language plpgsql security definer set search_path = public as $$
declare r public.registrations; who text;
begin
  if not public.is_organiser() then raise exception 'Only organisers can do this' using errcode = 'P0001'; end if;
  select * into r from public.registrations where id = p_reg for update;
  if not found then raise exception 'Registration not found' using errcode = 'P0001'; end if;
  if p_deck is not null and p_deck <> r.deck and coalesce(trim(p_note), '') = '' then
    raise exception 'Give a reason for changing the deck' using errcode = 'P0001'; end if;
  who := coalesce((select email from public.accounts where id = auth.uid()), 'organiser');
  update public.registrations set deck = coalesce(p_deck, deck), deck_status = 'verified', deck_verified_by = who,
    deck_note = coalesce(nullif(trim(p_note), ''), deck_note) where id = p_reg;
  insert into public.audit_log (event_id, actor, action, detail) values (r.event_id, who, 'deck_verified',
    jsonb_build_object('registration', p_reg, 'player', r.player_id, 'changed', p_deck is not null and p_deck <> r.deck, 'note', p_note, 'via', 'organiser'));
end $$;
revoke execute on function public.admin_verify_deck from public, anon;
grant execute on function public.admin_verify_deck to authenticated;

grant execute on function public.stats_data to anon, authenticated;

create or replace function public.save_deck(p_player text, p_id uuid, p_name text, p_deck jsonb, p_equip boolean default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid := p_id; probs text[];
begin
  if not exists (select 1 from public.players where id = p_player and (account_id = auth.uid() or public.is_organiser())) then
    raise exception 'Not your player profile' using errcode = 'P0001'; end if;
  if coalesce(trim(p_name), '') = '' then raise exception 'Give the deck a name' using errcode = 'P0001'; end if;
  if jsonb_typeof(p_deck) <> 'array' or jsonb_array_length(p_deck) = 0 then raise exception 'Add at least one Bey' using errcode = 'P0001'; end if;
  probs := public.deck_problems(p_deck, '{}', jsonb_array_length(p_deck));
  if exists (select 1 from unnest(probs) x where x like '% is used on Bey %' or x like '%unknown part%') then
    raise exception 'Deck problem: %', array_to_string(probs, '; ') using errcode = 'P0001'; end if;
  if v_id is null then
    insert into public.saved_decks (player_id, name, deck) values (p_player, left(trim(p_name), 40), p_deck) returning id into v_id;
    if not exists (select 1 from public.saved_decks where player_id = p_player and equipped and not archived) then p_equip := true; end if;
  else
    update public.saved_decks set name = left(trim(p_name), 40), deck = p_deck, updated_at = now() where id = v_id and player_id = p_player and not archived;
    if not found then raise exception 'Deck not found' using errcode = 'P0001'; end if;
  end if;
  if p_equip then
    update public.saved_decks set equipped = false where player_id = p_player and equipped and id <> v_id;
    update public.saved_decks set equipped = true where id = v_id;
  end if;
  return v_id;
end $$;

create or replace function public.equip_deck(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_player text;
begin
  select player_id into v_player from public.saved_decks where id = p_id and not archived
    and (public.is_organiser() or player_id in (select id from public.players where account_id = auth.uid()));
  if v_player is null then raise exception 'Deck not found' using errcode = 'P0001'; end if;
  update public.saved_decks set equipped = false where player_id = v_player and equipped and id <> p_id;
  update public.saved_decks set equipped = true, updated_at = now() where id = p_id;
end $$;

create or replace function public.archive_deck(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.saved_decks set archived = true, equipped = false, updated_at = now() where id = p_id
    and (public.is_organiser() or player_id in (select id from public.players where account_id = auth.uid()));
  if not found then raise exception 'Deck not found' using errcode = 'P0001'; end if;
end $$;

revoke execute on function public.save_deck, public.equip_deck, public.archive_deck from public, anon;
grant execute on function public.save_deck, public.equip_deck, public.archive_deck to authenticated;

-- where the match is in its Bey cycles: battles played (not misc), deck size, current cycle and position
create or replace function public.bey_position(p_match uuid, out played int, out size int, out cyc int, out pos int)
language plpgsql stable security definer set search_path = public as $$
declare m public.matches;
begin
  select * into m from public.matches where id = p_match;
  select greatest(coalesce(jsonb_array_length(deck), 3), 1) into size from public.registrations where id = m.p1;
  size := coalesce(size, 3);
  select count(*) into played from public.battles where match_id = p_match and not voided and finish <> 'misc';
  cyc := played / size; pos := played % size;
end $$;

create or replace function public.judge_set_order(p_judge text, p_pin text, p_match uuid, p_order1 int[], p_order2 int[]) returns jsonb
language plpgsql security definer set search_path = public as $$
declare e text; m public.matches; bp record; o int[]; k int; d1 jsonb; d2 jsonb; b record; i int := 0;
begin
  e := public.pin_error(p_judge, p_pin, true); if e is not null then return jsonb_build_object('error', e); end if;
  m := public.judge_match_guard(p_judge, p_match);
  select * into bp from public.bey_position(p_match);
  foreach k in array array[1, 2] loop
    o := case when k = 1 then p_order1 else p_order2 end;
    if o is null or array_length(o, 1) is distinct from bp.size then raise exception 'Set all % Beys for both players', bp.size using errcode = 'P0001'; end if;
    -- either "not recorded" (all zeros) or each Bey exactly once
    if not (o <@ array[0] or (select array_agg(x order by x) from unnest(o) x) = (select array_agg(g) from generate_series(1, bp.size) g)) then
      raise exception 'Each Bey must appear once in the order' using errcode = 'P0001'; end if;
    insert into public.match_orders (match_id, cycle, side, beys, set_by) values (p_match, bp.cyc, k, o, upper(trim(p_judge)))
      on conflict (match_id, cycle, side) do update set beys = excluded.beys, set_by = excluded.set_by, set_at = now();
  end loop;
  -- editing mid-cycle: battles already played in this cycle follow the corrected order
  if bp.pos > 0 then
    select deck into d1 from public.registrations where id = m.p1; select deck into d2 from public.registrations where id = m.p2;
    for b in select id from public.battles where match_id = p_match and not voided and finish <> 'misc' order by seq offset bp.cyc * bp.size limit bp.pos loop
      i := i + 1;
      update public.battles set bey1 = p_order1[i], bey2 = p_order2[i],
        bey1_build = case when p_order1[i] > 0 then d1 -> (p_order1[i] - 1) end, bey2_build = case when p_order2[i] > 0 then d2 -> (p_order2[i] - 1) end where id = b.id;
    end loop;
  end if;
  insert into public.audit_log (event_id, actor, action, detail) values (m.event_id, upper(trim(p_judge)), 'deck_order_set',
    jsonb_build_object('match', p_match, 'cycle', bp.cyc + 1, 'edited_after', bp.pos));
  return '{}'::jsonb;
end $$;

-- Battles take the Beys from the locked order (p_bey1 / p_bey2 are no longer used, kept for old screens)
create or replace function public.judge_score(p_judge text, p_pin text, p_match uuid, p_scorer uuid, p_finish text, p_reason text default '', p_bey1 int default null, p_bey2 int default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare e text; m public.matches; n int; pts int; misc boolean; bp record; o1 int[]; o2 int[]; v1 int; v2 int; d1 jsonb; d2 jsonb;
begin
  e := public.pin_error(p_judge, p_pin, true); if e is not null then return jsonb_build_object('error', e); end if;
  m := public.judge_match_guard(p_judge, p_match);
  if p_scorer is null or p_scorer not in (m.p1, m.p2) then raise exception 'That player isn''t in this match' using errcode = 'P0001'; end if;
  if m.winner is not null then raise exception 'The match is won. Confirm it, or undo the last point.' using errcode = 'P0001'; end if;
  pts := case p_finish when 'spin' then 1 when 'over' then 2 when 'burst' then 2 when 'extreme' then 3 when 'misc' then 1 else null end;
  if pts is null then raise exception 'Unknown finish' using errcode = 'P0001'; end if;
  misc := p_finish = 'misc';
  if misc and coalesce(trim(p_reason), '') = '' then raise exception 'Pick a reason for the misc point' using errcode = 'P0001'; end if;
  if not misc then
    select * into bp from public.bey_position(p_match);
    select beys into o1 from public.match_orders where match_id = p_match and cycle = bp.cyc and side = 1;
    select beys into o2 from public.match_orders where match_id = p_match and cycle = bp.cyc and side = 2;
    if o1 is null or o2 is null then raise exception 'Lock in both deck orders first' using errcode = 'P0001'; end if;
    v1 := o1[bp.pos + 1]; v2 := o2[bp.pos + 1];
    select deck into d1 from public.registrations where id = m.p1; select deck into d2 from public.registrations where id = m.p2;
  end if;
  select coalesce(max(seq), 0) + 1 into n from public.battles where match_id = p_match;
  insert into public.battles (match_id, seq, scorer, finish, points, reason, b_side, bey1, bey2, bey1_build, bey2_build, judge_id)
    values (p_match, n, p_scorer, p_finish, pts, coalesce(p_reason, ''), coalesce(m.b_side, m.p1), v1, v2,
            case when v1 > 0 then d1 -> (v1 - 1) end, case when v2 > 0 then d2 -> (v2 - 1) end, upper(trim(p_judge)));
  update public.matches set status = 'live', started_at = coalesce(started_at, now()) where id = p_match;
  perform public.recalc_match(p_match);
  return '{}'::jsonb;
end $$;

-- Both decks plus the locked orders, for the judge scoring this match
create or replace function public.judge_match_decks(p_judge text, p_pin text, p_match uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare e text; m public.matches; jid text := upper(trim(p_judge));
begin
  e := public.pin_error(p_judge, p_pin, true); if e is not null then return jsonb_build_object('error', e); end if;
  select * into m from public.matches where id = p_match;
  if not found then raise exception 'Match not found' using errcode = 'P0001'; end if;
  if exists (select 1 from public.registrations where id in (m.p1, m.p2) and player_id = jid) then
    raise exception 'You''re playing in this match, so another judge scores it' using errcode = 'P0001'; end if;
  if m.status not in ('queued', 'live') then raise exception 'Decks are only shown while the match is being played' using errcode = 'P0001'; end if;
  if not exists (select 1 from public.stations where id = m.station_id and jid = any(judges)) then
    raise exception 'Join this stadium to judge its match' using errcode = 'P0001'; end if;
  -- one log line per judge per match (the screen reloads decks often)
  if not exists (select 1 from public.audit_log where action = 'deck_viewed' and actor = jid and detail->>'match' = p_match::text) then
    insert into public.audit_log (event_id, actor, action, detail)
      values (m.event_id, jid, 'deck_viewed', jsonb_build_object('via', 'match', 'match', p_match,
        'players', (select string_agg(player_id, ', ') from public.registrations where id in (m.p1, m.p2))));
  end if;
  return jsonb_build_object(
    'decks', jsonb_build_object(m.p1::text, (select deck from public.registrations where id = m.p1), coalesce(m.p2::text, '-'), (select deck from public.registrations where id = m.p2)),
    'orders', (select coalesce(jsonb_object_agg(cycle::text || ':' || side::text, to_jsonb(beys)), '{}') from public.match_orders where match_id = p_match),
    'builds', (select coalesce(jsonb_object_agg(seq::text, jsonb_build_array(bey1_build, bey2_build)), '{}') from public.battles where match_id = p_match and not voided));
end $$;

revoke execute on function public.bey_position from public, anon, authenticated;
revoke execute on function public.judge_set_order from public;
grant execute on function public.judge_set_order to anon, authenticated;
revoke execute on function public.judge_score, public.judge_fix_beys, public.judge_match_decks, public.judge_replace_part, public.admin_replace_part from public;
grant execute on function public.judge_score, public.judge_fix_beys, public.judge_match_decks, public.judge_replace_part to anon, authenticated;

-- (realtime publication is Supabase-only)
alter publication supabase_realtime add table public.matches, public.battles, public.stations, public.rounds;
