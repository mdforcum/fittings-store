-- Checks for add-service-clock.sql. Run on a scratch database after every add-*.sql.
do $$
declare
  d uuid; d2 uuid; l uuid; c uuid; kim uuid; doc uuid; sam uuid; w bigint; w2 bigint; e bigint; k1 bigint; k2 bigint; d1 bigint; n integer; r record; got bigint;
begin
  insert into shop.fittings_dealers (name, slug) values ('Clock Shop', 'clock-shop') returning id into d;
  insert into shop.fittings_dealers (name, slug) values ('Other Shop', 'clock-other') returning id into d2;
  insert into shop.fittings_locations (name, kind, dealer_id, code) values ('Clock shop', 'store', d, 'CLK') returning id into l;
  insert into shop.fittings_pos_customers (dealer_id, name) values (d, 'Dale Farmer') returning id into c;
  insert into shop.fittings_dealer_users (dealer_id, email, name, password_hash, role) values (d, 'kim@clock.example', 'Kim', 'scrypt$a$b', 'worker') returning id into kim;
  insert into shop.fittings_dealer_users (dealer_id, email, name, password_hash, role) values (d, 'doc@clock.example', 'Doc', 'scrypt$a$b', 'manager') returning id into doc;
  insert into shop.fittings_dealer_users (dealer_id, email, name, password_hash, role) values (d2, 'sam@other.example', 'Sam', 'scrypt$a$b', 'manager') returning id into sam;
  insert into shop.fittings_service_orders (dealer_id, location_id, customer_id, customer_name, complaint, status, changed_by) values (d, l, c, 'Dale Farmer', 'Slow hydraulics', 'open', 'Doc') returning id into w;
  insert into shop.fittings_service_orders (dealer_id, location_id, customer_id, customer_name, complaint, status, changed_by) values (d, l, c, 'Dale Farmer', 'Brakes', 'open', 'Doc') returning id into w2;
  insert into shop.fittings_service_orders (dealer_id, location_id, customer_id, customer_name, complaint, status, changed_by) values (d, l, c, 'Dale Farmer', 'Quote only', 'estimate', 'Doc') returning id into e;

  -- Clocking on: only a job being worked, only someone on this dealer's team, one job at a time.
  begin perform shop.fittings_service_clock_on(d, e, kim, 'Kim'); raise exception 'clocked on an estimate';
  exception when others then if sqlerrm not like '%open the work order first%' then raise; end if; end;
  begin perform shop.fittings_service_clock_on(d, w, sam, 'Sam'); raise exception 'another dealer''s person';
  exception when others then if sqlerrm not like '%not on your team%' then raise; end if; end;
  begin perform shop.fittings_service_clock_on(d2, w, sam, 'Sam'); raise exception 'another dealer''s job';
  exception when others then if sqlerrm not like '%no such work order%' then raise; end if; end;
  k1 := shop.fittings_service_clock_on(d, w, kim, 'Kim');
  begin perform shop.fittings_service_clock_on(d, w2, kim, 'Kim'); raise exception 'on two jobs at once';
  exception when others then if sqlerrm not like '%already on the clock%' then raise; end if; end;
  select * into r from shop.fittings_service_clock where id = k1;
  if r.stopped_at is not null or r.started_at > now() or r.user_name <> 'Kim' then raise exception 'clock on wrong: %', row_to_json(r); end if;

  -- The app can't write times itself, and can't delete a stretch.
  begin delete from shop.fittings_service_clock where id = k1; raise exception 'a stretch was deleted';
  exception when others then if sqlerrm not like '%kept as written%' then raise; end if; end;

  -- Clocking off is the database's time. Off when not on is nothing.
  got := shop.fittings_service_clock_off(d, kim, 'Found the leak', 'Kim');
  if got <> k1 or (select stopped_at from shop.fittings_service_clock where id = k1) is null or (select note from shop.fittings_service_clock where id = k1) <> 'Found the leak' then raise exception 'clock off wrong'; end if;
  if shop.fittings_service_clock_off(d, kim, '', 'Kim') is not null then raise exception 'clocked off twice'; end if;

  -- A manager fixes a stretch with a reason: Kim worked 1 h 20 m. Times in the future or over a day are refused.
  begin perform shop.fittings_service_clock_fix(d, k1, now() - interval '80 minutes', now(), '', 'Doc'); raise exception 'fixed with no reason';
  exception when others then if sqlerrm not like '%say why%' then raise; end if; end;
  begin perform shop.fittings_service_clock_fix(d, k1, now(), now() + interval '2 hours', 'Late', 'Doc'); raise exception 'fixed into the future';
  exception when others then if sqlerrm not like '%not in the future%' then raise; end if; end;
  begin perform shop.fittings_service_clock_fix(d, k1, now() - interval '30 hours', now(), 'Late', 'Doc'); raise exception 'a stretch over a day';
  exception when others then if sqlerrm not like '%too long%' then raise; end if; end;
  begin perform shop.fittings_service_clock_fix(d2, k1, now() - interval '80 minutes', now(), 'Late', 'Sam'); raise exception 'another dealer fixed it';
  exception when others then if sqlerrm not like '%no such time%' then raise; end if; end;
  perform shop.fittings_service_clock_fix(d, k1, now() - interval '80 minutes', now(), 'Forgot to clock on', 'Doc');
  select * into r from shop.fittings_service_clock_events where clock_id = k1 and kind = 'fixed';
  if r.by_name <> 'Doc' or r.detail->>'why' <> 'Forgot to clock on' or r.detail->>'was_started' is null then raise exception 'fix not on the record: %', row_to_json(r); end if;

  -- Doc works 20 minutes; Kim works another 35 minutes on the same job; one stretch is still running.
  d1 := shop.fittings_service_clock_on(d, w, doc, 'Doc');
  perform shop.fittings_service_clock_off(d, doc, '', 'Doc');
  perform shop.fittings_service_clock_fix(d, d1, now() - interval '20 minutes', now(), 'Test', 'Doc');
  k2 := shop.fittings_service_clock_on(d, w, kim, 'Kim');
  perform shop.fittings_service_clock_off(d, kim, '', 'Kim');
  perform shop.fittings_service_clock_fix(d, k2, now() - interval '35 minutes', now(), 'Test', 'Doc');
  perform shop.fittings_service_clock_on(d, w, kim, 'Kim');

  -- Into the bill: one labor line per person, rounded to the nearest tenth. Kim 115 min -> 1.9 hr, Doc 20 min -> 0.3 hr.
  begin perform shop.fittings_service_clock_bill(d, w, 9500, false, 7, 'Doc'); raise exception 'odd rounding';
  exception when others then if sqlerrm not like '%bad rounding%' then raise; end if; end;
  n := shop.fittings_service_clock_bill(d, w, 9500, false, 6, 'Doc');
  if n <> 2 then raise exception 'lines added: %', n; end if;
  if (select count(*) from shop.fittings_service_lines where order_id = w and kind = 'labor') <> 2 then raise exception 'labor lines missing'; end if;
  select * into r from shop.fittings_service_lines where order_id = w and tech_name = 'Kim';
  if r.qty <> 1.9 or r.amount_cents <> 18050 or r.description <> 'Clocked time: Kim' or r.taxable then raise exception 'Kim''s line wrong: %', row_to_json(r); end if;
  select * into r from shop.fittings_service_lines where order_id = w and tech_name = 'Doc';
  if r.qty <> 0.3 or r.tech_id <> doc then raise exception 'Doc''s line wrong: %', row_to_json(r); end if;
  if (select count(*) from shop.fittings_service_clock where order_id = w and line_id is null) <> 1 then raise exception 'the running stretch was billed'; end if;
  -- Billed time can't be fixed, and billing again adds nothing.
  begin perform shop.fittings_service_clock_fix(d, k1, now() - interval '10 minutes', now(), 'Change', 'Doc'); raise exception 'billed time was fixed';
  exception when others then if sqlerrm not like '%already on the bill%' then raise; end if; end;
  if shop.fittings_service_clock_bill(d, w, 9500, false, 6, 'Doc') <> 0 then raise exception 'billed twice'; end if;
  -- Taking the labor line off the job frees that time: it can be fixed and added again.
  perform shop.fittings_service_remove_line(d, (select line_id from shop.fittings_service_clock where id = k1), 'Doc');
  if (select line_id from shop.fittings_service_clock where id = k1) is not null then raise exception 'time not freed when its line came off'; end if;
  perform shop.fittings_service_clock_fix(d, k1, now() - interval '60 minutes', now(), 'Was too long', 'Doc');
  begin update shop.fittings_service_clock set line_id = null where id = d1; raise exception 'billed time freed directly';
  exception when others then if sqlerrm not like '%already on the bill%' then raise; end if; end;
  if shop.fittings_service_clock_bill(d, w, 9500, false, 6, 'Doc') <> 1 then raise exception 'freed time not billed again'; end if;
  if (select qty from shop.fittings_service_lines where order_id = w and tech_name = 'Kim' and removed_at is null) <> 1.6 then raise exception 'Kim''s new line wrong'; end if;
  -- Quarter hours: 7 minutes rounds to nothing, so it goes on as the smallest step, a quarter hour.
  perform shop.fittings_service_clock_off(d, kim, '', 'Kim');
  select id into k2 from shop.fittings_service_clock where order_id = w and line_id is null;
  perform shop.fittings_service_clock_fix(d, k2, now() - interval '7 minutes', now(), 'Test', 'Doc');
  perform shop.fittings_service_clock_bill(d, w, 9500, true, 15, 'Doc');
  if (select qty from shop.fittings_service_lines where order_id = w order by id desc limit 1) <> 0.25 then raise exception 'smallest step wrong'; end if;
  if not (select taxable from shop.fittings_service_lines where order_id = w order by id desc limit 1) then raise exception 'taxed labor not kept'; end if;

  -- Every punch is on the record, kept as written.
  if (select count(*) from shop.fittings_service_clock_events where clock_id = k1) < 4 then raise exception 'record short'; end if;
  begin update shop.fittings_service_clock_events set by_name = 'x' where clock_id = k1; raise exception 'the record was changed';
  exception when others then if sqlerrm like '%the record was changed%' then raise; end if; end;

  raise notice 'service clock: all passed';
end $$;

set role service_role;
do $$
declare d uuid; w bigint; u uuid;
begin
  select dealer_id, id into d, w from shop.fittings_service_orders where complaint = 'Brakes';
  select id into u from shop.fittings_dealer_users where email = 'doc@clock.example';
  perform shop.fittings_service_clock_on(d, w, u, 'Doc');
  perform shop.fittings_service_clock_off(d, u, '', 'Doc');
  perform shop.fittings_service_clock_bill(d, w, 9500, false, 1, 'Doc');
  begin insert into shop.fittings_service_clock (dealer_id, order_id, user_id) values (d, w, u); raise exception 'the app wrote a stretch directly';
  exception when insufficient_privilege then null; end;
  begin update shop.fittings_service_clock set started_at = now() - interval '9 hours'; raise exception 'the app changed a time directly';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
do $$ begin raise notice 'service clock as the app: all passed'; end $$;
