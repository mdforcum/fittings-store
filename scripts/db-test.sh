#!/usr/bin/env bash
# Runs every database test (supabase/test-*.sql), each on its own fresh
# scratch database with the schema and the changes below loaded in order.
#
#   npm run test:db                 all of them
#   npm run test:db -- pos routing  only the files whose name has "pos" or "routing"
#
# It talks to the Postgres named by the usual settings (PGHOST, PGPORT, PGUSER,
# PGPASSWORD) and only ever creates and drops databases named fittings_test_*.
# It refuses any host that isn't this machine, so it can't be aimed at the
# live database by mistake.
#
# When you add supabase/add-<name>.sql, add it to CHANGES below, after the
# changes it needs. Each one is loaded twice, to prove it is safe to run again.
set -euo pipefail
cd "$(dirname "$0")/.."

host="${PGHOST:-localhost}"
case "$host" in
  localhost|127.0.0.1|::1|/*) ;;
  *) echo "Refusing to run database tests against '$host'. They only run on this machine." >&2; exit 2 ;;
esac
export PGUSER="${PGUSER:-postgres}"

CHANGES=(
  stock-holds locations storefronts storefront-options routing selling-shares
  operations dealer-labels label-voids zip-miles dealer-roles pull-marks
  dealer-pins return-checks staff-logins dealer-owners staff-counts
  shelf-spots space-maps space-map-locations part-bins
  pos pos-oversell pos-drawers pos-customer-records test-shops equipment service
  service-shops service-requests pos-charges service-clock terms
)

q() { psql -v ON_ERROR_STOP=1 -q "$@"; }
quiet() { grep -v -e NOTICE -e '^$' || true; }

# The roles Supabase provides, which the grants in the schema name.
q -d postgres <<'SQL' | quiet
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role; end if;
  -- As on Supabase: the server's own role reads past row-level security.
  alter role service_role bypassrls;
end $$;
SQL

fresh() {
  local db="$1"
  q -d postgres -c "drop database if exists $db" -c "create database $db" 2>&1 | quiet
  q -d "$db" <<'SQL' 2>&1 | quiet
create schema if not exists shop; create schema if not exists storage; create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid, bucket_id text, name text);
SQL
  q -d "$db" -f supabase/schema.sql 2>&1 | quiet
  q -d "$db" -c "insert into shop.fittings_products (id, name, qty, price_cents) values ('a','Cap',3,100),('b','Tee',1,200),('z','None',0,100)"
  local c
  for c in "${CHANGES[@]}"; do
    q -d "$db" -f "supabase/add-$c.sql" 2>&1 | quiet
    q -d "$db" -f "supabase/add-$c.sql" 2>&1 | quiet
  done
}

failed=()
ran=0
for t in supabase/test-*.sql; do
  name="$(basename "$t" .sql)"; name="${name#test-}"
  if [ "$#" -gt 0 ]; then
    hit=0; for want in "$@"; do case "$name" in *"$want"*) hit=1 ;; esac; done
    [ "$hit" = 1 ] || continue
  fi
  db="fittings_test_${name//-/_}"
  ran=$((ran + 1))
  if out="$( { fresh "$db" && q -d "$db" -f "$t"; } 2>&1 )" && grep -q "all passed" <<<"$out"; then
    echo "ok    $name"
    q -d postgres -c "drop database if exists $db" 2>&1 | quiet
  else
    echo "FAIL  $name"
    grep -v NOTICE <<<"$out" | tail -15 | sed 's/^/      /'
    failed+=("$name")
  fi
done

if [ "$ran" = 0 ]; then echo "No database test matches." >&2; exit 2; fi
if [ "${#failed[@]}" -gt 0 ]; then echo; echo "${#failed[@]} of $ran database tests FAILED: ${failed[*]}"; exit 1; fi
echo; echo "All $ran database tests passed."
