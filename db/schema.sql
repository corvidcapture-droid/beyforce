-- Beyforce phase 1 schema. Runs on Supabase (and on the local test stand-in).
-- Public data (events, brackets, scores, player display names) is readable by anyone.
-- Private data (dates of birth, decks before an event, waivers, tickets) is limited by row-level security.
-- Judges score with their player ID + PIN through checked functions, so judge phones need no account.

set search_path = public, extensions;

-- ---------- accounts ----------
create table public.accounts (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  full_name text not null default '',
  phone text not null default '',
  is_organiser boolean not null default false,
  created_at timestamptz not null default now()
);

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.accounts (id, email) values (new.id, new.email) on conflict do nothing;
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();

create or replace function public.is_organiser() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select is_organiser from public.accounts where id = auth.uid()), false)
$$;

-- ---------- players ----------
create sequence public.player_no start 1;
create table public.players (
  id text primary key default ('BF-' || lpad(nextval('public.player_no')::text, 4, '0')),
  account_id uuid references public.accounts(id) on delete cascade,
  first_name text not null check (length(trim(first_name)) between 1 and 60),
  last_name text not null check (length(trim(last_name)) between 1 and 60),
  dob date not null check (dob > date '1900-01-01'),
  pin_hash text not null,
  judge_level text not null default '' check (judge_level in ('', 'judge', 'head')),
  hidden boolean not null default false,
  nickname text check (nickname is null or length(trim(nickname)) between 2 and 24),
  show_nickname boolean not null default false,
  pin_fails int not null default 0,
  pin_locked_until timestamptz,
  created_at timestamptz not null default now()
);
create index on public.players(account_id);
create unique index players_nickname_unique on public.players (lower(trim(nickname))) where nickname is not null;

create or replace function public.age_on(p_dob date, p_day date) returns int
language sql immutable as $$ select extract(year from age(p_day, p_dob))::int $$;

-- Public face of a player: their nickname if they chose it; otherwise under-18s show first name + surname initial.
-- Hidden players show "Player BF-xxxx".
create or replace view public.player_cards as
  select p.id,
         case when p.hidden then 'Player ' || p.id
              when p.show_nickname and p.nickname is not null then p.nickname
              when public.age_on(p.dob, current_date) < 18 then p.first_name || ' ' || left(p.last_name, 1) || '.'
              else p.first_name || ' ' || p.last_name end as name,
         p.judge_level
  from public.players p;

-- PIN check with lockout: 8 wrong tries locks the PIN for 15 minutes.
-- Returns null when the PIN is right, else the message to show. It never raises, so the failure count is kept.
create or replace function public.pin_error(p_player text, p_pin text, p_need_judge boolean default false) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare p public.players;
begin
  select * into p from public.players where id = upper(trim(coalesce(p_player, '')));
  if not found then return 'Unknown player ID'; end if;
  if p.pin_locked_until is not null and p.pin_locked_until > now() then return 'Too many wrong PINs. Try again in a few minutes.'; end if;
  if p.pin_hash <> crypt(coalesce(p_pin, ''), p.pin_hash) then
    update public.players set pin_fails = pin_fails + 1,
      pin_locked_until = case when pin_fails + 1 >= 8 then now() + interval '15 minutes' else null end where id = p.id;
    return 'Wrong PIN';
  end if;
  if p.pin_fails > 0 then update public.players set pin_fails = 0, pin_locked_until = null where id = p.id; end if;
  if p_need_judge and p.judge_level = '' then return 'This player ID isn''t a judge'; end if;
  return null;
end $$;

-- ---------- parts ----------
create table public.parts (
  id serial primary key,
  name text not null,
  abbr text not null default '',
  slot text not null check (slot in ('lock_chip','over_blade','main_blade','assist_blade','blade','ratchet_blade','ratchet','bit','ratchet_bit')),
  alt_name text,                    -- Hasbro name where it differs from the Takara Tomy name
  status text not null default 'approved' check (status in ('approved','pending','retired')),
  note text not null default '',
  created_at timestamptz not null default now(),
  unique (slot, name)
);

-- ---------- events ----------
create table public.events (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  event_date date not null,
  venue text not null default '',
  region text not null default 'Johannesburg',
  tier text not null default 'X3' check (tier in ('X1','X2','X3')),
  twist text not null default '',
  status text not null default 'draft' check (status in ('draft','open','running','finished')),
  settings jsonb not null default '{}'::jsonb,
  created_by uuid references public.accounts(id),
  created_at timestamptz not null default now()
);

