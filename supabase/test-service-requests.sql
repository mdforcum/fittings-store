-- Checks for add-service-requests.sql (requests through the site; not switched on) with add-service-shops.sql under it. Run on a scratch database after every add-*.sql.
do $$
declare
  d1 uuid; d2 uuid; dt uuid; l1 uuid; l1b uuid; l2 uuid; lt uuid; lclosed uuid; c1 uuid; c2 uuid;
  q bigint; q2 bigint; q3 bigint; w bigint; w2 bigint; n integer; r record; names text;
begin
  insert into shop.fittings_dealers (name, slug) values ('North Shop', 'north-req') returning id into d1;
  insert into shop.fittings_dealers (name, slug) values ('South Shop', 'south-req') returning id into d2;
  insert into shop.fittings_dealers (name, slug, is_test) values ('Practice Shop', 'practice-req', true) returning id into dt;
  insert into shop.fittings_locations (name, kind, dealer_id, code, city, state, zip, phone) values ('North shop', 'store', d1, 'NTH', 'Sullivan', 'IL', '61951', '217-555-0101') returning id into l1;
  insert into shop.fittings_locations (name, kind, dealer_id, code, city, state, zip) values ('North east', 'store', d1, 'NE', 'Arcola', 'IL', '61910') returning id into l1b;
  insert into shop.fittings_locations (name, kind, dealer_id, code, city, state, zip) values ('South shop', 'store', d2, 'STH', 'Effingham', 'IL', '62401') returning id into l2;
  insert into shop.fittings_locations (name, kind, dealer_id, code, city, state, zip) values ('Practice counter', 'store', dt, 'TST', 'Shelbyville', 'IL', '62565') returning id into lt;
  insert into shop.fittings_locations (name, kind, dealer_id, code, city, state, zip, active) values ('South closed', 'store', d2, 'SC', 'Shelbyville', 'IL', '62565', false) returning id into lclosed;
  insert into shop.fittings_zip_points (zip, lat, lng) values ('61951', 39.60, -88.61), ('61910', 39.68, -88.31), ('62401', 39.12, -88.54), ('62565', 39.41, -88.79)
    on conflict (zip) do nothing;
  insert into shop.fittings_pos_customers (dealer_id, name) values (d1, 'Dale Farmer') returning id into c1;
  insert into shop.fittings_pos_customers (dealer_id, name) values (d2, 'Sam South') returning id into c2;

  -- A shop's switches belong to that shop's dealer.
  begin insert into shop.fittings_service_shops (location_id, dealer_id, on_backroad) values (l2, d1, true); raise exception 'switched on another dealer''s shop';
  exception when others then if sqlerrm not like '%not your shop%' then raise; end if; end;
  begin insert into shop.fittings_service_shops (location_id, dealer_id, truck_miles) values (l1, d1, 40); raise exception 'miles with no truck';
  exception when check_violation then null; end;

  -- Nobody is offered until a shop switches itself on.
  select count(*) into n from shop.fittings_service_shops_near('62565', 'backroad');
  if n <> 0 then raise exception 'shops offered before any switched on'; end if;
  begin insert into shop.fittings_service_requests (dealer_id, location_id, via, name, phone, zip, problem, consent) values (d1, l1, 'backroad', 'Ann', '2175550100', '62565', 'Will not start', 'shown');
    raise exception 'a request reached a shop that is not taking them';
  exception when others then if sqlerrm not like '%shop not taking requests%' then raise; end if; end;

  insert into shop.fittings_service_shops (location_id, dealer_id, on_backroad, on_dealer_site, works_on, truck, truck_miles, changed_by) values (l1, d1, true, true, 'Tractors and combines', true, 40, 'Doc');
  insert into shop.fittings_service_shops (location_id, dealer_id, on_dealer_site, email) values (l1b, d1, true, 'east@north.example');
  insert into shop.fittings_service_shops (location_id, dealer_id, on_backroad, phone) values (l2, d2, true, '217-555-0202');
  insert into shop.fittings_service_shops (location_id, dealer_id, on_backroad, on_dealer_site, email) values (lt, dt, true, true, 'practice@example.com');
  insert into shop.fittings_service_shops (location_id, dealer_id, on_backroad, on_dealer_site, email) values (lclosed, d2, true, true, 'closed@south.example');

  -- On Backroad Iron: every dealer's shops that said yes, closest first, with miles. Never a test shop or a closed one.
  select string_agg(shop_name, ',' order by ord), count(*) into names, n from (select shop_name, row_number() over () as ord from shop.fittings_service_shops_near('62565', 'backroad')) x;
  if names <> 'North shop,South shop' then raise exception 'backroad list wrong: %', names; end if;
  select * into r from shop.fittings_service_shops_near('62565', 'backroad') limit 1;
  if r.miles is null or r.miles < 10 or r.miles > 25 or r.dealer_name <> 'North Shop' or r.city <> 'Sullivan' or r.phone <> '217-555-0101' or r.works_on <> 'Tractors and combines' or not r.truck or r.truck_miles <> 40 then raise exception 'nearest shop wrong: %', row_to_json(r); end if;
  select string_agg(shop_name, ',' order by ord) into names from (select shop_name, row_number() over () as ord from shop.fittings_service_shops_near('62401', 'backroad')) x;
  if names <> 'South shop,North shop' then raise exception 'order does not follow distance: %', names; end if;
  -- A ZIP that isn't in the table: no miles, the same mail region first.
  select string_agg(shop_name, ',' order by ord) into names from (select shop_name, row_number() over () as ord from shop.fittings_service_shops_near('62499', 'backroad')) x;
  if names <> 'South shop,North shop' then raise exception 'fallback order wrong: %', names; end if;
  if (select miles from shop.fittings_service_shops_near('62499', 'backroad') limit 1) is not null then raise exception 'miles made up for an unknown ZIP'; end if;
  -- On a dealer's own site: only that dealer's shops that said yes there.
  select string_agg(shop_name, ',' order by ord) into names from (select shop_name, row_number() over () as ord from shop.fittings_service_shops_near('62565', 'dealer', d1)) x;
  if names <> 'North shop,North east' then raise exception 'dealer list wrong: %', names; end if;
  if (select count(*) from shop.fittings_service_shops_near('62565', 'dealer', dt)) <> 0 then raise exception 'a test shop was offered'; end if;
  if (select count(*) from shop.fittings_service_shops_near('62565', 'dealer')) <> 0 then raise exception 'dealer list with no dealer'; end if;

  -- A request is kept as sent, and the database writes that it came in.
  insert into shop.fittings_service_requests (dealer_id, location_id, via, name, phone, email, zip, machine_make, machine_model, machine_year, machine_hours, problem, urgency, can_move, miles, suggested, consent, status, order_id, pass_why, handled_by)
  values (d1, l1, 'backroad', 'Ann Farmer', '217-555-0100', 'ann@example.com', '62565', 'Case IH', '7120', 1989, 6120, 'Hydraulics slow when warm', 'down', false, 14.2,
          jsonb_build_array(jsonb_build_object('location_id', l1, 'miles', 14.2), jsonb_build_object('location_id', l2, 'miles', 24.1)), 'We send your details to the shop you pick.', 'new', null, 'ignored', 'ignored')
  returning id into q;
  select * into r from shop.fittings_service_requests where id = q;
  if r.pass_why <> '' or r.handled_by <> '' or r.handled_at is not null then raise exception 'a new request arrived already answered: %', row_to_json(r); end if;
  select * into r from shop.fittings_service_request_events where request_id = q;
  if r.kind <> 'received' or r.detail->>'via' <> 'backroad' or r.detail->>'zip' <> '62565' or (r.detail->>'shown')::integer <> 2 or (r.detail->>'can_move')::boolean then raise exception 'received event wrong: %', row_to_json(r); end if;

  -- What is refused on the way in.
  begin insert into shop.fittings_service_requests (dealer_id, location_id, via, name, zip, problem, consent) values (d1, l1, 'backroad', 'Ann', '62565', 'x', 'shown'); raise exception 'no way to reach them';
  exception when check_violation then null; end;
  begin insert into shop.fittings_service_requests (dealer_id, location_id, via, name, phone, zip, problem, consent) values (d1, l1, 'backroad', 'Ann', '1', '6256', 'x', 'shown'); raise exception 'bad zip';
  exception when check_violation then null; end;
  begin insert into shop.fittings_service_requests (dealer_id, location_id, via, name, phone, zip, problem, consent) values (d1, l1, 'backroad', 'Ann', '1', '62565', 'x', ' '); raise exception 'no consent words';
  exception when check_violation then null; end;
  begin insert into shop.fittings_service_requests (dealer_id, location_id, via, name, phone, zip, problem, consent) values (d1, l2, 'backroad', 'Ann', '1', '62565', 'x', 'shown'); raise exception 'a shop of another dealer';
  exception when others then if sqlerrm not like '%not your shop%' then raise; end if; end;
  begin insert into shop.fittings_service_requests (dealer_id, location_id, via, name, phone, zip, problem, consent) values (d1, l1b, 'backroad', 'Ann', '1', '62565', 'x', 'shown'); raise exception 'a shop that takes them only on its own site';
  exception when others then if sqlerrm not like '%shop not taking requests%' then raise; end if; end;
  begin insert into shop.fittings_service_requests (dealer_id, location_id, via, name, phone, zip, problem, consent) values (d2, lclosed, 'backroad', 'Ann', '1', '62565', 'x', 'shown'); raise exception 'a closed shop';
  exception when others then if sqlerrm not like '%not your shop%' then raise; end if; end;
  begin insert into shop.fittings_service_requests (dealer_id, location_id, via, name, phone, zip, problem, consent) values (dt, lt, 'backroad', 'Ann', '1', '62565', 'x', 'shown'); raise exception 'a real request to a test shop';
  exception when others then if sqlerrm not like '%test shop takes no real requests%' then raise; end if; end;
  begin insert into shop.fittings_service_requests (dealer_id, location_id, via, name, phone, zip, problem, consent) values (d1, l1, 'practice', 'Ann', '1', '62565', 'x', 'shown'); raise exception 'a practice request at a real shop';
  exception when others then if sqlerrm not like '%practice requests are for test shops%' then raise; end if; end;
  begin insert into shop.fittings_service_requests (dealer_id, location_id, via, name, phone, zip, problem, consent, status, pass_why) values (d1, l1, 'backroad', 'Ann', '1', '62565', 'x', 'shown', 'passed', 'no'); raise exception 'arrived already passed';
  exception when others then if sqlerrm not like '%starts as new%' then raise; end if; end;

  -- A test shop sends itself practice requests, as many as it likes.
  for n in 1..7 loop
    insert into shop.fittings_service_requests (dealer_id, location_id, via, name, phone, zip, problem, consent) values (dt, lt, 'practice', 'Practice Customer', '217-555-0100', '62565', 'Practice', 'shown');
  end loop;

  -- Kept as sent: nothing the person wrote can be changed, and it can't be deleted.
  begin update shop.fittings_service_requests set problem = 'changed' where id = q; raise exception 'the words were changed';
  exception when others then if sqlerrm not like '%kept as written%' then raise; end if; end;
  begin update shop.fittings_service_requests set photos = array['x'] where id = q; raise exception 'photos were changed';
  exception when others then if sqlerrm not like '%kept as written%' then raise; end if; end;
  begin delete from shop.fittings_service_requests where id = q; raise exception 'a request was deleted';
  exception when others then if sqlerrm not like '%kept as written%' then raise; end if; end;

  -- The shop writes it up: the estimate and the customer are tied to it, on the record.
  insert into shop.fittings_service_orders (dealer_id, location_id, customer_id, customer_name, complaint, status, changed_by) values (d1, l1, c1, 'Dale Farmer', 'Hydraulics slow when warm', 'estimate', 'Doc') returning id into w;
  insert into shop.fittings_service_orders (dealer_id, location_id, customer_id, customer_name, complaint, status, changed_by) values (d2, l2, c2, 'Sam South', 'x', 'estimate', 'Sam') returning id into w2;
  begin update shop.fittings_service_requests set status = 'started' where id = q; raise exception 'started with no work order';
  exception when check_violation then null; when others then if sqlerrm not like '%no such work order%' then raise; end if; end;
  begin update shop.fittings_service_requests set status = 'started', order_id = w2 where id = q; raise exception 'tied to another dealer''s work order';
  exception when others then if sqlerrm not like '%no such work order%' then raise; end if; end;
  begin update shop.fittings_service_requests set status = 'started', order_id = w, customer_id = c2 where id = q; raise exception 'tied to another dealer''s customer';
  exception when others then if sqlerrm not like '%not your customer%' then raise; end if; end;
  update shop.fittings_service_requests set status = 'started', order_id = w, customer_id = c1, handled_by = 'Doc', pass_why = 'ignored' where id = q;
  select * into r from shop.fittings_service_requests where id = q;
  if r.status <> 'started' or r.order_id <> w or r.customer_id <> c1 or r.handled_at is null or r.pass_why <> '' then raise exception 'started request wrong: %', row_to_json(r); end if;
  select * into r from shop.fittings_service_request_events where request_id = q order by id desc limit 1;
  if r.kind <> 'started' or r.by_name <> 'Doc' or (r.detail->>'order_id')::bigint <> w then raise exception 'started event wrong: %', row_to_json(r); end if;
  begin update shop.fittings_service_requests set status = 'passed', pass_why = 'changed my mind', order_id = null where id = q; raise exception 'answered twice';
  exception when others then if sqlerrm not like '%already answered%' then raise; end if; end;

  -- Or the shop passes on it, with a reason.
  insert into shop.fittings_service_requests (dealer_id, location_id, via, name, email, zip, problem, consent) values (d1, l1, 'dealer', 'Bo', 'bo@example.com', '61951', 'Leaking seal', 'shown') returning id into q2;
  begin update shop.fittings_service_requests set status = 'passed' where id = q2; raise exception 'passed with no reason';
  exception when check_violation then null; end;
  update shop.fittings_service_requests set status = 'passed', pass_why = 'We do not work on that make', handled_by = 'Doc' where id = q2;
  select * into r from shop.fittings_service_request_events where request_id = q2 order by id desc limit 1;
  if r.kind <> 'passed' or r.detail->>'why' <> 'We do not work on that make' or r.by_name <> 'Doc' then raise exception 'passed event wrong: %', row_to_json(r); end if;

  -- The record itself is kept as written.
  begin update shop.fittings_service_request_events set by_name = 'x' where request_id = q; raise exception 'the record was changed';
  exception when others then if sqlerrm not like '%kept as written%' and sqlerrm not like '%frozen%' and sqlerrm not like '%cannot be changed%' then raise; end if; end;

  -- One person can't flood the shops: five a day from one phone (however it is typed) or one email.
  for n in 1..4 loop
    insert into shop.fittings_service_requests (dealer_id, location_id, via, name, phone, zip, problem, consent) values (d2, l2, 'backroad', 'Ann Farmer', '(217) 555-0100', '62565', 'Again', 'shown');
  end loop;
  begin insert into shop.fittings_service_requests (dealer_id, location_id, via, name, phone, zip, problem, consent) values (d2, l2, 'backroad', 'Ann Farmer', '2175550100', '62565', 'Sixth', 'shown'); raise exception 'a sixth request in a day by phone';
  exception when others then if sqlerrm not like '%too many requests%' then raise; end if; end;
  begin insert into shop.fittings_service_requests (dealer_id, location_id, via, name, email, zip, problem, consent) values (d2, l2, 'backroad', 'Bo', 'BO@example.com', '62565', 'x', 'shown') returning id into q3; exception when others then raise exception 'a second request by email was refused: %', sqlerrm; end;

  -- A shop can't be buried either: twenty in an hour to one shop, whoever sends them.
  select count(*) into n from shop.fittings_service_requests where location_id = l2 and via <> 'practice';
  for n in n + 1..20 loop
    insert into shop.fittings_service_requests (dealer_id, location_id, via, name, email, zip, problem, consent) values (d2, l2, 'backroad', 'Flood', 'flood' || n || '@example.com', '62565', 'x', 'shown');
  end loop;
  begin insert into shop.fittings_service_requests (dealer_id, location_id, via, name, email, zip, problem, consent) values (d2, l2, 'backroad', 'Flood', 'one-more@example.com', '62565', 'x', 'shown'); raise exception 'a twenty-first request in an hour to one shop';
  exception when others then if sqlerrm not like '%shop has too many requests%' then raise; end if; end;
  -- Another shop still takes them.
  insert into shop.fittings_service_requests (dealer_id, location_id, via, name, email, zip, problem, consent) values (d1, l1, 'backroad', 'Calm', 'calm@example.com', '62565', 'x', 'shown');

  raise notice 'service requests: all passed';
