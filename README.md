# Beyforce

Beyblade X tournament management and records: registration with Shopify tickets or door codes, deck checks, Swiss rounds and top cut, live judge scoring on phones, a venue station board, and a WBO-based rulings page.

## How it's built
- **Front end:** a static web app in plain JavaScript, with no build step (`index.html`, `js/`, `styles.css`). It is hosted on GitHub Pages from the `main` branch.
- **Back end:** Supabase (Postgres, auth and realtime). Project `rgjjhcpdsuteftgsamnb` (Frankfurt), connected in `config.js`.
- **Database:**
  - `db/schema.sql`: tables and row-level security
  - `db/functions.sql`: server functions for registration, judging and stations
  - `db/seed.sql`: the starter parts list
- **Judges:** they score with their player ID and PIN. Every scoring call checks the PIN on the server, and 8 wrong PINs lock it for 15 minutes.

## Roles
- **Players and guardians:** sign up with email and password. One account can hold several player profiles, for example a parent with children.
- **Judges:** any player profile can be marked Judge or Head judge, in Admin → Judges.
- **Organisers:** accounts with `accounts.is_organiser = true`. Set this in the Supabase SQL editor:
  `update accounts set is_organiser = true where email = 'you@example.com';`

## Running an event
1. **Admin → New event:** choose a preset, tier, region, banned parts and divisions. Set the status to *Registration open*.
2. **Tickets:**
   - Upload the Shopify orders export (CSV) before the event.
   - Create door codes for tickets sold on the day and print the slips.
3. **Stations:** set the number of stadiums and add judges' player IDs. A judge can cover several stadiums.
4. **On the day:**
   - Check players in by scanning their QR player ID.
   - Judges check decks under Judge → Deck checks.
   - Press *Start the event*.
5. **Rounds:** pair each division. Matches go to free stadiums automatically, and confirming a result sends the next match.
6. **Station board:** open it on the venue TV.

## Local testing
`dev/` contains a local stand-in for Supabase: Postgres 16, [PostgREST](https://postgrest.org) and a minimal auth API in `harness.py`. Run `dev/reset.sh` to rebuild the local database, then start the harness from a test script.
