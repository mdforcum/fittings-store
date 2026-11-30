-- Checks for add-pos-charges.sql. Run on a scratch database after every add-*.sql.
do $$
declare
  d uuid; d2 uuid; l uuid; l2 uuid; c uuid; j jsonb; s bigint; s2 bigint; s3 bigint; n integer; r record; moves integer; counters integer;
begin
  insert into shop.fittings_dealers (name, slug) values ('Charge Shop', 'charge-shop') returning id into d;
  insert into shop.fittings_dealers (name, slug) values ('Other Shop', 'other-charge') returning id into d2;
  insert into shop.fittings_locations (name, kind, dealer_id, code) values ('Charge shop', 'store', d, 'CHG') returning id into l;
  insert into shop.fittings_locations (name, kind, dealer_id, code) values ('Other shop', 'store', d2, 'OTH') returning id into l2;
  insert into shop.fittings_tax_rates (location_id, rate, effective_from, source, entered_by) values (l, 0.07250, date '2026-01-01', 't', 't');
  insert into shop.fittings_pos_customers (dealer_id, name, on_account, terms_days) values (d, 'Dale Farmer', true, 30) returning id into c;
  perform shop.fittings_adjust_qty('a', 10, 'receive', 'test', l);
  if not shop.fittings_pos_charges_ready() then raise exception 'not ready'; end if;

  -- A part, an hour and a half of labor (not taxed) and shop supplies (taxed). Tax only on the part and the supplies.
  select count(*) into moves from shop.fittings_stock_moves;
  select count(*) into counters from shop.fittings_counter_sales;
  j := shop.fittings_pos_sale(d, l, '[{"product_id":"a","qty":2,"price_cents":100}]', null, true, '', '', '[{"kind":"cash","amount_cents":15001}]', 0, current_date, null, 'Doc', '', '[]',
       '[{"kind":"labor","description":"Hook up a trailer plug","qty":1.5,"price_cents":9500,"taxable":false,"tech_name":"Kim"},{"kind":"other","description":"Shop supplies","qty":1,"price_cents":500,"taxable":true}]');
  s := (j->>'id')::bigint;
  select * into r from shop.fittings_pos_sales where id = s;
  if r.subtotal_cents <> 14950 or r.taxable_cents <> 700 or r.tax_cents <> 51 or r.total_cents <> 15001 then raise exception 'sale wrong: % % % %', r.subtotal_cents, r.taxable_cents, r.tax_cents, r.total_cents; end if;
  if jsonb_array_length(r.lines) <> 3 or r.lines->0->>'kind' <> 'part' or r.lines->1->>'kind' <> 'labor' or (r.lines->1->>'amount_cents')::integer <> 14250 or r.lines->1->>'tech_name' <> 'Kim'
     or r.lines->1->>'product_id' is not null or r.lines->2->>'name' <> 'Shop supplies' or not (r.lines->2->>'taxable')::boolean then raise exception 'lines wrong: %', r.lines; end if;
  if (select qty from shop.fittings_onhand where product_id = 'a' and location_id = l) <> 8 then raise exception 'the part did not come off the shelf'; end if;
  if (select count(*) from shop.fittings_stock_moves) <> moves + 1 then raise exception 'charges moved stock'; end if;
  if (select total_cents from shop.fittings_counter_sales order by id desc limit 1) <> 200 then raise exception 'the counter record should carry only the parts'; end if;

  -- Only labor, on the customer's account, no part at all: nothing moves, and no counter record of parts is made.
  select count(*) into moves from shop.fittings_stock_moves;
  select count(*) into counters from shop.fittings_counter_sales;
  j := shop.fittings_pos_sale(d, l, '[]', c, false, 'farm', '', '[]', 30, current_date, null, 'Doc', '', '[]',
       '[{"kind":"labor","description":"Diagnose","qty":0.5,"price_cents":9500,"taxable":true}]');
  s2 := (j->>'id')::bigint;
  select * into r from shop.fittings_pos_sales where id = s2;
  if r.subtotal_cents <> 4750 or r.tax_cents <> 0 or r.taxable_cents <> 0 or r.counter_sale_id is not null or r.due_on <> current_date + 30 then raise exception 'labor-only sale wrong: %', row_to_json(r); end if;
  if (select count(*) from shop.fittings_stock_moves) <> moves or (select count(*) from shop.fittings_counter_sales) <> counters then raise exception 'a labor-only sale moved stock'; end if;

  -- A charge marked not charged is on the sale at no cost.
  j := shop.fittings_pos_sale(d, l, '[]', null, true, '', '', '[{"kind":"cash","amount_cents":1073}]', 0, current_date, null, 'Doc', '', '[]',
       '[{"kind":"other","description":"Cable","qty":2,"price_cents":500,"taxable":true},{"kind":"labor","description":"Goodwill","qty":1,"price_cents":9500,"taxable":true,"no_charge":true}]');
  s3 := (j->>'id')::bigint;
  select * into r from shop.fittings_pos_sales where id = s3;
  if r.subtotal_cents <> 1000 or r.taxable_cents <> 1000 or r.tax_cents <> 73 or (r.lines->1->>'amount_cents')::integer <> 0 or not (r.lines->1->>'no_charge')::boolean then raise exception 'no-charge sale wrong: %', row_to_json(r); end if;

  -- What is refused.
  begin perform shop.fittings_pos_sale(d, l, '[]', null, false, 'farm', '', '[]', 0, current_date, null, 'Doc', '', '[]', '[]'); raise exception 'an empty sale';
  exception when others then if sqlerrm not like '%add at least one%' then raise; end if; end;
  begin perform shop.fittings_pos_sale(d, l, '[]', null, false, 'farm', '', '[]', 0, current_date, null, 'Doc', '', '[]', '[{"kind":"part","description":"x","qty":1,"price_cents":1}]'); raise exception 'a part as a charge';
  exception when others then if sqlerrm not like '%bad charge%' then raise; end if; end;
  begin perform shop.fittings_pos_sale(d, l, '[]', null, false, 'farm', '', '[]', 0, current_date, null, 'Doc', '', '[]', '[{"kind":"other","description":" ","qty":1,"price_cents":1}]'); raise exception 'a charge with no words';
  exception when others then if sqlerrm not like '%say what the charge is%' then raise; end if; end;
  begin perform shop.fittings_pos_sale(d, l, '[]', null, false, 'farm', '', '[]', 0, current_date, null, 'Doc', '', '[]', '[{"kind":"other","description":"x","qty":0,"price_cents":1}]'); raise exception 'no amount';
  exception when others then if sqlerrm not like '%bad amount%' then raise; end if; end;
  begin perform shop.fittings_pos_sale(d, l, '[]', null, false, 'farm', '', '[]', 0, current_date, null, 'Doc', '', '[]', '[{"kind":"other","description":"x","qty":1.255,"price_cents":1}]'); raise exception 'three places';
  exception when others then if sqlerrm not like '%bad amount%' then raise; end if; end;
  begin perform shop.fittings_pos_sale(d, l, '[]', null, false, 'farm', '', '[]', 0, current_date, null, 'Doc', '', '[]', '[{"kind":"other","description":"x","qty":1,"price_cents":-5}]'); raise exception 'a negative price';
  exception when others then if sqlerrm not like '%bad price%' then raise; end if; end;
  begin perform shop.fittings_pos_sale(d, l, '[]', null, false, 'farm', '', '[]', 0, current_date, null, 'Doc', '', '[]', '[{"kind":"other","description":"x","qty":1,"price_cents":500}]'); raise exception 'unpaid with no customer';
  exception when others then if sqlerrm not like '%pick a customer%' then raise; end if; end;
  begin perform shop.fittings_pos_sale(d2, l, '[]', null, false, 'farm', '', '[]', 0, current_date, null, 'Sam', '', '[]', '[{"kind":"other","description":"x","qty":1,"price_cents":0}]'); raise exception 'another dealer''s shop';
  exception when others then if sqlerrm not like '%not your shop%' then raise; end if; end;

  -- Voiding: the part goes back, the charges have nothing to put back, the money is handed back.
  select count(*) into moves from shop.fittings_stock_moves;
  perform shop.fittings_pos_void(d, s, 'Rang it wrong', null, 'Doc');
  if (select qty from shop.fittings_onhand where product_id = 'a' and location_id = l) <> 10 then raise exception 'the part did not go back'; end if;
  if (select count(*) from shop.fittings_stock_moves) <> moves + 1 then raise exception 'void moved more than the part'; end if;
  if (select sum(amount_cents) from shop.fittings_pos_payments where sale_id = s) <> 0 then raise exception 'money not handed back'; end if;
  perform shop.fittings_pos_void(d, s2, 'Rang it wrong', null, 'Doc');
  if (select count(*) from shop.fittings_stock_moves) <> moves + 1 then raise exception 'voiding labor moved stock'; end if;
  if shop.fittings_pos_owed(c) <> 0 then raise exception 'the account still owes for a voided sale'; end if;

  -- The sale without charges is as it was.
  j := shop.fittings_pos_sale(d, l, '[{"product_id":"a","qty":1,"price_cents":100}]', null, true, '', '', '[{"kind":"cash","amount_cents":107}]', 0, current_date, null, 'Doc', '', '[]');
  select * into r from shop.fittings_pos_sales where id = (j->>'id')::bigint;
  if r.total_cents <> 107 or r.taxable_cents is not null or r.lines->0 ? 'kind' then raise exception 'the old sale changed: %', row_to_json(r); end if;

  raise notice 'pos charges: all passed';
end $$;

set role service_role;
do $$
declare d uuid; l uuid; j jsonb;
begin
  select id, dealer_id into l, d from shop.fittings_locations where code = 'CHG';
  j := shop.fittings_pos_sale(d, l, '[]', null, false, 'other', 'As the app', '[{"kind":"cash","amount_cents":250}]', 0, current_date, null, 'App', '', '[]', '[{"kind":"other","description":"As the app","qty":1,"price_cents":250}]');
  perform shop.fittings_pos_void(d, (j->>'id')::bigint, 'As the app', null, 'App');
end $$;
reset role;
do $$ begin raise notice 'pos charges as the app: all passed'; end $$;
