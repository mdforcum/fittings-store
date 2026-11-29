-- Test shops: a dealer that exists only so the live site can be checked.
--
-- A dealer marked is_test is a practice shop. Its logins work like any other
-- dealer's, and its sales, counts and records are kept like any other's, so
-- the checks exercise the real thing. What it can never do:
--   * take a Backroad Iron order (its locations cannot opt in to routed orders);
--   * show a store to the public (it cannot have a live storefront);
--   * be Backroad Iron itself (the house dealer cannot be a test shop).
-- So nothing a shopper buys is ever sent to it, and nothing it "sells" is real.
-- The dealer page shows a notice on every screen, and admin tags it.
--
-- fittings_test_shop_setup(manager hash, worker hash) makes (or refreshes) the
-- one test shop: dealer, counter location, two logins, a tax rate marked as
-- made up, a little stock received on the record, and one customer. It takes
-- password hashes, never passwords; scripts/test-shop-setup.mjs makes them.
-- Run again to change the password. Only the database owner can run it.
--
-- Needs add-pos.sql and add-dealer-owners.sql. Safe to run more than once.

alter table shop.fittings_dealers add column if not exists is_test boolean not null default false;

create or replace function shop.fittings_is_test_dealer(p_dealer uuid)
returns boolean language sql stable set search_path = shop, public as $$
  select coalesce((select is_test from fittings_dealers where id = p_dealer), false);
$$;

-- A dealer can't become a test shop while it takes real orders or has a live store.
create or replace function shop.fittings_test_dealer_guard()
returns trigger language plpgsql set search_path = shop, public as $$
begin
  if not new.is_test then return new; end if;
  if new.id = fittings_house_dealer() then raise exception 'Backroad Iron cannot be a test shop'; end if;
  if exists (select 1 from fittings_locations l where l.dealer_id = new.id and l.takes_routed) then
    raise exception 'a test shop cannot take real orders';
  end if;
  if exists (select 1 from fittings_storefronts f where f.dealer_id = new.id and f.live) then
    raise exception 'a test shop cannot have a live store';
  end if;
  return new;
end; $$;
drop trigger if exists fittings_test_dealer_guard on shop.fittings_dealers;
create trigger fittings_test_dealer_guard before insert or update of is_test on shop.fittings_dealers
  for each row execute function shop.fittings_test_dealer_guard();

create or replace function shop.fittings_test_location_guard()
returns trigger language plpgsql set search_path = shop, public as $$
begin
  if new.takes_routed and fittings_is_test_dealer(new.dealer_id) then raise exception 'a test shop cannot take real orders'; end if;
  return new;
end; $$;
drop trigger if exists fittings_test_location_guard on shop.fittings_locations;
create trigger fittings_test_location_guard before insert or update of takes_routed, dealer_id on shop.fittings_locations
  for each row execute function shop.fittings_test_location_guard();

create or replace function shop.fittings_test_storefront_guard()
returns trigger language plpgsql set search_path = shop, public as $$
begin
  if new.live and fittings_is_test_dealer(new.dealer_id) then raise exception 'a test shop cannot have a live store'; end if;
  return new;
end; $$;
drop trigger if exists fittings_test_storefront_guard on shop.fittings_storefronts;
create trigger fittings_test_storefront_guard before insert or update of live, dealer_id on shop.fittings_storefronts
  for each row execute function shop.fittings_test_storefront_guard();

-- Makes or refreshes the test shop. Returns what the browser check needs to know.
create or replace function shop.fittings_test_shop_setup(p_manager_hash text, p_worker_hash text)
returns jsonb language plpgsql set search_path = shop, public, extensions as $$
declare
  v_dealer uuid;
  v_loc uuid;
  v_parts text[] := '{}';
  v_have integer;
  r record;
  c_stock constant integer := 20;
begin
  if p_manager_hash not like 'scrypt$%' or p_worker_hash not like 'scrypt$%' then raise exception 'give password hashes, not passwords'; end if;

  select id into v_dealer from fittings_dealers where slug = 'test-shop';
  if v_dealer is null then
    insert into fittings_dealers (name, slug, is_test) values ('Test Shop (not real)', 'test-shop', true) returning id into v_dealer;
  else
    update fittings_dealers set is_test = true where id = v_dealer and not is_test;
  end if;

  select id into v_loc from fittings_locations where dealer_id = v_dealer and kind = 'store' and code = 'TEST';
  if v_loc is null then
    insert into fittings_locations (name, kind, dealer_id, code, city, state, zip, ships, pickup, active, sort)
    values ('Test counter', 'store', v_dealer, 'TEST', 'Sullivan', 'IL', '61951', false, false, true, 0)
    returning id into v_loc;
  end if;

  -- The manager first: a dealer's first login is its owner.
  insert into fittings_dealer_users (dealer_id, email, name, password_hash, role)
  values (v_dealer, 'test-manager@backroadiron.test', 'Test Manager', p_manager_hash, 'manager')
  on conflict (email) do update set password_hash = excluded.password_hash, failed_logins = 0, locked_until = null, disabled = false
    where fittings_dealer_users.dealer_id = v_dealer;
  insert into fittings_dealer_users (dealer_id, email, name, password_hash, role)
  values (v_dealer, 'test-worker@backroadiron.test', 'Test Worker', p_worker_hash, 'worker')
  on conflict (email) do update set password_hash = excluded.password_hash, failed_logins = 0, locked_until = null, disabled = false
    where fittings_dealer_users.dealer_id = v_dealer;

  if not exists (select 1 from fittings_tax_rates where location_id = v_loc) then
    insert into fittings_tax_rates (location_id, rate, effective_from, source, entered_by)
    values (v_loc, 0.07250, date '2026-01-01', 'Test shop: a made-up rate for testing only', 'setup');
  end if;

  -- A little stock, received on the record like any other.
  for r in select id from fittings_products where price_cents > 0 order by id limit 3 loop
    select coalesce((select qty from fittings_onhand where product_id = r.id and location_id = v_loc), 0) into v_have;
    if v_have < c_stock then
      perform fittings_adjust_qty(r.id, c_stock - v_have, 'receive', 'Test shop stock', v_loc);
    end if;
    v_parts := v_parts || r.id;
  end loop;

  if not exists (select 1 from fittings_pos_customers where dealer_id = v_dealer) then
    insert into fittings_pos_customers (dealer_id, name, company, on_account) values (v_dealer, 'Pat Example', 'Example Farm (test)', true);
  end if;

  return jsonb_build_object('dealer_id', v_dealer, 'location_id', v_loc, 'parts', to_jsonb(v_parts));
end; $$;

revoke all on function shop.fittings_is_test_dealer(uuid) from public, anon, authenticated;
grant execute on function shop.fittings_is_test_dealer(uuid) to service_role;
revoke all on function shop.fittings_test_dealer_guard() from public, anon, authenticated;
revoke all on function shop.fittings_test_location_guard() from public, anon, authenticated;
revoke all on function shop.fittings_test_storefront_guard() from public, anon, authenticated;
revoke all on function shop.fittings_test_shop_setup(text, text) from public, anon, authenticated, service_role;

notify pgrst, 'reload schema';
