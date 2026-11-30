-- ---------------------------------------------------------------------------
-- Service shops: the repair shops people can look up at /service.
--
--   fittings_service_shops         each shop's own switches: listed on its own
--                                  site, listed on Backroad Iron, how to reach
--                                  it, what it works on, and whether it has a
--                                  service truck
--   fittings_service_shops_near()  the listed shops, closest to a ZIP code first
--
-- This is a directory. A person sees a shop's name, town, phone and email and
-- contacts the shop themselves. Nothing about the person is collected or
-- passed along. A test shop is never listed.
--
-- Sending a request through the site is a separate change
-- (add-service-requests.sql), which is not switched on.
--
-- Needs add-locations.sql, add-test-shops.sql and add-zip-miles.sql. Safe to
-- run more than once.
-- ---------------------------------------------------------------------------

create table if not exists shop.fittings_service_shops (
  location_id uuid primary key references shop.fittings_locations(id) on delete cascade,
  dealer_id uuid not null references shop.fittings_dealers(id) on delete restrict,
  -- Listed on the dealer's own site.
  on_dealer_site boolean not null default false,
  -- Listed on Backroad Iron.
  on_backroad boolean not null default false,
  -- How people reach the shop about service. A blank phone uses the shop's own.
  phone text not null default '' check (length(phone) <= 30),
  email text not null default '' check (length(email) <= 120),
  -- In the shop's own words: "Tractors, combines, diesel engines, hydraulics".
  works_on text not null default '' check (length(works_on) <= 300),
  -- Has a service truck that goes out to a machine.
  truck boolean not null default false,
  -- How far the truck goes. Null with a truck: no limit written down.
  truck_miles integer check (truck_miles between 1 and 500),
  changed_by text not null default '',
  updated_at timestamptz not null default now(),
  check (truck or truck_miles is null)
);

create or replace function shop.fittings_service_shop_guard()
returns trigger language plpgsql set search_path = shop, public as $$
begin
  if not exists (select 1 from fittings_locations l where l.id = new.location_id and l.dealer_id = new.dealer_id and l.kind = 'store') then raise exception 'not your shop'; end if;
  if tg_op = 'UPDATE' and new.dealer_id <> old.dealer_id then raise exception 'not your shop'; end if;
  -- A listed shop has to be reachable: its own phone or email here, or the phone on the shop itself.
  if (new.on_backroad or new.on_dealer_site) and new.phone = '' and new.email = ''
     and not exists (select 1 from fittings_locations l where l.id = new.location_id and coalesce(l.phone, '') <> '') then
    raise exception 'no way to reach the shop';
  end if;
  new.updated_at := now();
  return new;
end; $$;
drop trigger if exists fittings_service_shop_guard on shop.fittings_service_shops;
create trigger fittings_service_shop_guard before insert or update on shop.fittings_service_shops
  for each row execute function shop.fittings_service_shop_guard();

-- The listed shops, closest first. 'backroad': every dealer's shops listed on
-- Backroad Iron. 'dealer': that dealer's own shops listed on its own site.
-- Never a test shop, never a closed one. miles is null when a ZIP code isn't
-- in the table of ZIP centers; the order then falls back to the same mail
-- region, and with no ZIP code at all to the dealer's name.
create or replace function shop.fittings_service_shops_near(p_zip text, p_channel text, p_dealer uuid default null)
returns table (
  location_id uuid, dealer_id uuid, dealer_name text, shop_name text, city text, state text, phone text, email text,
  works_on text, truck boolean, truck_miles integer, miles numeric
) language sql stable set search_path = shop, public, extensions as $$
  select l.id, d.id, d.name, l.name, l.city, l.state, coalesce(nullif(s.phone, ''), l.phone, ''), s.email, s.works_on, s.truck, s.truck_miles, fittings_miles(l.zip, p_zip)
    from fittings_service_shops s
    join fittings_locations l on l.id = s.location_id and l.kind = 'store' and l.active
    join fittings_dealers d on d.id = l.dealer_id
   where not d.is_test
     and ((p_channel = 'backroad' and s.on_backroad)
       or (p_channel = 'dealer' and p_dealer is not null and l.dealer_id = p_dealer and s.on_dealer_site))
   order by fittings_nearness(l.id, p_zip, null) desc, d.name, l.name
   limit 25;
$$;

alter table shop.fittings_service_shops enable row level security;
revoke all on shop.fittings_service_shops from anon, authenticated;
grant select, insert, update on shop.fittings_service_shops to service_role;
revoke all on function shop.fittings_service_shop_guard() from public, anon, authenticated;
revoke all on function shop.fittings_service_shops_near(text, text, uuid) from public, anon, authenticated;
grant execute on function shop.fittings_service_shops_near(text, text, uuid) to service_role;

notify pgrst, 'reload schema';
