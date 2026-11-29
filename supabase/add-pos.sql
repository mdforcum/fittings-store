-- The dealer counter: ring up a sale from the shop's own shelves, take payment,
-- keep customer accounts and invoices.
--
--   fittings_tax_rates      each shop's sales tax rate, by the day it starts. Kept as written.
--   fittings_pos_customers  a dealer's own customers: account terms, credit limit, tax status.
--   fittings_pos_sales      one row per sale (an invoice when part of it is on account).
--   fittings_pos_payments   money taken: at the sale, or later against an invoice. Kept as written.
--
-- Money rules live here so two people at two counters can't break them:
--   - a sale takes its parts off the shelf, writes the sale and its payments, all or nothing;
--   - the tax rate is the shop's rate on the day of the sale, never typed in at the counter;
--   - only a customer set up for an account can leave a balance, within their limit;
--   - a void puts the parts back and hands the money back, and the sale stays on the record.
--
-- No rate is built in. Until a shop has a rate, a taxed sale is refused.
--
-- Needs add-operations.sql (counter sales) and add-dealer-roles.sql. Safe to run more than once.

create table if not exists shop.fittings_tax_rates (
  id bigint generated always as identity primary key,
  location_id uuid not null references shop.fittings_locations(id) on delete restrict,
  -- 0.07250 is 7.25%.
  rate numeric(7,5) not null check (rate >= 0 and rate < 1),
  effective_from date not null,
  -- Where the number came from, in the words of whoever entered it.
  source text not null default '',
  entered_by text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists fittings_tax_rates_location on shop.fittings_tax_rates(location_id, effective_from desc, id desc);
drop trigger if exists fittings_tax_rates_frozen on shop.fittings_tax_rates;
create trigger fittings_tax_rates_frozen before update or delete on shop.fittings_tax_rates for each row execute function shop.fittings_frozen();

-- A shop's rate on a day: the latest one that had started. A later entry for the same day corrects an earlier one.
create or replace function shop.fittings_tax_rate_on(p_location uuid, p_day date)
returns numeric language sql stable set search_path = shop, public as $$
  select rate from fittings_tax_rates where location_id = p_location and effective_from <= p_day
  order by effective_from desc, id desc limit 1;
$$;

create table if not exists shop.fittings_pos_customers (
  id uuid primary key default gen_random_uuid(),
  dealer_id uuid not null references shop.fittings_dealers(id) on delete restrict,
  name text not null check (length(btrim(name)) between 1 and 120),
  company text not null default '',
  phone text not null default '',
  email text not null default '',
  address text not null default '',
  -- May leave a balance to pay later.
  on_account boolean not null default false,
  -- Days to pay. Null uses the shop's own terms.
  terms_days integer check (terms_days between 0 and 365),
  credit_limit_cents integer check (credit_limit_cents >= 0),
  -- Sales to this customer start with no sales tax, for the reason on file.
  tax_exempt boolean not null default false,
  exempt_reason text not null default '' check (exempt_reason in ('', 'farm', 'resale', 'other')),
  exempt_note text not null default '',
  exempt_on_file date,
  note text not null default '',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists fittings_pos_customers_dealer on shop.fittings_pos_customers(dealer_id, name);

create table if not exists shop.fittings_pos_sales (
  id bigint generated always as identity primary key,
  dealer_id uuid not null references shop.fittings_dealers(id) on delete restrict,
  location_id uuid not null references shop.fittings_locations(id) on delete restrict,
  customer_id uuid references shop.fittings_pos_customers(id) on delete restrict,
  customer_name text not null default '',
  -- [{product_id, name, part_number, qty, price_cents}]
  lines jsonb not null,
  subtotal_cents integer not null check (subtotal_cents >= 0),
  taxed boolean not null,
  tax_rate numeric(7,5) not null default 0,
  tax_cents integer not null default 0 check (tax_cents >= 0),
  total_cents integer not null check (total_cents >= 0),
  -- Why no tax was charged, when it wasn't.
  exempt_reason text not null default '' check (exempt_reason in ('', 'farm', 'resale', 'other')),
  exempt_note text not null default '',
  terms_days integer not null default 0,
  due_on date,
  sold_on date not null,
  counter_sale_id bigint references shop.fittings_counter_sales(id) on delete restrict,
  rung_by uuid,
  rung_by_name text not null default '',
  note text not null default '',
  voided_at timestamptz,
  voided_by text not null default '',
  void_reason text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists fittings_pos_sales_dealer on shop.fittings_pos_sales(dealer_id, created_at desc);
create index if not exists fittings_pos_sales_customer on shop.fittings_pos_sales(customer_id);

-- A sale is kept as written. The one change allowed is voiding it, once.
create or replace function shop.fittings_pos_sale_guard()
returns trigger language plpgsql set search_path = shop, public as $$
begin
  if tg_op = 'DELETE' then raise exception 'this record is kept as written'; end if;
  if old.voided_at is not null then raise exception 'this record is kept as written'; end if;
  if (to_jsonb(new) - 'voided_at' - 'voided_by' - 'void_reason') <> (to_jsonb(old) - 'voided_at' - 'voided_by' - 'void_reason') then
    raise exception 'this record is kept as written';
  end if;
  return new;
end; $$;
drop trigger if exists fittings_pos_sales_guard on shop.fittings_pos_sales;
create trigger fittings_pos_sales_guard before update or delete on shop.fittings_pos_sales for each row execute function shop.fittings_pos_sale_guard();

create table if not exists shop.fittings_pos_payments (
  id bigint generated always as identity primary key,
  dealer_id uuid not null references shop.fittings_dealers(id) on delete restrict,
  sale_id bigint not null references shop.fittings_pos_sales(id) on delete restrict,
  kind text not null check (kind in ('cash', 'check', 'card', 'other')),
  -- Money in is above zero. Money handed back on a void is below zero.
  amount_cents integer not null check (amount_cents <> 0),
  ref text not null default '',
  -- True for money taken after the day of the sale, against an invoice.
  on_account boolean not null default false,
  taken_by uuid,
  taken_by_name text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists fittings_pos_payments_sale on shop.fittings_pos_payments(sale_id);
create index if not exists fittings_pos_payments_dealer on shop.fittings_pos_payments(dealer_id, created_at desc);
drop trigger if exists fittings_pos_payments_frozen on shop.fittings_pos_payments;
create trigger fittings_pos_payments_frozen before update or delete on shop.fittings_pos_payments for each row execute function shop.fittings_frozen();

-- What a customer still owes: every sale not voided, less what has been paid on it.
create or replace function shop.fittings_pos_owed(p_customer uuid)
returns integer language sql stable set search_path = shop, public as $$
  select coalesce(sum(s.total_cents - coalesce((select sum(p.amount_cents) from fittings_pos_payments p where p.sale_id = s.id), 0)), 0)::integer
  from fittings_pos_sales s where s.customer_id = p_customer and s.voided_at is null;
$$;

-- Ring up a sale. p_lines is [{product_id, qty, price_cents}] with prices the
-- server has already settled. p_payments is [{kind, amount_cents, ref}]: money
-- taken now. Anything left over goes on the customer's account.
create or replace function shop.fittings_pos_sale(
  p_dealer uuid, p_location uuid, p_lines jsonb, p_customer uuid, p_taxed boolean,
  p_exempt_reason text, p_exempt_note text, p_payments jsonb, p_terms_default integer,
  p_day date, p_by uuid, p_by_name text, p_note text)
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

  -- Off the shelf, the same way every counter sale leaves it (refused when the shelf is short).
  v_counter := fittings_counter_sale(p_location,
    (select jsonb_agg(jsonb_build_object('product_id', l->>'product_id', 'qty', (l->>'qty')::integer, 'price_cents', (l->>'price_cents')::integer)) from jsonb_array_elements(v_lines) l),
    case when v_main = 'other' then '' else v_main end, 'Dealer counter', p_by_name);

  insert into fittings_pos_sales (dealer_id, location_id, customer_id, customer_name, lines, subtotal_cents, taxed, tax_rate, tax_cents, total_cents,
      exempt_reason, exempt_note, terms_days, due_on, sold_on, counter_sale_id, rung_by, rung_by_name, note)
    values (p_dealer, p_location, p_customer, coalesce(cust.name, ''), v_lines, v_sub, p_taxed, v_rate, v_tax, v_total,
      case when p_taxed then '' else p_exempt_reason end, case when p_taxed then '' else left(coalesce(p_exempt_note, ''), 200) end,
      v_terms, v_due, p_day, v_counter, p_by, left(coalesce(p_by_name, ''), 80), left(coalesce(p_note, ''), 200))
    returning id into v_id;
  insert into fittings_pos_payments (dealer_id, sale_id, kind, amount_cents, ref, taken_by, taken_by_name)
    select p_dealer, v_id, x->>'kind', (x->>'amount_cents')::integer, left(coalesce(x->>'ref', ''), 60), p_by, left(coalesce(p_by_name, ''), 80)
    from jsonb_array_elements(coalesce(p_payments, '[]'::jsonb)) x;
  return jsonb_build_object('id', v_id, 'subtotal_cents', v_sub, 'tax_cents', v_tax, 'tax_rate', v_rate, 'total_cents', v_total, 'paid_cents', v_paid, 'owed_cents', v_left, 'due_on', v_due);
end; $$;

-- Take money on a customer's account. It pays the oldest invoices first.
-- Returns [{sale_id, amount_cents}]: what went where.
create or replace function shop.fittings_pos_pay(p_dealer uuid, p_customer uuid, p_kind text, p_amount integer, p_ref text, p_by uuid, p_by_name text)
returns jsonb language plpgsql set search_path = shop, public as $$
declare
  inv record;
  v_left integer := p_amount;
  v_take integer;
  v_out jsonb := '[]'::jsonb;
begin
  if p_kind not in ('cash', 'check', 'card', 'other') then raise exception 'bad payment'; end if;
  if p_amount is null or p_amount < 1 then raise exception 'bad payment'; end if;
  perform 1 from fittings_pos_customers where id = p_customer and dealer_id = p_dealer for update;
  if not found then raise exception 'no such customer'; end if;
  if p_amount > fittings_pos_owed(p_customer) then raise exception 'more than owed'; end if;
  for inv in
    select s.id, s.total_cents - coalesce((select sum(p.amount_cents) from fittings_pos_payments p where p.sale_id = s.id), 0) as owed
    from fittings_pos_sales s where s.customer_id = p_customer and s.dealer_id = p_dealer and s.voided_at is null
    order by s.created_at, s.id
  loop
    exit when v_left <= 0;
    continue when inv.owed <= 0;
    v_take := least(v_left, inv.owed);
    insert into fittings_pos_payments (dealer_id, sale_id, kind, amount_cents, ref, on_account, taken_by, taken_by_name)
      values (p_dealer, inv.id, p_kind, v_take, left(coalesce(p_ref, ''), 60), true, p_by, left(coalesce(p_by_name, ''), 80));
    v_out := v_out || jsonb_build_object('sale_id', inv.id, 'amount_cents', v_take);
    v_left := v_left - v_take;
  end loop;
  return v_out;
end; $$;

-- Void a sale: the parts go back on the shelf, the money taken is handed back
-- (written as money out), and the sale stays on the record marked void.
create or replace function shop.fittings_pos_void(p_dealer uuid, p_sale bigint, p_reason text, p_by uuid, p_by_name text)
returns void language plpgsql set search_path = shop, public as $$
declare
  s fittings_pos_sales%rowtype;
begin
  select * into s from fittings_pos_sales where id = p_sale and dealer_id = p_dealer for update;
  if not found then raise exception 'no such sale'; end if;
  if s.voided_at is not null then raise exception 'already void'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'say why'; end if;
  perform set_config('shop.move_kind', 'return', true);
  perform set_config('shop.move_note', left('Voided counter sale #' || s.id || ': ' || p_reason, 200), true);
  insert into fittings_onhand (product_id, location_id, qty)
    select l->>'product_id', s.location_id, (l->>'qty')::integer from jsonb_array_elements(s.lines) l
  on conflict (product_id, location_id) do update set qty = fittings_onhand.qty + excluded.qty, updated_at = now();
  perform set_config('shop.move_kind', '', true);
  perform set_config('shop.move_note', '', true);
  insert into fittings_pos_payments (dealer_id, sale_id, kind, amount_cents, ref, on_account, taken_by, taken_by_name)
    select p_dealer, s.id, p.kind, -sum(p.amount_cents)::integer, 'Void', false, p_by, left(coalesce(p_by_name, ''), 80)
    from fittings_pos_payments p where p.sale_id = s.id group by p.kind having sum(p.amount_cents) <> 0;
  update fittings_pos_sales set voided_at = now(), voided_by = left(coalesce(p_by_name, ''), 80), void_reason = left(btrim(p_reason), 200) where id = s.id;
end; $$;

alter table shop.fittings_tax_rates enable row level security;
alter table shop.fittings_pos_customers enable row level security;
alter table shop.fittings_pos_sales enable row level security;
alter table shop.fittings_pos_payments enable row level security;
revoke all on shop.fittings_tax_rates, shop.fittings_pos_customers, shop.fittings_pos_sales, shop.fittings_pos_payments from anon, authenticated;
grant select, insert on shop.fittings_tax_rates, shop.fittings_pos_payments to service_role;
grant select, insert, update on shop.fittings_pos_customers, shop.fittings_pos_sales to service_role;
revoke all on function shop.fittings_tax_rate_on(uuid, date) from public, anon, authenticated;
revoke all on function shop.fittings_pos_owed(uuid) from public, anon, authenticated;
revoke all on function shop.fittings_pos_sale(uuid, uuid, jsonb, uuid, boolean, text, text, jsonb, integer, date, uuid, text, text) from public, anon, authenticated;
revoke all on function shop.fittings_pos_pay(uuid, uuid, text, integer, text, uuid, text) from public, anon, authenticated;
revoke all on function shop.fittings_pos_void(uuid, bigint, text, uuid, text) from public, anon, authenticated;
revoke all on function shop.fittings_pos_sale_guard() from public, anon, authenticated;
grant execute on function shop.fittings_tax_rate_on(uuid, date) to service_role;
grant execute on function shop.fittings_pos_owed(uuid) to service_role;
grant execute on function shop.fittings_pos_sale(uuid, uuid, jsonb, uuid, boolean, text, text, jsonb, integer, date, uuid, text, text) to service_role;
grant execute on function shop.fittings_pos_pay(uuid, uuid, text, integer, text, uuid, text) to service_role;
grant execute on function shop.fittings_pos_void(uuid, bigint, text, uuid, text) to service_role;

notify pgrst, 'reload schema';
