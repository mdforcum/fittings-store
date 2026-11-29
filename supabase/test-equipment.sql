-- Checks for add-equipment.sql. Run on a scratch database after every add-*.sql.
do $$
declare
  house uuid := shop.fittings_house_dealer();
  d1 uuid; d2 uuid; dt uuid; l1 uuid; l2 uuid; c1 uuid; c2 uuid;
  u1 uuid; u2 uuid; u3 uuid; ut uuid;
  n integer; j jsonb; cols text; ok boolean; r record;
begin
  insert into shop.fittings_dealers (name, slug) values ('North Shop', 'north-shop') returning id into d1;
  insert into shop.fittings_dealers (name, slug) values ('South Shop', 'south-shop') returning id into d2;
  insert into shop.fittings_locations (name, kind, dealer_id, code, city, state, zip) values ('North lot', 'store', d1, 'NTH', 'Sullivan', 'IL', '61951') returning id into l1;
  insert into shop.fittings_locations (name, kind, dealer_id, code, city, state, zip) values ('South lot', 'store', d2, 'STH', 'Effingham', 'IL', '62401') returning id into l2;
  insert into shop.fittings_pos_customers (dealer_id, name) values (d1, 'Dale Farmer') returning id into c1;
  insert into shop.fittings_pos_customers (dealer_id, name) values (d2, 'Sam South') returning id into c2;

  -- Adding a unit writes it on the record, with who added it.
  insert into shop.fittings_equipment (dealer_id, location_id, stock_number, make, model, year, serial, hours, condition, price_cents, changed_by)
  values (d1, l1, 'U-100', 'Case IH', '7120', 1989, 'JJA0012345', 6120.5, 'used', 4250000, 'Doc') returning id into u1;
  select count(*) into n from shop.fittings_equipment_events where equipment_id = u1;
  if n <> 1 then raise exception 'want 1 event after adding, have %', n; end if;
  select * into r from shop.fittings_equipment_events where equipment_id = u1;
  if r.kind <> 'added' or r.by_name <> 'Doc' or r.detail->>'serial' <> 'JJA0012345' or r.dealer_id <> d1 then raise exception 'added event wrong: %', row_to_json(r); end if;
  if not (select status = 'in_stock' and not show_dealer_site and not show_backroad from shop.fittings_equipment where id = u1) then raise exception 'a new unit should be in stock and shown nowhere'; end if;

  -- Nothing is public until a switch is turned on.
  select count(*) into n from shop.fittings_equipment_listed('dealer', d1); if n <> 0 then raise exception 'unit listed before its switch'; end if;
  select count(*) into n from shop.fittings_equipment_listed('backroad'); if n <> 0 then raise exception 'unit on Backroad Iron before its switch'; end if;

  -- The dealer's own site only.
  update shop.fittings_equipment set show_dealer_site = true, changed_by = 'Doc' where id = u1;
  select count(*) into n from shop.fittings_equipment_listed('dealer', d1); if n <> 1 then raise exception 'not on the dealer site'; end if;
  select count(*) into n from shop.fittings_equipment_listed('backroad'); if n <> 0 then raise exception 'on Backroad Iron without its switch'; end if;
  select count(*) into n from shop.fittings_equipment_listed('dealer', d2); if n <> 0 then raise exception 'on another dealer''s site'; end if;
  select count(*) into n from shop.fittings_equipment_listed('dealer', null); if n <> 0 then raise exception 'dealer site with no dealer named'; end if;
  select count(*) into n from shop.fittings_equipment_events where equipment_id = u1 and kind = 'shown' and detail = '{"dealer_site": true, "backroad": false, "was_dealer_site": false, "was_backroad": false}';
  if n <> 1 then raise exception 'showing it was not recorded'; end if;

  -- Backroad Iron only, then both.
  update shop.fittings_equipment set show_dealer_site = false, show_backroad = true, changed_by = 'Doc' where id = u1;
  select count(*) into n from shop.fittings_equipment_listed('dealer', d1); if n <> 0 then raise exception 'still on the dealer site'; end if;
  select count(*) into n from shop.fittings_equipment_listed('backroad'); if n <> 1 then raise exception 'not on Backroad Iron'; end if;
  select count(*) into n from shop.fittings_equipment_listed('backroad', d2); if n <> 0 then raise exception 'Backroad Iron filter by dealer wrong'; end if;
  update shop.fittings_equipment set show_dealer_site = true, changed_by = 'Doc' where id = u1;
  select count(*) into n from shop.fittings_equipment_listed('dealer', d1); if n <> 1 then raise exception 'both: not on the dealer site'; end if;
  select count(*) into n from shop.fittings_equipment_listed('backroad', d1); if n <> 1 then raise exception 'both: not on Backroad Iron'; end if;

  -- What the public gets: the lot's town, no serial number, nothing private.
  select * into r from shop.fittings_equipment_listed('backroad');
  if r.dealer_name <> 'North Shop' or r.city <> 'Sullivan' or r.state <> 'IL' or r.price_cents <> 4250000 or r.hours <> 6120.5 then raise exception 'listing wrong: %', row_to_json(r); end if;
  select string_agg(a.attname, ',' order by a.attnum) into cols from pg_proc p, unnest(p.proargnames) with ordinality a(attname, attnum) where p.proname = 'fittings_equipment_listed';
  if cols ~ 'serial|held_for|sold|changed_by|removed' then raise exception 'the public listing gives away private columns: %', cols; end if;
  if position('JJA0012345' in (select row_to_json(x)::text from shop.fittings_equipment_listed('backroad') x)) > 0 then raise exception 'serial number in the public listing'; end if;

  -- A price change is recorded with both prices. Call for price is no price.
  update shop.fittings_equipment set price_cents = 3990000, changed_by = 'Doc' where id = u1;
  if not exists (select 1 from shop.fittings_equipment_events where equipment_id = u1 and kind = 'price' and detail = '{"was": 4250000, "now": 3990000}' and by_name = 'Doc') then raise exception 'price change not recorded'; end if;
  update shop.fittings_equipment set price_cents = null, changed_by = 'Doc' where id = u1;
  if not exists (select 1 from shop.fittings_equipment_events where equipment_id = u1 and kind = 'price' and detail = '{"was": 3990000, "now": null}') then raise exception 'call-for-price not recorded'; end if;
  update shop.fittings_equipment set price_cents = 3990000, changed_by = 'Doc' where id = u1;

  -- Other changes are recorded by name of field; a serial number change by value.
  update shop.fittings_equipment set hours = 6130, description = 'New rear tires.', changed_by = 'Kim' where id = u1;
  if not exists (select 1 from shop.fittings_equipment_events where equipment_id = u1 and kind = 'changed' and detail = '{"fields": ["hours", "description"]}' and by_name = 'Kim') then raise exception 'detail change not recorded'; end if;
  update shop.fittings_equipment set serial = 'JJA0012346', changed_by = 'Doc' where id = u1;
  if not exists (select 1 from shop.fittings_equipment_events where equipment_id = u1 and kind = 'serial' and detail = '{"was": "JJA0012345", "now": "JJA0012346"}') then raise exception 'serial change not recorded'; end if;
  -- Saving with nothing changed records nothing.
  select count(*) into n from shop.fittings_equipment_events where equipment_id = u1;
  update shop.fittings_equipment set changed_by = 'Kim' where id = u1;
  if (select count(*) from shop.fittings_equipment_events where equipment_id = u1) <> n then raise exception 'an empty save was recorded'; end if;

  -- On hold: still listed, and who it is held for stays private.
  update shop.fittings_equipment set status = 'on_hold', held_for = 'Dale, until Friday', changed_by = 'Kim' where id = u1;
  select status into cols from shop.fittings_equipment_listed('backroad'); if cols <> 'on_hold' then raise exception 'a held unit should still be listed, marked on hold'; end if;
  if not exists (select 1 from shop.fittings_equipment_events where equipment_id = u1 and kind = 'status' and detail->>'now' = 'on_hold' and detail->>'held_for' = 'Dale, until Friday') then raise exception 'hold not recorded'; end if;
  update shop.fittings_equipment set status = 'in_stock', changed_by = 'Kim' where id = u1;
  if (select held_for from shop.fittings_equipment where id = u1) <> '' then raise exception 'held_for kept after release'; end if;

  -- One unit on the lot per serial number, per dealer.
  begin insert into shop.fittings_equipment (dealer_id, model, serial) values (d1, '7120', 'jja0012346'); raise exception 'same serial twice on one lot';
  exception when unique_violation then null; end;
  insert into shop.fittings_equipment (dealer_id, model, serial, changed_by) values (d2, '7120', 'JJA0012346', 'Sam') returning id into u2;
  insert into shop.fittings_equipment (dealer_id, model, changed_by) values (d1, 'Bush hog', 'Kim') returning id into u3;
  insert into shop.fittings_equipment (dealer_id, model, changed_by) values (d1, 'Rotary cutter', 'Kim');

  -- A unit belongs to its dealer: its lot and its buyer must too.
  begin update shop.fittings_equipment set location_id = l2 where id = u1; raise exception 'unit moved to another dealer''s lot';
  exception when others then if sqlerrm not like '%not your location%' then raise; end if; end;
  begin update shop.fittings_equipment set dealer_id = d2 where id = u1; raise exception 'unit moved to another dealer';
  exception when others then if sqlerrm not like '%stays with its dealer%' then raise; end if; end;

  -- Selling: only the unit's own dealer, only to its own customer.
  begin perform shop.fittings_equipment_sell(d2, u1, null, 100, current_date, 'Sam'); raise exception 'another dealer sold the unit';
  exception when others then if sqlerrm not like '%not your unit%' then raise; end if; end;
  begin perform shop.fittings_equipment_sell(d1, u1, c2, 100, current_date, 'Doc'); raise exception 'sold to another dealer''s customer';
  exception when others then if sqlerrm not like '%not your customer%' then raise; end if; end;
  begin perform shop.fittings_equipment_sell(d1, u1, c1, 100, null, 'Doc'); raise exception 'sold with no day';
  exception when others then if sqlerrm not like '%what day%' then raise; end if; end;
  if (select status from shop.fittings_equipment where id = u1) <> 'in_stock' then raise exception 'a refused sale changed the unit'; end if;

  j := shop.fittings_equipment_sell(d1, u1, c1, 3900000, date '2026-11-20', 'Doc');
  select * into r from shop.fittings_equipment where id = u1;
  if r.status <> 'sold' or r.sold_to <> c1 or r.sold_on <> date '2026-11-20' or r.sold_price_cents <> 3900000 then raise exception 'sale not on the unit: %', row_to_json(r); end if;
  if not exists (select 1 from shop.fittings_equipment_events where equipment_id = u1 and kind = 'status' and detail->>'now' = 'sold' and (detail->>'sold_price_cents')::int = 3900000 and detail->>'sold_to' = c1::text and by_name = 'Doc') then raise exception 'sale not recorded'; end if;
  -- It leaves the public listing at once, and goes on the buyer's record.
  select count(*) into n from shop.fittings_equipment_listed('backroad'); if n <> 0 then raise exception 'a sold unit is still listed'; end if;
  select count(*) into n from shop.fittings_equipment_listed('dealer', d1); if n <> 0 then raise exception 'a sold unit is still on the dealer site'; end if;
  select * into r from shop.fittings_pos_customer_machines where equipment_id = u1;
  if r.customer_id <> c1 or r.make <> 'Case IH' or r.model <> '7120' or r.serial <> 'JJA0012346' or r.hours <> 6130 or r.hours_on <> date '2026-11-20' or not r.active or r.id <> (j->>'machine_id')::uuid then
    raise exception 'machine not on the buyer''s record: %', row_to_json(r);
  end if;

  -- A sold unit is kept as it was sold, and can't be sold twice.
  begin update shop.fittings_equipment set hours = 1 where id = u1; raise exception 'a sold unit was changed';
  exception when others then if sqlerrm not like '%kept as it was sold%' then raise; end if; end;
  begin perform shop.fittings_equipment_sell(d1, u1, c1, 1, current_date, 'Doc'); raise exception 'sold twice';
  exception when others then if sqlerrm not like '%not for sale%' then raise; end if; end;

  -- The same serial number can come back in on trade while the old sale stands.
  insert into shop.fittings_equipment (dealer_id, model, serial, changed_by) values (d1, '7120', 'JJA0012346', 'Doc') returning id into ut;
  begin perform shop.fittings_equipment_unsell(d1, u1, 'Doc'); raise exception 'un-sold onto a lot that has that serial';
  exception when others then if sqlerrm not like '%another unit on the lot%' then raise; end if; end;
  update shop.fittings_equipment set status = 'removed', removed_why = 'Entered twice', changed_by = 'Doc' where id = ut;

  -- The sale fell through: back in stock, switches as the dealer left them, off the buyer's record.
  begin perform shop.fittings_equipment_unsell(d2, u1, 'Sam'); raise exception 'another dealer un-sold the unit';
  exception when others then if sqlerrm not like '%not your unit%' then raise; end if; end;
  perform shop.fittings_equipment_unsell(d1, u1, 'Doc');
  select * into r from shop.fittings_equipment where id = u1;
  if r.status <> 'in_stock' or r.sold_to is not null or r.sold_on is not null or r.sold_price_cents is not null or not r.show_backroad or not r.show_dealer_site then raise exception 'un-sell wrong: %', row_to_json(r); end if;
  if (select active from shop.fittings_pos_customer_machines where equipment_id = u1) then raise exception 'machine still active on the buyer''s record'; end if;
  if not exists (select 1 from shop.fittings_equipment_events where equipment_id = u1 and kind = 'status' and detail->>'was' = 'sold' and detail->>'now' = 'in_stock' and detail->>'sold_to' = c1::text) then raise exception 'un-sell not recorded'; end if;
  begin perform shop.fittings_equipment_unsell(d1, u1, 'Doc'); raise exception 'un-sold twice';
  exception when others then if sqlerrm not like '%not marked sold%' then raise; end if; end;
  -- Sold again to the same customer: one machine row, active again.
  perform shop.fittings_equipment_sell(d1, u1, c1, 3800000, date '2026-11-25', 'Doc');
  select count(*) into n from shop.fittings_pos_customer_machines where equipment_id = u1; if n <> 1 then raise exception 'want 1 machine row, have %', n; end if;
  if not (select active from shop.fittings_pos_customer_machines where equipment_id = u1) then raise exception 'machine not active again'; end if;
  -- Sold with no customer on file: no machine row.
  perform shop.fittings_equipment_sell(d1, u3, null, null, date '2026-11-26', 'Doc');
  if exists (select 1 from shop.fittings_pos_customer_machines where equipment_id = u3) then raise exception 'machine row with no customer'; end if;

  -- Removing needs a reason; a removed unit is never listed.
  begin update shop.fittings_equipment set status = 'removed' where id = u2; raise exception 'removed with no reason';
  exception when check_violation then null; end;
  update shop.fittings_equipment set show_backroad = true, changed_by = 'Sam' where id = u2;
  select count(*) into n from shop.fittings_equipment_listed('backroad'); if n <> 1 then raise exception 'south unit not listed'; end if;
  update shop.fittings_equipment set status = 'removed', removed_why = 'Traded to another dealer', changed_by = 'Sam' where id = u2;
  select count(*) into n from shop.fittings_equipment_listed('backroad'); if n <> 0 then raise exception 'a removed unit is listed'; end if;

  -- A test shop's units are never public, whatever its switches say.
  perform shop.fittings_test_shop_setup('scrypt$aa$bb', 'scrypt$cc$dd');
  select id into dt from shop.fittings_dealers where slug = 'test-shop';
  insert into shop.fittings_equipment (dealer_id, model, show_dealer_site, show_backroad, changed_by) values (dt, 'Practice tractor', true, true, 'Test Manager') returning id into ut;
  select count(*) into n from shop.fittings_equipment_listed('backroad'); if n <> 0 then raise exception 'a test shop unit is on Backroad Iron'; end if;
  select count(*) into n from shop.fittings_equipment_listed('dealer', dt); if n <> 0 then raise exception 'a test shop unit is on a dealer site'; end if;
  select count(*) into n from shop.fittings_equipment_events where equipment_id = ut and kind in ('added', 'shown'); if n <> 2 then raise exception 'adding a shown unit should record both: %', n; end if;

  -- The record is kept as written, and a unit is never deleted.
  begin update shop.fittings_equipment_events set by_name = 'x' where equipment_id = u1; raise exception 'the record was changed';
  exception when others then if sqlerrm like '%the record was changed%' then raise; end if; end;
  begin delete from shop.fittings_equipment_events where equipment_id = u1; raise exception 'the record was deleted';
  exception when others then if sqlerrm like '%the record was deleted%' then raise; end if; end;
  begin delete from shop.fittings_equipment where id = u1; raise exception 'a unit was deleted';
  exception when foreign_key_violation then null; end;

  -- Shoppers can read the listing and nothing else; the app can't write the record.
  select has_function_privilege('anon', 'shop.fittings_equipment_listed(text, uuid)', 'execute') and not has_table_privilege('anon', 'shop.fittings_equipment', 'select')
     and not has_table_privilege('anon', 'shop.fittings_equipment_events', 'select') and not has_function_privilege('anon', 'shop.fittings_equipment_sell(uuid, uuid, uuid, integer, date, text)', 'execute') into ok;
  if not ok then raise exception 'shopper access is wrong'; end if;
  select has_table_privilege('service_role', 'shop.fittings_equipment', 'insert, update') and not has_table_privilege('service_role', 'shop.fittings_equipment', 'delete')
     and not has_table_privilege('service_role', 'shop.fittings_equipment_events', 'insert') and not has_table_privilege('service_role', 'shop.fittings_equipment_events', 'update') into ok;
  if not ok then raise exception 'app access is wrong'; end if;

  raise notice 'equipment: all passed';
end $$;