end $$;

-- The app's own role can read and answer requests, and cannot write the record.
set role service_role;
do $$
declare n integer;
begin
  select count(*) into n from shop.fittings_service_shops_near('62565', 'backroad');
  if n <> 2 then raise exception 'the app sees % shops', n; end if;
  begin insert into shop.fittings_service_request_events (request_id, dealer_id, kind) select id, dealer_id, 'received' from shop.fittings_service_requests limit 1; raise exception 'the app wrote the record directly';
  exception when insufficient_privilege then null; end;
  begin delete from shop.fittings_service_requests; raise exception 'the app deleted requests';
  exception when insufficient_privilege then null; end;
end $$;
-- And it can do its own work: switch a shop on, take a request in, and answer it.
do $$
declare d uuid; l uuid; q bigint; r record;
begin
  select dealer_id, id into d, l from shop.fittings_locations where code = 'NE';
  update shop.fittings_service_shops set on_backroad = true, changed_by = 'App' where location_id = l;
  insert into shop.fittings_service_shops (location_id, dealer_id, on_backroad, email, changed_by) values (l, d, true, 'east@north.example', 'App')
    on conflict (location_id) do update set on_backroad = true, works_on = 'Hydraulics';
  insert into shop.fittings_service_requests (dealer_id, location_id, via, name, phone, zip, problem, photos, miles, suggested, consent)
  values (d, l, 'backroad', 'App Person', '217-555-0188', '61910', 'Sent as the app', array['service-requests/x/1.jpg'], 3.2, '[]', 'shown') returning id into q;
  update shop.fittings_service_requests set status = 'passed', pass_why = 'As the app', handled_by = 'App' where id = q and status = 'new';
  select * into r from shop.fittings_service_requests where id = q;
  if r.status <> 'passed' or r.handled_at is null then raise exception 'the app could not answer a request'; end if;
  if (select count(*) from shop.fittings_service_request_events where request_id = q) <> 2 then raise exception 'the record was not written for the app''s request'; end if;
end $$;
reset role;
do $$ begin raise notice 'service requests as the app: all passed'; end $$;
