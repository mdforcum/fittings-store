-- ---------------------------------------------------------------------------
-- Labor and other charges at the counter.
--
-- A counter sale can carry lines that are not parts: labor (hours at a rate)
-- and other charges (shop supplies, a part not in the catalog, work sent
-- out). They are not on a shelf, so nothing moves for them. Parts always have
-- sales tax figured on them; each charge says itself whether it is taxed, and
-- the sale keeps the part it was figured on (taxable_cents).
--
--   fittings_pos_sale(... p_oversold, p_charges)  the sale, with charges
--   fittings_pos_charges_ready()                   true once this has run
--
-- The sale without charges (13 and 14 arguments) is left exactly as it was.
-- Voiding skips lines that are not parts.
--
-- Needs add-pos-oversell.sql and add-service.sql. Safe to run more than once.
-- ---------------------------------------------------------------------------

-- Ring up a sale with parts, labor and other charges. Same rules as the sale
-- with selling past the count (add-pos-oversell.sql), plus p_charges:
-- [{kind: labor|other, description, qty, price_cents, taxable, no_charge, tech_name}].
create or replace function shop.fittings_pos_sale(
  p_dealer uuid, p_location uuid, p_lines jsonb, p_customer uuid, p_taxed boolean,
  p_exempt_reason text, p_exempt_note text, p_payments jsonb, p_terms_default integer,
  p_day date, p_by uuid, p_by_name text, p_note text, p_oversold jsonb, p_charges jsonb)
returns jsonb language plpgsql set search_path = shop, public, extensions as $$
declare
  ln record;
  pay record;
  cust fittings_pos_customers%rowtype;
  v_lines jsonb := '[]'::jsonb;
  v_sub integer := 0;
  v_rate numeric := 0;
  v_tax integer := 0;
  v_total integer;
  v_paid integer := 0;
  v_left integer;
  v_terms integer := 0;
  v_due date;
  v_counter bigint;
  v_id bigint;
  v_main text := '';
  v_have integer;
  v_counted integer;
  v_over jsonb := '[]'::jsonb;
  v_parts jsonb := '[]'::jsonb;
  v_taxable integer := 0;
  ch record;
