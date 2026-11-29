-- Checks for add-test-shops.sql. Run on a scratch database after every add-*.sql.
do $$
declare
  v jsonb; v2 jsonb; d uuid; l uuid; n integer; h1 text := 'scrypt$aa$bb'; h2 text := 'scrypt$cc$dd'; ok boolean;
  house uuid := shop.fittings_house_dealer();
begin
  begin perform shop.fittings_test_shop_setup('hunter2', h2); raise exception 'a plain password was taken';
  exception when others then if sqlerrm not like '%hashes%' then raise; end if; end;

  v := shop.fittings_test_shop_setup(h1, h2);
  d := (v->>'dealer_id')::uuid; l := (v->>'location_id')::uuid;
  if not shop.fittings_is_test_dealer(d) then raise exception 'not marked as a test shop'; end if;
  if shop.fittings_is_test_dealer(house) then raise exception 'house dealer marked as test'; end if;

  select count(*) into n from shop.fittings_dealer_users where dealer_id = d;
  if n <> 2 then raise exception 'want 2 logins, have %', n; end if;
  if not (select is_owner and role = 'manager' from shop.fittings_dealer_users where email = 'test-manager@backroadiron.test') then raise exception 'manager is not the owner'; end if;
  if (select role from shop.fittings_dealer_users where email = 'test-worker@backroadiron.test') <> 'worker' then raise exception 'worker role wrong'; end if;

  if not (select not ships and not pickup and not takes_routed and active from shop.fittings_locations where id = l) then raise exception 'test counter can take orders'; end if;
  if jsonb_array_length(v->'parts') < 1 then raise exception 'no stocked parts'; end if;
  select count(*) into n from shop.fittings_onhand where location_id = l and qty = 20;
  if n <> jsonb_array_length(v->'parts') then raise exception 'stock not set: %', n; end if;
  select count(*) into n from shop.fittings_stock_moves where location_id = l and kind = 'receive';
  if n <> jsonb_array_length(v->'parts') then raise exception 'stock not on the record: %', n; end if;
  if shop.fittings_tax_rate_on(l, current_date) is null then raise exception 'no tax rate'; end if;

  -- Its stock never reaches the Backroad Iron store.
  if exists (select 1 from shop.fittings_pool_stock(null) p join shop.fittings_onhand o on o.product_id = p.product_id and o.location_id = l
             where p.qty > (select coalesce(sum(o2.qty), 0) from shop.fittings_onhand o2 where o2.product_id = p.product_id and o2.location_id <> l)) then
    raise exception 'test stock is in the public pool';
  end if;

  -- A second run changes the passwords and nothing else.
  update shop.fittings_dealer_users set failed_logins = 4, locked_until = now() + interval '1 hour' where email = 'test-worker@backroadiron.test';
  v2 := shop.fittings_test_shop_setup('scrypt$11$22', 'scrypt$33$44');
  if v2 <> v then raise exception 'second run changed the shop: % vs %', v2, v; end if;
  if (select password_hash from shop.fittings_dealer_users where email = 'test-manager@backroadiron.test') <> 'scrypt$11$22' then raise exception 'password not changed'; end if;
  if not (select failed_logins = 0 and locked_until is null from shop.fittings_dealer_users where email = 'test-worker@backroadiron.test') then raise exception 'lock not cleared'; end if;
  select count(*) into n from shop.fittings_stock_moves where location_id = l and kind = 'receive';
  if n <> jsonb_array_length(v->'parts') then raise exception 'stock received twice'; end if;
  select count(*) into n from shop.fittings_tax_rates where location_id = l;
  if n <> 1 then raise exception 'tax rate added twice'; end if;
  select count(*) into n from shop.fittings_pos_customers where dealer_id = d;
  if n <> 1 then raise exception 'customer added twice'; end if;

  -- It can never take real orders or show a live store.
  begin update shop.fittings_locations set takes_routed = true where id = l; raise exception 'test shop opted in to orders';
  exception when others then if sqlerrm not like '%cannot take real orders%' then raise; end if; end;
  begin insert into shop.fittings_storefronts (dealer_id, slug, name, live) values (d, 'test-shop', 'Test', true); raise exception 'test shop went live';
  exception when others then if sqlerrm not like '%cannot have a live store%' then raise; end if; end;
  insert into shop.fittings_storefronts (dealer_id, slug, name, live) values (d, 'test-shop', 'Test', false);
  begin update shop.fittings_storefronts set live = true where dealer_id = d; raise exception 'test shop went live later';
  exception when others then if sqlerrm not like '%cannot have a live store%' then raise; end if; end;
  delete from shop.fittings_storefronts where dealer_id = d;

  -- The house dealer, and a dealer already taking orders, can't be made a test shop.
  begin update shop.fittings_dealers set is_test = true where id = house; raise exception 'house dealer became a test shop';
  exception when others then if sqlerrm not like '%Backroad Iron cannot be a test shop%' then raise; end if; end;
  insert into shop.fittings_dealers (name, slug) values ('Real Dealer', 'real-dealer-x') returning id into d;
  insert into shop.fittings_locations (name, kind, dealer_id, code, takes_routed) values ('Real', 'store', d, 'REAL', true);
  begin update shop.fittings_dealers set is_test = true where id = d; raise exception 'a dealer taking orders became a test shop';
  exception when others then if sqlerrm not like '%cannot take real orders%' then raise; end if; end;

  -- The app can't run the setup.
  select has_function_privilege('service_role', 'shop.fittings_test_shop_setup(text, text)', 'execute') into ok;
  if ok then raise exception 'the app can run the setup'; end if;

  raise notice 'test shops: all passed';
end $$;
