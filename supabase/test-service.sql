-- Checks for add-service.sql. Run on a scratch database after every add-*.sql.
do $$
declare
  d1 uuid; d2 uuid; l1 uuid; l2 uuid; c1 uuid; cash uuid; c2 uuid; m1 uuid; kim uuid; eq1 uuid;
  w bigint; w2 bigint; ws bigint; we bigint; ln_labor bigint; ln_part bigint; ln_other bigint; ln_free bigint; ln_wait bigint;
  j jsonb; s bigint; n integer; r record; ok boolean; have integer;
begin
  insert into shop.fittings_dealers (name, slug) values ('North Shop', 'north-svc') returning id into d1;
  insert into shop.fittings_dealers (name, slug) values ('South Shop', 'south-svc') returning id into d2;
  insert into shop.fittings_locations (name, kind, dealer_id, code, city, state, zip) values ('North shop', 'store', d1, 'NTH', 'Sullivan', 'IL', '61951') returning id into l1;
  insert into shop.fittings_locations (name, kind, dealer_id, code, city, state, zip) values ('South shop', 'store', d2, 'STH', 'Effingham', 'IL', '62401') returning id into l2;
  insert into shop.fittings_tax_rates (location_id, rate, effective_from, source, entered_by) values (l1, 0.07250, date '2026-01-01', 'test', 'test');
  insert into shop.fittings_pos_customers (dealer_id, name, on_account, terms_days) values (d1, 'Dale Farmer', true, 30) returning id into c1;
  insert into shop.fittings_pos_customers (dealer_id, name) values (d1, 'Cash Only') returning id into cash;
  insert into shop.fittings_pos_customers (dealer_id, name) values (d2, 'Sam South') returning id into c2;
  insert into shop.fittings_pos_customer_machines (dealer_id, customer_id, make, model, year, serial) values (d1, c1, 'Case IH', '7120', 1989, 'JJA1') returning id into m1;
  insert into shop.fittings_dealer_users (dealer_id, email, name, password_hash, role) values (d1, 'doc@north.example', 'Doc', 'scrypt$a$b', 'manager');
  insert into shop.fittings_dealer_users (dealer_id, email, name, password_hash, role) values (d1, 'kim@north.example', 'Kim', 'scrypt$a$b', 'worker') returning id into kim;
  perform shop.fittings_adjust_qty('a', 10, 'receive', 'test', l1);
  perform shop.fittings_adjust_qty('b', 2, 'receive', 'test', l1);

  -- Opening a job writes it on the record. A customer job needs a customer; it can start as an estimate.
  begin insert into shop.fittings_service_orders (dealer_id, location_id, complaint) values (d1, l1, 'x'); raise exception 'customer job with no customer';
  exception when check_violation then null; end;
  begin insert into shop.fittings_service_orders (dealer_id, location_id, customer_id, complaint) values (d1, l2, c1, 'x'); raise exception 'job at another dealer''s shop';
  exception when others then if sqlerrm not like '%not your shop%' then raise; end if; end;
  begin insert into shop.fittings_service_orders (dealer_id, location_id, customer_id, complaint) values (d1, l1, c2, 'x'); raise exception 'job for another dealer''s customer';
  exception when others then if sqlerrm not like '%not your customer%' then raise; end if; end;
  begin insert into shop.fittings_service_orders (dealer_id, location_id, customer_id, machine_id, complaint) values (d1, l1, cash, m1, 'x'); raise exception 'another customer''s machine';
  exception when others then if sqlerrm not like '%not on this customer%' then raise; end if; end;

  insert into shop.fittings_service_orders (dealer_id, location_id, customer_id, customer_name, machine_id, machine_make, machine_model, machine_year, machine_serial, hours_in, complaint, status, opened_by, changed_by)
  values (d1, l1, c1, 'Dale Farmer', m1, 'Case IH', '7120', 1989, 'JJA1', 6120, 'Hydraulics slow when warm', 'estimate', 'Doc', 'Doc') returning id into w;
  select * into r from shop.fittings_service_events where order_id = w;
  if r.kind <> 'opened' or r.by_name <> 'Doc' or r.detail->>'customer' <> 'Dale Farmer' or r.detail->>'machine' <> 'Case IH 7120' then raise exception 'opened event wrong: %', row_to_json(r); end if;

  -- Lines on an estimate are quotes: a part is not pulled, the shelf does not move.
  j := shop.fittings_service_add_line(d1, w, jsonb_build_object('kind', 'part', 'product_id', 'a', 'qty', 3, 'price_cents', 100), 'Doc');
  ln_part := (j->>'line_id')::bigint;
  if (j->>'pulled')::boolean or (select qty from shop.fittings_onhand where product_id = 'a' and location_id = l1) <> 10 then raise exception 'a quoted part moved the shelf'; end if;
  j := shop.fittings_service_add_line(d1, w, jsonb_build_object('kind', 'labor', 'description', 'Diagnose and repair hydraulics', 'qty', 2.5, 'price_cents', 9500, 'taxable', false, 'tech_id', kim, 'tech_name', 'Kim'), 'Doc');
  ln_labor := (j->>'line_id')::bigint;
  select * into r from shop.fittings_service_lines where id = ln_labor;
  if r.amount_cents <> 23750 or r.taxable or r.tech_name <> 'Kim' or r.pulled then raise exception 'labor line wrong: %', row_to_json(r); end if;
  select * into r from shop.fittings_service_lines where id = ln_part;
  if r.description <> 'Cap' or r.amount_cents <> 300 or not r.taxable or r.pulled then raise exception 'part line wrong: %', row_to_json(r); end if;

  -- What is refused.
  begin perform shop.fittings_service_add_line(d2, w, jsonb_build_object('kind', 'labor', 'description', 'x', 'qty', 1, 'price_cents', 1), 'Sam'); raise exception 'another dealer added a line';
  exception when others then if sqlerrm not like '%no such work order%' then raise; end if; end;
  begin perform shop.fittings_service_add_line(d1, w, jsonb_build_object('kind', 'labor', 'description', '  ', 'qty', 1, 'price_cents', 1), 'Doc'); raise exception 'line with no description';
  exception when others then if sqlerrm not like '%say what the line is%' then raise; end if; end;
  begin perform shop.fittings_service_add_line(d1, w, jsonb_build_object('kind', 'part', 'product_id', 'nope', 'qty', 1, 'price_cents', 1), 'Doc'); raise exception 'unknown part';
  exception when others then if sqlerrm not like '%no such part%' then raise; end if; end;
  begin perform shop.fittings_service_add_line(d1, w, jsonb_build_object('kind', 'part', 'product_id', 'a', 'qty', 1.5, 'price_cents', 1), 'Doc'); raise exception 'half a part';
  exception when others then if sqlerrm not like '%bad amount%' then raise; end if; end;
  begin perform shop.fittings_service_add_line(d1, w, jsonb_build_object('kind', 'labor', 'description', 'x', 'qty', 0, 'price_cents', 1), 'Doc'); raise exception 'zero hours';
  exception when others then if sqlerrm not like '%bad amount%' then raise; end if; end;
  begin perform shop.fittings_service_pull(d1, ln_part, 'Doc'); raise exception 'pulled a part on an estimate';
  exception when others then if sqlerrm not like '%open the work order first%' then raise; end if; end;
  begin perform shop.fittings_service_invoice(d1, w, true, '', '', '[]', 0, current_date, kim, 'Kim'); raise exception 'billed an estimate';
  exception when others then if sqlerrm not like '%cannot be billed%' then raise; end if; end;

  -- Approval is kept: who, how, how much.
  update shop.fittings_service_orders set approved_cents = 30000, approved_by = 'Dale', approved_how = 'phone', approved_at = now(), approval_taken_by = 'Doc', status = 'open', changed_by = 'Doc' where id = w;
  if not exists (select 1 from shop.fittings_service_events where order_id = w and kind = 'approved' and (detail->>'cents')::int = 30000 and detail->>'by' = 'Dale' and detail->>'how' = 'phone' and by_name = 'Doc') then raise exception 'approval not recorded'; end if;
  if not exists (select 1 from shop.fittings_service_events where order_id = w and kind = 'status' and detail->>'was' = 'estimate' and detail->>'now' = 'open') then raise exception 'opening not recorded'; end if;

  -- Open: parts come off the shelf when pulled, on the record.
  perform shop.fittings_service_pull(d1, ln_part, 'Kim');
  if (select qty from shop.fittings_onhand where product_id = 'a' and location_id = l1) <> 7 then raise exception 'pull did not take the shelf down'; end if;
  if not exists (select 1 from shop.fittings_stock_moves where product_id = 'a' and location_id = l1 and kind = 'sale' and delta = -3 and note like 'Work order #' || w || '%') then raise exception 'pull not in stock moves'; end if;
  begin perform shop.fittings_service_pull(d1, ln_part, 'Kim'); raise exception 'pulled twice';
  exception when others then if sqlerrm not like '%already pulled%' then raise; end if; end;
  -- A part added to an open job is pulled at once; more than the shelf holds is refused; it can be left to wait.
  begin perform shop.fittings_service_add_line(d1, w, jsonb_build_object('kind', 'part', 'product_id', 'b', 'qty', 3, 'price_cents', 200), 'Kim'); raise exception 'pulled more than the shelf';
  exception when others then if sqlerrm not like '%only 2 of b on this shelf%' then raise; end if; end;
  if (select qty from shop.fittings_onhand where product_id = 'b' and location_id = l1) <> 2 then raise exception 'a refused pull moved the shelf'; end if;
  j := shop.fittings_service_add_line(d1, w, jsonb_build_object('kind', 'part', 'product_id', 'b', 'qty', 3, 'price_cents', 200, 'pull', false), 'Kim');
  ln_wait := (j->>'line_id')::bigint;
  j := shop.fittings_service_add_line(d1, w, jsonb_build_object('kind', 'other', 'description', 'Shop supplies', 'qty', 1, 'price_cents', 1500, 'taxable', true), 'Kim');
  ln_other := (j->>'line_id')::bigint;
  j := shop.fittings_service_add_line(d1, w, jsonb_build_object('kind', 'labor', 'description', 'Recheck after test drive', 'qty', 0.5, 'price_cents', 9500, 'taxable', false, 'no_charge', true), 'Doc');
  ln_free := (j->>'line_id')::bigint;
  if (select amount_cents from shop.fittings_service_lines where id = ln_free) <> 0 then raise exception 'a no-charge line was charged'; end if;

  -- Waiting needs to say on what. A job with parts not pulled can't be billed.
  begin update shop.fittings_service_orders set status = 'waiting' where id = w; raise exception 'waiting with no reason';
  exception when check_violation then null; end;
  update shop.fittings_service_orders set status = 'waiting', waiting_on = 'Tee on order', changed_by = 'Kim' where id = w;
  begin perform shop.fittings_service_invoice(d1, w, true, '', '', '[]', 0, date '2026-11-20', kim, 'Kim'); raise exception 'billed with parts not pulled';
  exception when others then if sqlerrm not like '%parts not pulled%' then raise; end if; end;

  -- Removing a line: a quoted part moves nothing; a pulled part goes back on the shelf. A line can't be edited.
  perform shop.fittings_service_remove_line(d1, ln_wait, 'Kim');
  if (select qty from shop.fittings_onhand where product_id = 'b' and location_id = l1) <> 2 then raise exception 'removing a waiting part moved the shelf'; end if;
  j := shop.fittings_service_add_line(d1, w, jsonb_build_object('kind', 'part', 'product_id', 'b', 'qty', 1, 'price_cents', 200), 'Kim');
  if (select qty from shop.fittings_onhand where product_id = 'b' and location_id = l1) <> 1 then raise exception 'part not pulled on add'; end if;
  perform shop.fittings_service_remove_line(d1, (j->>'line_id')::bigint, 'Kim');
  if (select qty from shop.fittings_onhand where product_id = 'b' and location_id = l1) <> 2 then raise exception 'a removed part did not go back'; end if;
  if not exists (select 1 from shop.fittings_stock_moves where product_id = 'b' and location_id = l1 and kind = 'return' and delta = 1 and note like 'Work order #' || w || '%put back') then raise exception 'put-back not in stock moves'; end if;
  begin perform shop.fittings_service_remove_line(d1, ln_wait, 'Kim'); raise exception 'removed twice';
  exception when others then if sqlerrm not like '%no such line%' then raise; end if; end;
  begin update shop.fittings_service_lines set price_cents = 1 where id = ln_labor; raise exception 'a line was edited';
  exception when others then if sqlerrm not like '%kept as written%' then raise; end if; end;
  begin delete from shop.fittings_service_lines where id = ln_labor; raise exception 'a line was deleted';
  exception when others then if sqlerrm not like '%kept as written%' then raise; end if; end;
  select count(*) into n from shop.fittings_service_events where order_id = w and kind in ('line_added', 'line_removed', 'pulled');
  if n <> 9 then raise exception 'want 9 line events, have %', n; end if;

  -- Cancelling needs a reason, and the parts put back first.
  begin update shop.fittings_service_orders set status = 'cancelled', cancel_why = 'Customer changed his mind' where id = w; raise exception 'cancelled with parts still pulled';
  exception when others then if sqlerrm not like '%put the parts back first%' then raise; end if; end;

  -- Billing. Parts and the taxable charge are taxed; labor is not. $3.00 + $15.00 taxable, $237.50 labor.
  update shop.fittings_service_orders set status = 'done', cause = 'Worn pump seal', correction = 'Replaced seal, flushed system', changed_by = 'Kim' where id = w;
  if (select done_at from shop.fittings_service_orders where id = w) is null then raise exception 'done time not kept'; end if;
  begin perform shop.fittings_service_invoice(d2, w, true, '', '', '[]', 0, date '2026-11-20', kim, 'Sam'); raise exception 'another dealer billed the job';
  exception when others then if sqlerrm not like '%no such work order%' then raise; end if; end;
  begin perform shop.fittings_service_invoice(d1, w, false, '', '', '[]', 0, date '2026-11-20', kim, 'Kim'); raise exception 'no tax with no reason';
  exception when others then if sqlerrm not like '%say why no tax%' then raise; end if; end;
  begin perform shop.fittings_service_invoice(d1, w, true, '', '', '[{"kind":"cash","amount_cents":99999}]', 0, date '2026-11-20', kim, 'Kim'); raise exception 'overpaid';
  exception when others then if sqlerrm not like '%paid too much%' then raise; end if; end;
  j := shop.fittings_service_invoice(d1, w, true, '', '', '[{"kind":"check","amount_cents":10000,"ref":"1042"}]', 0, date '2026-11-20', kim, 'Kim');
  s := (j->>'id')::bigint;
  -- tax: 1800 * 0.0725 = 130.5 -> 131.
  if (j->>'subtotal_cents')::int <> 25550 or (j->>'taxable_cents')::int <> 1800 or (j->>'tax_cents')::int <> 131 or (j->>'total_cents')::int <> 25681 or (j->>'owed_cents')::int <> 15681 or (j->>'due_on')::date <> date '2026-12-20' then
    raise exception 'invoice totals wrong: %', j;
  end if;
  select * into r from shop.fittings_pos_sales where id = s;
  if r.work_order_id <> w or r.customer_id <> c1 or r.taxable_cents <> 1800 or r.total_cents <> 25681 or r.terms_days <> 30 or r.counter_sale_id is not null or jsonb_array_length(r.lines) <> 4 or r.note <> 'Work order #' || w then
    raise exception 'invoice row wrong: %', row_to_json(r);
  end if;
  if r.lines->0->>'kind' <> 'part' or r.lines->1->>'kind' <> 'labor' or (r.lines->1->>'amount_cents')::int <> 23750 or (r.lines->3->>'no_charge')::boolean is not true or (r.lines->3->>'amount_cents')::int <> 0 then raise exception 'invoice lines wrong: %', r.lines; end if;
  if shop.fittings_pos_owed(c1) <> 15681 then raise exception 'not on the customer''s account: %', shop.fittings_pos_owed(c1); end if;
  select * into r from shop.fittings_service_orders where id = w;
  if r.status <> 'invoiced' or r.sale_id <> s or r.closed_at is null then raise exception 'job not marked billed: %', row_to_json(r); end if;
  if not exists (select 1 from shop.fittings_service_events where order_id = w and kind = 'invoiced' and (detail->>'sale_id')::bigint = s and by_name = 'Kim') then raise exception 'billing not recorded'; end if;
  -- Billing moves no stock: the parts came off when they were pulled.
  if (select qty from shop.fittings_onhand where product_id = 'a' and location_id = l1) <> 7 then raise exception 'billing moved the shelf'; end if;

  -- A billed job is kept as billed.
  begin update shop.fittings_service_orders set complaint = 'changed' where id = w; raise exception 'a billed job was changed';
  exception when others then if sqlerrm not like '%kept as it was billed%' then raise; end if; end;
  begin perform shop.fittings_service_add_line(d1, w, jsonb_build_object('kind', 'labor', 'description', 'x', 'qty', 1, 'price_cents', 1), 'Doc'); raise exception 'line added to a billed job';
  exception when others then if sqlerrm not like '%work order is closed%' then raise; end if; end;
  begin perform shop.fittings_service_remove_line(d1, ln_labor, 'Doc'); raise exception 'line removed from a billed job';
  exception when others then if sqlerrm not like '%work order is closed%' then raise; end if; end;
  begin perform shop.fittings_service_invoice(d1, w, true, '', '', '[]', 0, date '2026-11-20', kim, 'Kim'); raise exception 'billed twice';
  exception when others then if sqlerrm not like '%cannot be billed%' then raise; end if; end;

  -- Voiding the invoice: the payment is handed back, no stock moves, and the job reopens as done with its parts still pulled.
  perform shop.fittings_pos_void(d1, s, 'Billed the wrong hours', kim, 'Doc');
  if (select qty from shop.fittings_onhand where product_id = 'a' and location_id = l1) <> 7 then raise exception 'voiding a job''s invoice moved the shelf'; end if;
  if shop.fittings_pos_owed(c1) <> 0 then raise exception 'still owed after the void: %', shop.fittings_pos_owed(c1); end if;
  if (select sum(amount_cents) from shop.fittings_pos_payments where sale_id = s) <> 0 then raise exception 'payment not handed back'; end if;
  select * into r from shop.fittings_service_orders where id = w;
  if r.status <> 'done' or r.sale_id is not null or r.closed_at is not null or r.changed_by <> 'Doc' then raise exception 'job not reopened: %', row_to_json(r); end if;
  if not exists (select 1 from shop.fittings_service_events where order_id = w and kind = 'reopened' and (detail->>'sale_id')::bigint = s) then raise exception 'reopening not recorded'; end if;
  if not (select pulled from shop.fittings_service_lines where id = ln_part) then raise exception 'part no longer pulled after the void'; end if;
  -- Fixed and billed again, tax exempt this time, paid in full.
  perform shop.fittings_service_remove_line(d1, ln_labor, 'Doc');
  perform shop.fittings_service_add_line(d1, w, jsonb_build_object('kind', 'labor', 'description', 'Diagnose and repair hydraulics', 'qty', 2, 'price_cents', 9500, 'taxable', false), 'Doc');
  j := shop.fittings_service_invoice(d1, w, false, 'farm', '', '[{"kind":"cash","amount_cents":20800}]', 0, date '2026-11-21', kim, 'Kim');
  if (j->>'total_cents')::int <> 20800 or (j->>'tax_cents')::int <> 0 or (j->>'taxable_cents')::int <> 0 or (j->>'owed_cents')::int <> 0 then raise exception 'second invoice wrong: %', j; end if;
  if (select exempt_reason from shop.fittings_pos_sales where id = (j->>'id')::bigint) <> 'farm' then raise exception 'exempt reason not kept'; end if;

  -- A counter sale still voids the old way: its parts go back on the shelf.
  j := shop.fittings_pos_sale(d1, l1, '[{"product_id":"a","qty":2,"price_cents":100}]', null, true, '', '', '[{"kind":"cash","amount_cents":215}]', 0, current_date, kim, 'Kim', '');
  if (select qty from shop.fittings_onhand where product_id = 'a' and location_id = l1) <> 5 then raise exception 'counter sale did not take the shelf down'; end if;
  perform shop.fittings_pos_void(d1, (j->>'id')::bigint, 'Rang the wrong part', kim, 'Doc');
  if (select qty from shop.fittings_onhand where product_id = 'a' and location_id = l1) <> 7 then raise exception 'voiding a counter sale did not restock'; end if;
  if (select taxable_cents from shop.fittings_pos_sales where id = (j->>'id')::bigint) is not null then raise exception 'a counter sale should leave taxable_cents empty'; end if;

  -- A customer with no account must pay in full.
  insert into shop.fittings_service_orders (dealer_id, location_id, customer_id, customer_name, complaint, changed_by) values (d1, l1, cash, 'Cash Only', 'Flat tire', 'Kim') returning id into w2;
  perform shop.fittings_service_add_line(d1, w2, jsonb_build_object('kind', 'labor', 'description', 'Fix flat', 'qty', 1, 'price_cents', 5000, 'taxable', true), 'Kim');
  begin perform shop.fittings_service_invoice(d1, w2, true, '', '', '[]', 0, current_date, kim, 'Kim'); raise exception 'left a balance with no account';
  exception when others then if sqlerrm not like '%no account%' then raise; end if; end;
  j := shop.fittings_service_invoice(d1, w2, true, '', '', '[{"kind":"card","amount_cents":5363}]', 0, current_date, kim, 'Kim');
  if (j->>'tax_cents')::int <> 363 or (j->>'taxable_cents')::int <> 5000 then raise exception 'taxed labor wrong: %', j; end if;

  -- An empty job can't be billed; it can be cancelled with a reason, and then nothing more.
  insert into shop.fittings_service_orders (dealer_id, location_id, customer_id, customer_name, complaint, changed_by) values (d1, l1, c1, 'Dale Farmer', 'Check it over', 'Kim') returning id into we;
  begin perform shop.fittings_service_invoice(d1, we, true, '', '', '[]', 0, current_date, kim, 'Kim'); raise exception 'billed an empty job';
  exception when others then if sqlerrm not like '%nothing to bill%' then raise; end if; end;
  begin update shop.fittings_service_orders set status = 'cancelled' where id = we; raise exception 'cancelled with no reason';
  exception when check_violation then null; end;
  update shop.fittings_service_orders set status = 'cancelled', cancel_why = 'Customer took it home', changed_by = 'Doc' where id = we;
  begin update shop.fittings_service_orders set note = 'x' where id = we; raise exception 'a cancelled job was changed';
  exception when others then if sqlerrm not like '%work order is closed%' then raise; end if; end;
  update shop.fittings_service_orders set status = 'open', changed_by = 'Doc' where id = we;
  if (select closed_at from shop.fittings_service_orders where id = we) is not null then raise exception 'a reopened job still has a closed time'; end if;

  -- A shop job: the dealer's own unit. Never billed; it ends as closed.
  insert into shop.fittings_equipment (dealer_id, model, changed_by) values (d1, 'Trade-in loader', 'Doc') returning id into eq1;
  insert into shop.fittings_service_orders (dealer_id, location_id, kind, equipment_id, machine_model, complaint, changed_by) values (d1, l1, 'shop', eq1, 'Trade-in loader', 'Get it ready for the lot', 'Doc') returning id into ws;
  perform shop.fittings_service_add_line(d1, ws, jsonb_build_object('kind', 'part', 'product_id', 'a', 'qty', 1, 'price_cents', 100), 'Kim');
  begin perform shop.fittings_service_invoice(d1, ws, true, '', '', '[]', 0, current_date, kim, 'Kim'); raise exception 'billed a shop job';
  exception when others then if sqlerrm not like '%shop job is not billed%' then raise; end if; end;
  begin update shop.fittings_service_orders set status = 'closed' where id = we; raise exception 'a customer job was closed without a bill';
  exception when check_violation then null; end;
  update shop.fittings_service_orders set status = 'closed', changed_by = 'Doc' where id = ws;
  if (select qty from shop.fittings_onhand where product_id = 'a' and location_id = l1) <> 6 then raise exception 'shop job part not off the shelf'; end if;

  -- A part waiting on a manager's count can't be pulled.
  insert into shop.fittings_pos_oversells (dealer_id, location_id, product_id, sale_id, system_qty, sold_qty, counted_qty, sold_by_name) values (d1, l1, 'b', s, 0, 1, 1, 'Kim');
  begin perform shop.fittings_service_add_line(d1, we, jsonb_build_object('kind', 'part', 'product_id', 'b', 'qty', 1, 'price_cents', 200), 'Kim'); raise exception 'pulled a part waiting on a count';
  exception when others then if sqlerrm not like '%count pending for b%' then raise; end if; end;

  -- The record is kept as written; the app writes lines and the record only through the functions.
  begin update shop.fittings_service_events set by_name = 'x' where order_id = w; raise exception 'the record was changed';
  exception when others then if sqlerrm like '%the record was changed%' then raise; end if; end;
  begin delete from shop.fittings_service_orders where id = w; raise exception 'a job was deleted';
  exception when foreign_key_violation then null; end;
  select not has_table_privilege('service_role', 'shop.fittings_service_lines', 'insert') and not has_table_privilege('service_role', 'shop.fittings_service_lines', 'update')
     and not has_table_privilege('service_role', 'shop.fittings_service_events', 'insert') and not has_table_privilege('service_role', 'shop.fittings_service_orders', 'delete')
     and has_function_privilege('service_role', 'shop.fittings_service_add_line(uuid, bigint, jsonb, text)', 'execute')
     and not has_function_privilege('service_role', 'shop.fittings_service_shelf(bigint, uuid, text, integer, boolean)', 'execute')
     and not has_table_privilege('anon', 'shop.fittings_service_orders', 'select') and not has_function_privilege('anon', 'shop.fittings_service_invoice(uuid, bigint, boolean, text, text, jsonb, integer, date, uuid, text)', 'execute') into ok;
  if not ok then raise exception 'access is wrong'; end if;

  raise notice 'service: all passed';
end $$;