create table public.divisions (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  name text not null,
  min_age int,
  max_age int,
  sort int not null default 0
);
create index on public.divisions(event_id);

-- Ticket codes: Shopify order numbers (with the checkout email) or organiser door codes.
create table public.tickets (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  code text not null,
  email text,
  quantity int not null default 1 check (quantity > 0),
  used int not null default 0,
  source text not null default 'shopify' check (source in ('shopify','door','manual')),
  created_at timestamptz not null default now(),
  unique (event_id, code)
);

create table public.registrations (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  division_id uuid not null references public.divisions(id),
  player_id text not null references public.players(id) on delete cascade,
  ticket_id uuid references public.tickets(id),
  deck jsonb not null,
  deck_status text not null default 'submitted' check (deck_status in ('submitted','verified')),
  deck_verified_by text,
  deck_note text not null default '',
  checked_in boolean not null default false,
  dropped boolean not null default false,
  seed int,
  created_at timestamptz not null default now(),
  unique (event_id, player_id)
);
create index on public.registrations(event_id);

create table public.waivers (
  id uuid primary key default gen_random_uuid(),
  registration_id uuid not null references public.registrations(id) on delete cascade,
  player_id text not null references public.players(id) on delete cascade,
  signer_name text not null,
  signer_role text not null check (signer_role in ('self','guardian')),
  signature text not null,
  wording_version text not null,
  media_consent boolean not null,
  data_consent boolean not null,
  signed_by_account uuid not null,
  signed_at timestamptz not null default now()
);

-- Public view of entries: who is in which division, no decks or birth dates.
create or replace view public.entries as
  select r.id, r.event_id, r.division_id, r.player_id, c.name, r.checked_in, r.dropped, r.deck_status, r.seed
  from public.registrations r join public.player_cards c on c.id = r.player_id;

-- ---------- play ----------
create table public.stations (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  number int not null,
  judges text[] not null default '{}',
  active boolean not null default true,
  unique (event_id, number)
);

create table public.rounds (
  id uuid primary key default gen_random_uuid(),
  division_id uuid not null references public.divisions(id) on delete cascade,
  event_id uuid not null references public.events(id) on delete cascade,
  number int not null,
  stage text not null check (stage in ('swiss','cut')),
  status text not null default 'live' check (status in ('live','done')),
  created_at timestamptz not null default now(),
  unique (division_id, stage, number)
);

create table public.matches (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  division_id uuid not null references public.divisions(id) on delete cascade,
  round_id uuid not null references public.rounds(id) on delete cascade,
  slot int not null default 0,
  p1 uuid references public.registrations(id),
  p2 uuid references public.registrations(id),
  b_side uuid references public.registrations(id),
  target int not null default 4 check (target in (4, 7)),
  score1 int not null default 0,
  score2 int not null default 0,
  status text not null default 'queued' check (status in ('waiting','queued','live','done')),
  station_id uuid references public.stations(id),
  winner uuid references public.registrations(id),
  confirmed_by text,
  confirmed_at timestamptz,
  queued_at timestamptz not null default now(),
  started_at timestamptz,
  updated_at timestamptz not null default now()
);
create index on public.matches(event_id, status);
create index on public.matches(round_id);

create table public.battles (
  id bigserial primary key,
  match_id uuid not null references public.matches(id) on delete cascade,
  seq int not null,
  scorer uuid not null references public.registrations(id),
  finish text not null check (finish in ('spin','over','burst','extreme','misc')),
  points int not null,
  reason text not null default '',
  b_side uuid not null,
  bey1 int,                     -- which Bey player 1 launched (1..deck size), 0 = not sure, null = misc point
  bey2 int,
  bey1_build jsonb,             -- copy of that Bey's parts when it was played
  bey2_build jsonb,
  judge_id text,
  voided boolean not null default false,
  at timestamptz not null default now()
);
create index on public.battles(match_id);

create table public.audit_log (
  id bigserial primary key,
  event_id uuid,
  actor text not null,
  action text not null,
  detail jsonb not null default '{}'::jsonb,
  at timestamptz not null default now()
);

-- ---------- row-level security ----------
alter table public.accounts enable row level security;
alter table public.players enable row level security;
alter table public.parts enable row level security;
alter table public.events enable row level security;
alter table public.divisions enable row level security;
alter table public.tickets enable row level security;
alter table public.registrations enable row level security;
alter table public.waivers enable row level security;
alter table public.stations enable row level security;
alter table public.rounds enable row level security;
alter table public.matches enable row level security;
alter table public.battles enable row level security;
alter table public.audit_log enable row level security;

