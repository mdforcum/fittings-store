-- Selling past the shelf count at the dealer counter.
--
-- The shelf count is sometimes wrong: the part is in the customer's hand but
-- the count says there aren't enough. A sale like that now goes through when
-- the seller types what is really on the shelf (counted before the sale,
-- counting the ones being sold). Then:
--   - the shelf count goes to zero, and the shortfall is written down here, so
--     the dealer's page shows the count below zero (0 minus the shortfall);
--   - the part can't be sold again at that shop until a manager settles it by
--     setting the true count;
--   - who sold, what the count said, what they counted and what a manager set
--     are all kept as written.
-- fittings_onhand itself never goes below zero, so online stock and routing
-- simply see none of that part at that shop until it is settled.
--
-- Needs add-pos.sql. Safe to run more than once.

create table if not exists shop.fittings_pos_oversells (
  id bigint generated always as identity primary key,
  dealer_id uuid not null references shop.fittings_dealers(id) on delete restrict,
  location_id uuid not null references shop.fittings_locations(id) on delete restrict,
  product_id text not null references shop.fittings_products(id) on delete restrict,
  sale_id bigint not null references shop.fittings_pos_sales(id) on delete restrict,
  -- What the count said before the sale, how many were sold, and what the seller counted on the shelf before the sale.
  system_qty integer not null check (system_qty >= 0),
  sold_qty integer not null check (sold_qty > system_qty),
  counted_qty integer not null check (counted_qty >= sold_qty),
  sold_by uuid,
  sold_by_name text not null default '',
  created_at timestamptz not null default now(),
  -- A manager's answer: the true count now.
  settled_at timestamptz,
  settled_by text not null default '',
  settled_qty integer check (settled_qty >= 0),
  settle_note text not null default ''
);
-- One open question per part per shop.
create unique index if not exists fittings_pos_oversells_open on shop.fittings_pos_oversells(product_id, location_id) where settled_at is null;
create index if not exists fittings_pos_oversells_dealer on shop.fittings_pos_oversells(dealer_id, created_at desc);

-- Kept as written. The one change allowed is a manager settling it, once.
create or replace function shop.fittings_pos_oversell_guard()
returns trigger language plpgsql set search_path = shop, public as $$
begin
  if tg_op = 'DELETE' then raise exception 'this record is kept as written'; end if;
  if old.settled_at is not null then raise exception 'this record is kept as written'; end if;
  if (to_jsonb(new) - 'settled_at' - 'settled_by' - 'settled_qty' - 'settle_note') <> (to_jsonb(old) - 'settled_at' - 'settled_by' - 'settled_qty' - 'settle_note') then
    raise exception 'this record is kept as written';
  end if;
  return new;
end; $$;
drop trigger if exists fittings_pos_oversells_guard on shop.fittings_pos_oversells;
create trigger fittings_pos_oversells_guard before update or delete on shop.fittings_pos_oversells for each row execute function shop.fittings_pos_oversell_guard();