begin
  if not exists (select 1 from fittings_locations where id = p_location and dealer_id = p_dealer and kind = 'store' and active) then
    raise exception 'not your shop';
  end if;
  for ln in
    select x->>'product_id' as product_id, sum((x->>'qty')::integer)::integer as qty, max((x->>'price_cents')::integer) as price
    from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) x group by x->>'product_id' order by 1
  loop
    if ln.qty is null or ln.qty < 1 then raise exception 'sell at least one'; end if;
    if ln.price is null or ln.price < 0 then raise exception 'bad price'; end if;
    v_sub := v_sub + ln.qty * ln.price;
    v_parts := v_parts || (select jsonb_build_object('kind', 'part', 'product_id', p.id, 'name', p.name, 'part_number', coalesce(p.part_number, ''), 'qty', ln.qty, 'price_cents', ln.price,
                                                     'amount_cents', ln.qty * ln.price, 'taxable', true, 'no_charge', false, 'tech_name', '')
                           from fittings_products p where p.id = ln.product_id);
  end loop;
  if jsonb_array_length(v_parts) <> (select count(distinct x->>'product_id') from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) x) then raise exception 'no such part'; end if;
  -- Parts always have sales tax figured on them.
  v_taxable := v_sub;
  -- Labor and other charges: not on a shelf, so nothing moves. Each says itself whether it is taxed.
  for ch in
    select x->>'kind' as kind, left(btrim(coalesce(x->>'description', '')), 300) as description, (x->>'qty')::numeric as qty, (x->>'price_cents')::integer as price,
           coalesce((x->>'taxable')::boolean, false) as taxable, coalesce((x->>'no_charge')::boolean, false) as free, left(coalesce(x->>'tech_name', ''), 80) as tech_name
    from jsonb_array_elements(coalesce(p_charges, '[]'::jsonb)) x
  loop
    if ch.kind is null or ch.kind not in ('labor', 'other') then raise exception 'bad charge'; end if;
    if ch.description = '' then raise exception 'say what the charge is'; end if;
    if ch.qty is null or ch.qty <= 0 or ch.qty > 9999 or ch.qty <> round(ch.qty, 2) then raise exception 'bad amount'; end if;
    if ch.price is null or ch.price < 0 then raise exception 'bad price'; end if;
    v_lines := v_lines || jsonb_build_object('kind', ch.kind, 'product_id', null, 'name', ch.description, 'part_number', '', 'qty', ch.qty, 'price_cents', ch.price,
                                             'amount_cents', case when ch.free then 0 else round(ch.qty * ch.price)::integer end, 'taxable', ch.taxable, 'no_charge', ch.free, 'tech_name', ch.tech_name);
    if not ch.free then
      v_sub := v_sub + round(ch.qty * ch.price)::integer;
      if ch.taxable then v_taxable := v_taxable + round(ch.qty * ch.price)::integer; end if;
    end if;
  end loop;
  v_lines := v_parts || v_lines;
  if jsonb_array_length(v_lines) = 0 then raise exception 'add at least one part'; end if;

  if p_customer is not null then
    select * into cust from fittings_pos_customers where id = p_customer and dealer_id = p_dealer and active for update;
    if not found then raise exception 'no such customer'; end if;
  end if;

  if p_taxed then
    v_rate := fittings_tax_rate_on(p_location, p_day);
    if v_rate is null then raise exception 'no tax rate'; end if;
    v_tax := round(v_taxable * v_rate)::integer;
  elsif coalesce(p_exempt_reason, '') not in ('farm', 'resale', 'other') then
    raise exception 'say why no tax';
  end if;
  v_total := v_sub + v_tax;

  for pay in select x->>'kind' as kind, (x->>'amount_cents')::integer as amount, coalesce(x->>'ref', '') as ref from jsonb_array_elements(coalesce(p_payments, '[]'::jsonb)) x loop
    if pay.kind not in ('cash', 'check', 'card', 'other') or pay.amount is null or pay.amount < 1 then raise exception 'bad payment'; end if;
    v_paid := v_paid + pay.amount;
    if v_main = '' then v_main := pay.kind; end if;
  end loop;
  if v_paid > v_total then raise exception 'paid too much'; end if;
  v_left := v_total - v_paid;

  if v_left > 0 then
    if p_customer is null then raise exception 'pick a customer for the account'; end if;
    if not cust.on_account then raise exception 'no account'; end if;
    if cust.credit_limit_cents is not null and fittings_pos_owed(p_customer) + v_left > cust.credit_limit_cents then raise exception 'over limit'; end if;
    v_terms := coalesce(cust.terms_days, greatest(coalesce(p_terms_default, 0), 0));
    v_due := p_day + v_terms;
    v_main := case when v_paid = 0 then 'account' else v_main end;
  end if;

  -- Off the shelf. A part with a count still waiting on a manager can't be sold.
  -- Selling more than the count needs the seller's own count of the shelf
  -- (taken before the sale, counting the ones being sold): the shelf goes to
  -- zero, and the shortfall is written down for a manager to settle.
  for ln in select l->>'product_id' as product_id, (l->>'qty')::integer as qty from jsonb_array_elements(v_parts) l order by 1 loop
    if exists (select 1 from fittings_pos_oversells o where o.product_id = ln.product_id and o.location_id = p_location and o.settled_at is null) then
      raise exception 'count pending for %', ln.product_id;
    end if;
    select qty into v_have from fittings_onhand where product_id = ln.product_id and location_id = p_location for update;
    v_have := coalesce(v_have, 0);
    if v_have < ln.qty then
      select (o->>'counted')::integer into v_counted from jsonb_array_elements(coalesce(p_oversold, '[]'::jsonb)) o where o->>'product_id' = ln.product_id limit 1;
      if v_counted is null then raise exception 'only % of % on this shelf', v_have, ln.product_id; end if;
      if v_counted < ln.qty then raise exception 'count too low for %', ln.product_id; end if;
      v_over := v_over || jsonb_build_object('product_id', ln.product_id, 'system_qty', v_have, 'sold_qty', ln.qty, 'counted_qty', v_counted);
    end if;
  end loop;
  -- The parts come off the shelf on the record, as on any counter sale. A sale of only labor or charges moves nothing.
  if jsonb_array_length(v_parts) > 0 then
    insert into fittings_counter_sales (location_id, lines, total_cents, paid_by, note, rung_by)
      values (p_location,
        (select jsonb_agg(jsonb_build_object('product_id', l->>'product_id', 'qty', (l->>'qty')::integer, 'price_cents', (l->>'price_cents')::integer)) from jsonb_array_elements(v_parts) l),
        (select coalesce(sum((l->>'amount_cents')::integer), 0)::integer from jsonb_array_elements(v_parts) l), case when v_main = 'other' then '' else v_main end, 'Dealer counter', left(coalesce(p_by_name, ''), 80))
      returning id into v_counter;
    perform set_config('shop.move_kind', 'sale', true);
    perform set_config('shop.move_note', left('Counter sale #' || v_counter || ': Dealer counter', 200), true);
    update fittings_onhand o set qty = greatest(o.qty - (l->>'qty')::integer, 0), updated_at = now()
      from jsonb_array_elements(v_parts) l
      where o.product_id = l->>'product_id' and o.location_id = p_location;
    perform set_config('shop.move_kind', '', true);
    perform set_config('shop.move_note', '', true);
  end if;

  insert into fittings_pos_sales (dealer_id, location_id, customer_id, customer_name, lines, subtotal_cents, taxed, tax_rate, tax_cents, total_cents, taxable_cents,
      exempt_reason, exempt_note, terms_days, due_on, sold_on, counter_sale_id, rung_by, rung_by_name, note)
    values (p_dealer, p_location, p_customer, coalesce(cust.name, ''), v_lines, v_sub, p_taxed, v_rate, v_tax, v_total, case when p_taxed then v_taxable else 0 end,
      case when p_taxed then '' else p_exempt_reason end, case when p_taxed then '' else left(coalesce(p_exempt_note, ''), 200) end,
      v_terms, v_due, p_day, v_counter, p_by, left(coalesce(p_by_name, ''), 80), left(coalesce(p_note, ''), 200))
    returning id into v_id;
  insert into fittings_pos_payments (dealer_id, sale_id, kind, amount_cents, ref, taken_by, taken_by_name)
    select p_dealer, v_id, x->>'kind', (x->>'amount_cents')::integer, left(coalesce(x->>'ref', ''), 60), p_by, left(coalesce(p_by_name, ''), 80)
    from jsonb_array_elements(coalesce(p_payments, '[]'::jsonb)) x;
  insert into fittings_pos_oversells (dealer_id, location_id, product_id, sale_id, system_qty, sold_qty, counted_qty, sold_by, sold_by_name)
    select p_dealer, p_location, o->>'product_id', v_id, (o->>'system_qty')::integer, (o->>'sold_qty')::integer, (o->>'counted_qty')::integer, p_by, left(coalesce(p_by_name, ''), 80)
    from jsonb_array_elements(v_over) o;
  return jsonb_build_object('oversold', v_over, 'id', v_id, 'subtotal_cents', v_sub, 'tax_cents', v_tax, 'tax_rate', v_rate, 'total_cents', v_total, 'paid_cents', v_paid, 'owed_cents', v_left, 'due_on', v_due);