create policy acc_self on public.accounts for select using (id = auth.uid() or public.is_organiser());

create policy pl_read on public.players for select using (account_id = auth.uid() or public.is_organiser());
create policy pl_org on public.players for update using (public.is_organiser());

create policy parts_read on public.parts for select using (status <> 'pending' or public.is_organiser());
create policy parts_org on public.parts for all using (public.is_organiser()) with check (public.is_organiser());

create policy ev_read on public.events for select using (status <> 'draft' or public.is_organiser());
create policy ev_org on public.events for all using (public.is_organiser()) with check (public.is_organiser());
create policy dv_read on public.divisions for select using (true);
create policy dv_org on public.divisions for all using (public.is_organiser()) with check (public.is_organiser());
create policy tk_org on public.tickets for all using (public.is_organiser()) with check (public.is_organiser());

create policy rg_read on public.registrations for select using (public.is_organiser() or player_id in (select id from public.players where account_id = auth.uid()));
create policy rg_org on public.registrations for all using (public.is_organiser()) with check (public.is_organiser());
create policy wv_read on public.waivers for select using (public.is_organiser() or signed_by_account = auth.uid());

create policy st_read on public.stations for select using (true);
create policy st_org on public.stations for all using (public.is_organiser()) with check (public.is_organiser());
create policy rd_read on public.rounds for select using (true);
create policy rd_org on public.rounds for all using (public.is_organiser()) with check (public.is_organiser());
create policy mt_read on public.matches for select using (true);
create policy mt_org on public.matches for all using (public.is_organiser()) with check (public.is_organiser());
create policy bt_read on public.battles for select using (true);
create policy bt_org on public.battles for all using (public.is_organiser()) with check (public.is_organiser());
create policy au_org on public.audit_log for select using (public.is_organiser());

grant usage on schema public to anon, authenticated;
grant select on public.parts, public.events, public.divisions, public.stations, public.rounds, public.matches, public.battles, public.player_cards, public.entries to anon, authenticated;
grant select on public.accounts to authenticated;
grant select, update on public.players to authenticated;
grant select, insert, update, delete on public.parts, public.events, public.divisions, public.tickets, public.registrations, public.stations, public.rounds, public.matches, public.battles to authenticated;
grant select on public.waivers, public.audit_log to authenticated;
-- Bey builds are kept off the public battles table (they'd reveal decks mid-event); judges get them through judge_match_decks, stats once an event finishes.
revoke select on public.battles from anon, authenticated;
grant select (id, match_id, seq, scorer, finish, points, reason, b_side, bey1, bey2, judge_id, voided, at) on public.battles to anon, authenticated;
grant usage on all sequences in schema public to authenticated;

-- ---------- Saved decks ----------
-- A player can keep several named decks, mark one as equipped, and use them when registering.
-- Removing a deck archives it (kept for history), so nothing is ever hard-deleted.
create table if not exists public.saved_decks (
  id uuid primary key default gen_random_uuid(),
  player_id text not null references public.players(id),
  name text not null check (length(trim(name)) between 1 and 40),
  deck jsonb not null default '[]',
  equipped boolean not null default false,
  archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists saved_decks_player on public.saved_decks(player_id);
create unique index if not exists saved_decks_one_equipped on public.saved_decks(player_id) where equipped and not archived;
alter table public.saved_decks enable row level security;
drop policy if exists saved_decks_read on public.saved_decks;
create policy saved_decks_read on public.saved_decks for select to authenticated
  using (public.is_organiser() or player_id in (select id from public.players where account_id = auth.uid()));
grant select on public.saved_decks to authenticated;

-- ---------- Deck order per cycle ----------
-- At the start of each cycle the judge locks in both players' launch orders. Every non-misc point
-- then uses the next Bey in order; after all of them have played, the judge sets the next order.
-- Kept in its own table with no public access, so an opponent can't look the order up.
create table if not exists public.match_orders (
  match_id uuid not null references public.matches(id),
  cycle int not null,
  side int not null check (side in (1, 2)),
  beys int[] not null,
  set_by text not null default '',
  set_at timestamptz not null default now(),
  primary key (match_id, cycle, side)
);
alter table public.match_orders enable row level security;
revoke all on public.match_orders from anon, authenticated;

