-- Checks for add-service-shops.sql. Run on a scratch database after every add-*.sql.
do $$
declare
  d1 uuid; d2 uuid; dt uuid; l1 uuid; l1b uuid; l2 uuid; lt uuid; lclosed uuid; n integer; r record; names text;
begin
  insert into shop.fittings_dealers (name, slug) values ('North Shop', 'north-dir') returning id into d1;
  insert into shop.fittings_dealers (name, slug) values ('South Shop', 'south-dir') returning id into d2;
  insert into shop.fittings_dealers (name, slug, is_test) values ('Practice Shop', 'practice-dir', true) returning id into dt;
  insert into shop.fittings_locations (name, kind, dealer_id, code, city, state, zip, phone) values ('North shop', 'store', d1, 'NTH', 'Sullivan', 'IL', '61951', '217-555-0101') returning id into l1;
  insert into shop.fittings_locations (name, kind, dealer_id, code, city, state, zip) values ('North east', 'store', d1, 'NE', 'Arcola', 'IL', '61910') returning id into l1b;
  insert into shop.fittings_locations (name, kind, dealer_id, code, city, state, zip) values ('South shop', 'store', d2, 'STH', 'Effingham', 'IL', '62401') returning id into l2;
  insert into shop.fittings_locations (name, kind, dealer_id, code, city, state, zip) values ('Practice counter', 'store', dt, 'TST', 'Shelbyville', 'IL', '62565') returning id into lt;
  insert into shop.fittings_locations (name, kind, dealer_id, code, city, state, zip, active) values ('South closed', 'store', d2, 'SC', 'Shelbyville', 'IL', '62565', false) returning id into lclosed;
  insert into shop.fittings_zip_points (zip, lat, lng) values ('61951', 39.60, -88.61), ('61910', 39.68, -88.31), ('62401', 39.12, -88.54), ('62565', 39.41, -88.79)
    on conflict (zip) do nothing;

  -- Nobody is listed until a shop switches itself on.
  if (select count(*) from shop.fittings_service_shops_near('62565', 'backroad')) <> 0 then raise exception 'shops listed before any switched on'; end if;

  -- A shop's switches belong to that shop's dealer, and miles need a truck.
  begin insert into shop.fittings_service_shops (location_id, dealer_id, on_backroad, phone) values (l2, d1, true, '1'); raise exception 'switched on another dealer''s shop';
  exception when others then if sqlerrm not like '%not your shop%' then raise; end if; end;
  begin insert into shop.fittings_service_shops (location_id, dealer_id, truck_miles) values (l1, d1, 40); raise exception 'miles with no truck';
  exception when check_violation then null; end;

  -- A listed shop has to be reachable. Switched off, it can be saved with nothing.
  begin insert into shop.fittings_service_shops (location_id, dealer_id, on_backroad) values (l2, d2, true); raise exception 'listed with no phone or email anywhere';
  exception when others then if sqlerrm not like '%no way to reach the shop%' then raise; end if; end;
  insert into shop.fittings_service_shops (location_id, dealer_id, works_on) values (l2, d2, 'Hydraulics');
  begin update shop.fittings_service_shops set on_dealer_site = true where location_id = l2; raise exception 'switched on with no phone or email anywhere';
  exception when others then if sqlerrm not like '%no way to reach the shop%' then raise; end if; end;
  update shop.fittings_service_shops set on_backroad = true, email = 'service@south.example' where location_id = l2;

  -- The phone on the shop itself is enough, and the listing's own phone wins when there is one.
  insert into shop.fittings_service_shops (location_id, dealer_id, on_backroad, on_dealer_site, works_on, truck, truck_miles, changed_by) values (l1, d1, true, true, 'Tractors and combines', true, 40, 'Doc');
  insert into shop.fittings_service_shops (location_id, dealer_id, on_dealer_site, phone) values (l1b, d1, true, '217-555-0111');
  insert into shop.fittings_service_shops (location_id, dealer_id, on_backroad, on_dealer_site, email) values (lt, dt, true, true, 'practice@example.com');
  insert into shop.fittings_service_shops (location_id, dealer_id, on_backroad, on_dealer_site, email) values (lclosed, d2, true, true, 'closed@south.example');

  -- On Backroad Iron: every dealer's listed shops, closest first, with miles. Never a test shop or a closed one.
  select string_agg(shop_name, ',' order by ord) into names from (select shop_name, row_number() over () as ord from shop.fittings_service_shops_near('62565', 'backroad')) x;
  if names <> 'North shop,South shop' then raise exception 'backroad list wrong: %', names; end if;
  select * into r from shop.fittings_service_shops_near('62565', 'backroad') limit 1;
  if r.miles is null or r.miles < 10 or r.miles > 25 or r.dealer_name <> 'North Shop' or r.city <> 'Sullivan' or r.phone <> '217-555-0101' or r.email <> '' or r.works_on <> 'Tractors and combines' or not r.truck or r.truck_miles <> 40 then raise exception 'nearest shop wrong: %', row_to_json(r); end if;
  select * into r from shop.fittings_service_shops_near('62565', 'backroad') offset 1 limit 1;
  if r.phone <> '' or r.email <> 'service@south.example' or r.works_on <> 'Hydraulics' or r.truck then raise exception 'second shop wrong: %', row_to_json(r); end if;
  select string_agg(shop_name, ',' order by ord) into names from (select shop_name, row_number() over () as ord from shop.fittings_service_shops_near('62401', 'backroad')) x;
  if names <> 'South shop,North shop' then raise exception 'order does not follow distance: %', names; end if;
  -- A ZIP code that isn't in the table: no miles, the same mail region first. No ZIP code at all: by name.
  select string_agg(shop_name, ',' order by ord) into names from (select shop_name, row_number() over () as ord from shop.fittings_service_shops_near('62499', 'backroad')) x;
  if names <> 'South shop,North shop' then raise exception 'fallback order wrong: %', names; end if;
  if (select miles from shop.fittings_service_shops_near('62499', 'backroad') limit 1) is not null then raise exception 'miles made up for an unknown ZIP'; end if;
  select string_agg(shop_name, ',' order by ord) into names from (select shop_name, row_number() over () as ord from shop.fittings_service_shops_near('', 'backroad')) x;
  if names <> 'North shop,South shop' then raise exception 'with no ZIP the list is not by name: %', names; end if;
  if (select count(*) from shop.fittings_service_shops_near('', 'backroad') where miles is not null) <> 0 then raise exception 'miles with no ZIP'; end if;
  -- On a dealer's own site: only that dealer's shops listed there.
  select string_agg(shop_name, ',' order by ord) into names from (select shop_name, row_number() over () as ord from shop.fittings_service_shops_near('62565', 'dealer', d1)) x;
  if names <> 'North shop,North east' then raise exception 'dealer list wrong: %', names; end if;
  if (select phone from shop.fittings_service_shops_near('62565', 'dealer', d1) offset 1 limit 1) <> '217-555-0111' then raise exception 'the listing''s own phone was not used'; end if;
  if (select count(*) from shop.fittings_service_shops_near('62565', 'dealer', dt)) <> 0 then raise exception 'a test shop was listed'; end if;
  if (select count(*) from shop.fittings_service_shops_near('62565', 'dealer')) <> 0 then raise exception 'dealer list with no dealer'; end if;

  -- Switching off takes the shop off the list at once.
  update shop.fittings_service_shops set on_backroad = false where location_id = l1;
  if (select count(*) from shop.fittings_service_shops_near('62565', 'backroad')) <> 1 then raise exception 'a switched-off shop is still listed'; end if;

  raise notice 'service shops: all passed';
end $$;

-- The app's own role can read the list and save a shop's switches. The public roles can do neither.
set role service_role;
do $$
declare d uuid; l uuid;
begin
  if (select count(*) from shop.fittings_service_shops_near('62565', 'backroad')) <> 1 then raise exception 'the app can''t read the list'; end if;
  select dealer_id, id into d, l from shop.fittings_locations where code = 'NTH';
  insert into shop.fittings_service_shops (location_id, dealer_id, on_backroad, changed_by) values (l, d, true, 'App')
    on conflict (location_id) do update set on_backroad = true, works_on = 'Hydraulics', changed_by = 'App';
  if (select count(*) from shop.fittings_service_shops_near('62565', 'backroad')) <> 2 then raise exception 'the app''s change did not show'; end if;
end $$;
reset role;
set role anon;
do $$
begin
  begin perform * from shop.fittings_service_shops_near('62565', 'backroad'); raise exception 'the public role called the list directly';
  exception when insufficient_privilege then null; end;
  begin perform * from shop.fittings_service_shops; raise exception 'the public role read the switches';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
do $$ begin raise notice 'service shops as the app: all passed'; end $$;