end; $$;

-- So the page can tell this has run.
create or replace function shop.fittings_pos_charges_ready()
returns boolean language sql immutable as $$ select true $$;

-- Voiding a sale. A counter sale's parts go back on the shelf. A work order's
-- invoice (supabase/add-service.sql) moves no stock: its parts came off the shelf
-- when they were pulled for the job, and they stay on the work order, which
-- reopens. This same definition is in add-pos-oversell.sql, add-service.sql and
-- add-pos-charges.sql, so it does not matter which file ran last.
create or replace function shop.fittings_pos_void(p_dealer uuid, p_sale bigint, p_reason text, p_by uuid, p_by_name text)
returns void language plpgsql set search_path = shop, public as $$
declare
  s fittings_pos_sales%rowtype;
  v_service boolean;
begin
  select * into s from fittings_pos_sales where id = p_sale and dealer_id = p_dealer for update;
  if not found then raise exception 'no such sale'; end if;
  if s.voided_at is not null then raise exception 'already void'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'say why'; end if;
  -- Read through JSON so this works before add-service.sql has added the column.
  v_service := (to_jsonb(s)->>'work_order_id') is not null;
  if not v_service then
    perform set_config('shop.move_kind', 'return', true);
    perform set_config('shop.move_note', left('Voided counter sale #' || s.id || ': ' || p_reason, 200), true);
    insert into fittings_onhand (product_id, location_id, qty)
      select l->>'product_id', s.location_id,
        (l->>'qty')::integer - coalesce((select o.sold_qty - o.system_qty from fittings_pos_oversells o where o.sale_id = s.id and o.product_id = l->>'product_id' and o.settled_at is null), 0)
      from jsonb_array_elements(s.lines) l
      where l->>'product_id' is not null
    on conflict (product_id, location_id) do update set qty = fittings_onhand.qty + excluded.qty, updated_at = now();
    perform set_config('shop.move_kind', '', true);
    perform set_config('shop.move_note', '', true);
  end if;
  insert into fittings_pos_payments (dealer_id, sale_id, kind, amount_cents, ref, on_account, taken_by, taken_by_name)
    select p_dealer, s.id, p.kind, -sum(p.amount_cents)::integer, 'Void', false, p_by, left(coalesce(p_by_name, ''), 80)
    from fittings_pos_payments p where p.sale_id = s.id group by p.kind having sum(p.amount_cents) <> 0;
  update fittings_pos_sales set voided_at = now(), voided_by = left(coalesce(p_by_name, ''), 80), void_reason = left(btrim(p_reason), 200) where id = s.id;
end; $$;

revoke all on function shop.fittings_pos_sale(uuid, uuid, jsonb, uuid, boolean, text, text, jsonb, integer, date, uuid, text, text, jsonb, jsonb) from public, anon, authenticated;
grant execute on function shop.fittings_pos_sale(uuid, uuid, jsonb, uuid, boolean, text, text, jsonb, integer, date, uuid, text, text, jsonb, jsonb) to service_role;
revoke all on function shop.fittings_pos_charges_ready() from public, anon, authenticated;
grant execute on function shop.fittings_pos_charges_ready() to service_role;
revoke all on function shop.fittings_pos_void(uuid, bigint, text, uuid, text) from public, anon, authenticated;
grant execute on function shop.fittings_pos_void(uuid, bigint, text, uuid, text) to service_role;

notify pgrst, 'reload schema';
