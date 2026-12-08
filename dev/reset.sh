#!/bin/bash
# Rebuild the local test database from the repo's SQL.
P="psql -h /tmp -p 54322 -U postgres -q -v ON_ERROR_STOP=1"
$P -c "drop schema if exists public cascade; create schema public; grant usage on schema public to anon, authenticated, service_role; delete from auth.users; drop trigger if exists on_auth_user_created on auth.users;" >/dev/null 2>&1
$P -f $(dirname $0)/../db/schema.sql && $P -f $(dirname $0)/../db/functions.sql && $P -f $(dirname $0)/../db/seed.sql && echo DB-READY