-- Ring up a sale, with selling past the shelf count allowed. Same as add-pos.sql's,
-- plus p_oversold: [{product_id, counted}], the seller's own shelf count for
-- each part sold past its count.
create or replace function shop.fittings_pos_sale(
  p_dealer uuid, p_location uuid, p_lines jsonb, p_customer uuid, p_taxed boolean,
  p_exempt_reason text, p_exempt_note text, p_payments jsonb, p_terms_default integer,
  p_day date, p_by uuid, p_by_name text, p_note text, p_oversold jsonb)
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
    v_lines := v_lines || (select jsonb_build_object('product_id', p.id, 'name', p.name, 'part_number', coalesce(p.part_number, ''), 'qty', ln.qty, 'price_cents', ln.price)
                           from fittings_products p where p.id = ln.product_id);
  end loop;
  if jsonb_array_length(v_lines) = 0 then raise exception 'add at least one part'; end if;
  if jsonb_array_length(v_lines) <> (select count(distinct x->>'product_id') from jsonb_array_elements(p_lines) x) then raise exception 'no such part'; end if;

  if p_customer is not null then
    select * into cust from fittings_pos_customers where id = p_customer and dealer_id = p_dealer and active for update;
    if not found then raise exception 'no such customer'; end if;
  end if;

  if p_taxed then
    v_rate := fittings_tax_rate_on(p_location, p_day);
    if v_rate is null then raise exception 'no tax rate'; end if;
    v_tax := round(v_sub * v_rate)::integer;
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
  for ln in select l->>'product_id' as product_id, (l->>'qty')::integer as qty from jsonb_array_elements(v_lines) l order by 1 loop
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
  insert into fittings_counter_sales (location_id, lines, total_cents, paid_by, note, rung_by)
    values (p_location,
      (select jsonb_agg(jsonb_build_object('product_id', l->>'product_id', 'qty', (l->>'qty')::integer, 'price_cents', (l->>'price_cents')::integer)) from jsonb_array_elements(v_lines) l),
      v_sub, case when v_main = 'other' then '' else v_main end, 'Dealer counter', left(coalesce(p_by_name, ''), 80))
    returning id into v_counter;
  perform set_config('shop.move_kind', 'sale', true);
  perform set_config('shop.move_note', left('Counter sale #' || v_counter || ': Dealer counter', 200), true);
  update fittings_onhand o set qty = greatest(o.qty - (l->>'qty')::integer, 0), updated_at = now()
    from jsonb_array_elements(v_lines) l
    where o.product_id = l->>'product_id' and o.location_id = p_location;
  perform set_config('shop.move_kind', '', true);
  perform set_config('shop.move_note', '', true);

  insert into fittings_pos_sales (dealer_id, location_id, customer_id, customer_name, lines, subtotal_cents, taxed, tax_rate, tax_cents, total_cents,
      exempt_reason, exempt_note, terms_days, due_on, sold_on, counter_sale_id, rung_by, rung_by_name, note)
    values (p_dealer, p_location, p_customer, coalesce(cust.name, ''), v_lines, v_sub, p_taxed, v_rate, v_tax, v_total,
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

-- The sale as it was first written (no selling past the count) now goes through the same rules.
create or replace function shop.fittings_pos_sale(
  p_dealer uuid, p_location uuid, p_lines jsonb, p_customer uuid, p_taxed boolean,
  p_exempt_reason text, p_exempt_note text, p_payments jsonb, p_terms_default integer,
  p_day date, p_by uuid, p_by_name text, p_note text)
returns jsonb language sql set search_path = shop, public as $$
  select fittings_pos_sale(p_dealer, p_location, p_lines, p_customer, p_taxed, p_exempt_reason, p_exempt_note, p_payments, p_terms_default, p_day, p_by, p_by_name, p_note, '[]'::jsonb);
$$;

-- A manager settles an oversold part by setting the true count. The part can be sold again.
create or replace function shop.fittings_pos_oversell_settle(p_dealer uuid, p_id bigint, p_qty integer, p_note text, p_by_name text)
returns void language plpgsql set search_path = shop, public as $$
declare
  o fittings_pos_oversells%rowtype;
begin
  select * into o from fittings_pos_oversells where id = p_id and dealer_id = p_dealer for update;
  if not found then raise exception 'no such oversell'; end if;
  if o.settled_at is not null then raise exception 'already settled'; end if;
  if p_qty is null or p_qty < 0 then raise exception 'bad count'; end if;
  perform set_config('shop.move_kind', 'count', true);
  perform set_config('shop.move_note', left('Count after selling past the shelf count (counter sale #' || o.sale_id || ')', 200), true);
  insert into fittings_onhand (product_id, location_id, qty) values (o.product_id, o.location_id, p_qty)
    on conflict (product_id, location_id) do update set qty = excluded.qty, updated_at = now();
  perform set_config('shop.move_kind', '', true);
  perform set_config('shop.move_note', '', true);
  update fittings_pos_oversells set settled_at = now(), settled_by = left(coalesce(p_by_name, ''), 80), settled_qty = p_qty, settle_note = left(coalesce(p_note, ''), 200) where id = o.id;
end; $$;

-- Void a sale. Parts go back on the shelf: all of them, except that a part
-- still waiting on a manager's count gets back only what the sale really took
-- off the count (the rest was never on it). That part stays waiting.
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

alter table shop.fittings_pos_oversells enable row level security;
revoke all on shop.fittings_pos_oversells from anon, authenticated;
grant select, insert, update on shop.fittings_pos_oversells to service_role;
revoke all on function shop.fittings_pos_sale(uuid, uuid, jsonb, uuid, boolean, text, text, jsonb, integer, date, uuid, text, text, jsonb) from public, anon, authenticated;
revoke all on function shop.fittings_pos_sale(uuid, uuid, jsonb, uuid, boolean, text, text, jsonb, integer, date, uuid, text, text) from public, anon, authenticated;
revoke all on function shop.fittings_pos_oversell_settle(uuid, bigint, integer, text, text) from public, anon, authenticated;
revoke all on function shop.fittings_pos_oversell_guard() from public, anon, authenticated;
revoke all on function shop.fittings_pos_void(uuid, bigint, text, uuid, text) from public, anon, authenticated;
grant execute on function shop.fittings_pos_sale(uuid, uuid, jsonb, uuid, boolean, text, text, jsonb, integer, date, uuid, text, text, jsonb) to service_role;
grant execute on function shop.fittings_pos_sale(uuid, uuid, jsonb, uuid, boolean, text, text, jsonb, integer, date, uuid, text, text) to service_role;
grant execute on function shop.fittings_pos_oversell_settle(uuid, bigint, integer, text, text) to service_role;
grant execute on function shop.fittings_pos_void(uuid, bigint, text, uuid, text) to service_role;

notify pgrst, 'reload schema';
