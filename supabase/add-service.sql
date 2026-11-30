-- Service: work orders for a dealer's shop.
--
-- A work order is one job on one machine: what the customer says is wrong, what
-- the tech found, what was done, the labor, the parts and any other charges.
-- It moves through: estimate, open, waiting (on parts or the customer), done,
-- then invoiced. A job on the dealer's own unit (kind 'shop') is never billed;
-- it ends as closed. Either can be cancelled, with a reason.
--
--   fittings_service_orders   one row per job.
--   fittings_service_lines    labor (hours at a rate), parts (from the shelf) and
--                             other charges (sublet work, shop supplies). A line
--                             is never deleted or edited: it is removed, and a
--                             new one added, so the record shows both.
--   fittings_service_events   what happened to each job, kept as written. The
--                             database writes these itself.
--
-- Parts. A part line on an estimate is only a quote. Once the job is open, a
-- part is pulled: it comes off that shop's shelf count then, on the record, the
-- same as a counter sale. Removing a pulled part puts it back. A part whose
-- shelf count is waiting on a manager (sold past the count) can't be pulled.
--
-- The invoice. fittings_service_invoice() turns a finished job into a counter
-- invoice (fittings_pos_sales), so payments, customer accounts, statements,
-- cash drawers and reports work exactly as they do for a counter sale. Sales
-- tax is figured on the taxable lines only: parts always; labor and other
-- charges as each line says. Voiding the invoice reopens the job as done; the
-- parts stay on the job, pulled.
--
-- Approval. Who said yes to the work, how, and up to how much is kept on the
-- job, so the shop can show it later.
--
-- Needs add-pos-drawers.sql, add-pos-customer-records.sql and add-equipment.sql.
-- Safe to run more than once.

alter table shop.fittings_pos_sales add column if not exists work_order_id bigint;
-- The part of the subtotal that sales tax was figured on. Null on a counter sale: all of it.
alter table shop.fittings_pos_sales add column if not exists taxable_cents integer check (taxable_cents >= 0);

create table if not exists shop.fittings_service_orders (
  id bigint generated always as identity primary key,
  dealer_id uuid not null references shop.fittings_dealers(id) on delete restrict,
  location_id uuid not null references shop.fittings_locations(id) on delete restrict,
  -- 'customer': a customer's machine, billed. 'shop': the dealer's own unit, never billed.
  kind text not null default 'customer' check (kind in ('customer', 'shop')),
  customer_id uuid references shop.fittings_pos_customers(id) on delete restrict,
  customer_name text not null default '',
  -- The machine, linked to the customer's record or to a unit in equipment when there is one.
  machine_id uuid references shop.fittings_pos_customer_machines(id) on delete set null,
  equipment_id uuid references shop.fittings_equipment(id) on delete set null,
  machine_make text not null default '',
  machine_model text not null default '',
  machine_year integer check (machine_year between 1900 and 2100),
  machine_serial text not null default '',
  hours_in numeric(9,1) check (hours_in >= 0),
  -- What the customer says is wrong, what the tech found, what was done.
  complaint text not null check (length(btrim(complaint)) between 1 and 2000),
  cause text not null default '',
  correction text not null default '',
  -- For the shop only. Never printed for the customer.
  note text not null default '',
  status text not null default 'open' check (status in ('estimate', 'open', 'waiting', 'done', 'invoiced', 'closed', 'cancelled')),
  waiting_on text not null default '',
  cancel_why text not null default '',
  assigned_to uuid,
  assigned_name text not null default '',
  promised_on date,
  approved_cents integer check (approved_cents >= 0),
  approved_by text not null default '',
  approved_how text not null default '' check (approved_how in ('', 'in_person', 'phone', 'text', 'email', 'signed')),
  approved_at timestamptz,
  approval_taken_by text not null default '',
  sale_id bigint references shop.fittings_pos_sales(id) on delete restrict,
  opened_by text not null default '',
  changed_by text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  done_at timestamptz,
  closed_at timestamptz,
  check ((kind = 'customer') = (customer_id is not null)),
  check ((status = 'invoiced') = (sale_id is not null)),
  check (status <> 'invoiced' or kind = 'customer'),
  check (status <> 'closed' or kind = 'shop'),
  check (status <> 'waiting' or length(btrim(waiting_on)) > 0),
  check (status <> 'cancelled' or length(btrim(cancel_why)) > 0),
  check ((approved_at is null) = (approved_by = ''))
);
create index if not exists fittings_service_orders_dealer on shop.fittings_service_orders(dealer_id, status);
create index if not exists fittings_service_orders_customer on shop.fittings_service_orders(customer_id) where customer_id is not null;
create index if not exists fittings_service_orders_machine on shop.fittings_service_orders(machine_id) where machine_id is not null;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'fittings_pos_sales_work_order_fk') then
    alter table shop.fittings_pos_sales add constraint fittings_pos_sales_work_order_fk foreign key (work_order_id) references shop.fittings_service_orders(id) on delete restrict;
  end if;
end $$;

create table if not exists shop.fittings_service_lines (
  id bigint generated always as identity primary key,
  order_id bigint not null references shop.fittings_service_orders(id) on delete restrict,
  dealer_id uuid not null references shop.fittings_dealers(id) on delete restrict,
  kind text not null check (kind in ('labor', 'part', 'other')),
  description text not null check (length(btrim(description)) between 1 and 300),
  product_id text references shop.fittings_products(id) on delete restrict,
  part_number text not null default '',
  -- Hours for labor; how many for a part or another charge.
  qty numeric(9,2) not null check (qty > 0),
  -- The rate for an hour of labor; the price of one part or one charge.
  price_cents integer not null check (price_cents >= 0),
  -- What the customer is billed for the line. Zero when it is not charged.
  amount_cents integer not null check (amount_cents >= 0),
  taxable boolean not null,
  no_charge boolean not null default false,
  -- A part: true once it has come off the shelf count.
  pulled boolean not null default false,
  tech_id uuid,
  tech_name text not null default '',
  added_by text not null default '',
  created_at timestamptz not null default now(),
  removed_at timestamptz,
  removed_by text not null default '',
  check ((kind = 'part') = (product_id is not null)),
  check (kind = 'part' or not pulled),
  check (kind <> 'part' or qty = trunc(qty))
);
create index if not exists fittings_service_lines_order on shop.fittings_service_lines(order_id, id);

create table if not exists shop.fittings_service_events (
  id bigint generated always as identity primary key,
  order_id bigint not null references shop.fittings_service_orders(id) on delete restrict,
  dealer_id uuid not null references shop.fittings_dealers(id) on delete restrict,
  kind text not null check (kind in ('opened', 'status', 'assigned', 'approved', 'changed', 'line_added', 'line_removed', 'pulled', 'invoiced', 'reopened')),
  detail jsonb not null default '{}',
  by_name text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists fittings_service_events_order on shop.fittings_service_events(order_id, id desc);
drop trigger if exists fittings_service_events_frozen on shop.fittings_service_events;
create trigger fittings_service_events_frozen before update or delete on shop.fittings_service_events
  for each row execute function shop.fittings_frozen();

-- The rules a job always follows.
create or replace function shop.fittings_service_order_guard()
returns trigger language plpgsql set search_path = shop, public as $$
begin
  if tg_op = 'UPDATE' then
    if new.dealer_id <> old.dealer_id or new.kind <> old.kind then raise exception 'a work order stays as it was opened'; end if;
    -- A billed job is kept as billed. The one way back is voiding its invoice, which reopens it as done.
    if old.status = 'invoiced' and not (new.status = 'done' and new.sale_id is null) then raise exception 'a billed work order is kept as it was billed'; end if;
    if old.status in ('closed', 'cancelled') and new.status = old.status then raise exception 'this work order is closed'; end if;
    new.created_at := old.created_at;
  end if;
  if not exists (select 1 from fittings_locations l where l.id = new.location_id and l.dealer_id = new.dealer_id and l.kind = 'store') then raise exception 'not your shop'; end if;
  if new.customer_id is not null and not exists (select 1 from fittings_pos_customers c where c.id = new.customer_id and c.dealer_id = new.dealer_id) then raise exception 'not your customer'; end if;
  if new.machine_id is not null and not exists (select 1 from fittings_pos_customer_machines m where m.id = new.machine_id and m.dealer_id = new.dealer_id and m.customer_id = new.customer_id) then
    raise exception 'that machine is not on this customer''s record';
  end if;
  if new.equipment_id is not null and not exists (select 1 from fittings_equipment e where e.id = new.equipment_id and e.dealer_id = new.dealer_id) then raise exception 'not your unit'; end if;
  if new.assigned_to is not null and not exists (select 1 from fittings_dealer_users u where u.id = new.assigned_to and u.dealer_id = new.dealer_id) then raise exception 'not on your team'; end if;
  if new.status = 'cancelled' and exists (select 1 from fittings_service_lines l where l.order_id = new.id and l.removed_at is null and l.pulled) then
    raise exception 'put the parts back first';
  end if;
  if new.status <> 'waiting' then new.waiting_on := ''; end if;
  if new.status <> 'cancelled' then new.cancel_why := ''; end if;
  if new.status = 'done' and (tg_op = 'INSERT' or old.status <> 'done') then new.done_at := now(); end if;
  if new.status in ('invoiced', 'closed', 'cancelled') then
    if tg_op = 'INSERT' or old.status <> new.status then new.closed_at := now(); end if;
  else
    new.closed_at := null;
  end if;
  new.updated_at := now();
  return new;
end; $$;
drop trigger if exists fittings_service_order_guard on shop.fittings_service_orders;
create trigger fittings_service_order_guard before insert or update on shop.fittings_service_orders
  for each row execute function shop.fittings_service_order_guard();

-- The record of what happened to a job, written by the database itself.
create or replace function shop.fittings_service_order_record()
returns trigger language plpgsql security definer set search_path = shop, public as $$
declare
  v_fields text[] := '{}';
begin
  if tg_op = 'INSERT' then
    insert into fittings_service_events (order_id, dealer_id, kind, detail, by_name)
    values (new.id, new.dealer_id, 'opened', jsonb_build_object('status', new.status, 'kind', new.kind, 'customer', new.customer_name, 'machine', btrim(new.machine_make || ' ' || new.machine_model)), new.changed_by);
    return new;
  end if;
  if new.status <> old.status then
    if old.status = 'invoiced' then
      insert into fittings_service_events (order_id, dealer_id, kind, detail, by_name) values (new.id, new.dealer_id, 'reopened', jsonb_build_object('sale_id', old.sale_id), new.changed_by);
    elsif new.status = 'invoiced' then
      insert into fittings_service_events (order_id, dealer_id, kind, detail, by_name) values (new.id, new.dealer_id, 'invoiced', jsonb_build_object('sale_id', new.sale_id), new.changed_by);
    else
      insert into fittings_service_events (order_id, dealer_id, kind, detail, by_name)
      values (new.id, new.dealer_id, 'status', jsonb_strip_nulls(jsonb_build_object('was', old.status, 'now', new.status, 'waiting_on', nullif(new.waiting_on, ''), 'cancel_why', nullif(new.cancel_why, ''))), new.changed_by);
    end if;
  end if;
  if new.assigned_to is distinct from old.assigned_to then
    insert into fittings_service_events (order_id, dealer_id, kind, detail, by_name) values (new.id, new.dealer_id, 'assigned', jsonb_build_object('was', old.assigned_name, 'now', new.assigned_name), new.changed_by);
  end if;
  if new.approved_at is distinct from old.approved_at or new.approved_cents is distinct from old.approved_cents or new.approved_by <> old.approved_by or new.approved_how <> old.approved_how then
    insert into fittings_service_events (order_id, dealer_id, kind, detail, by_name)
    values (new.id, new.dealer_id, 'approved', jsonb_build_object('cents', new.approved_cents, 'by', new.approved_by, 'how', new.approved_how, 'was_cents', old.approved_cents), new.changed_by);
  end if;
  if new.complaint <> old.complaint then v_fields := array_append(v_fields, 'complaint'); end if;
  if new.cause <> old.cause then v_fields := array_append(v_fields, 'cause'); end if;
  if new.correction <> old.correction then v_fields := array_append(v_fields, 'correction'); end if;
  if new.note <> old.note then v_fields := array_append(v_fields, 'note'); end if;
  if new.promised_on is distinct from old.promised_on then v_fields := array_append(v_fields, 'promised_on'); end if;
  if new.hours_in is distinct from old.hours_in then v_fields := array_append(v_fields, 'hours_in'); end if;
  if new.machine_id is distinct from old.machine_id or new.machine_make <> old.machine_make or new.machine_model <> old.machine_model or new.machine_serial <> old.machine_serial or new.machine_year is distinct from old.machine_year then
    v_fields := array_append(v_fields, 'machine');
  end if;
  if new.status = 'waiting' and old.status = 'waiting' and new.waiting_on <> old.waiting_on then v_fields := array_append(v_fields, 'waiting_on'); end if;
  if array_length(v_fields, 1) > 0 then
    insert into fittings_service_events (order_id, dealer_id, kind, detail, by_name) values (new.id, new.dealer_id, 'changed', jsonb_build_object('fields', to_jsonb(v_fields)), new.changed_by);
  end if;
  return new;
end; $$;
drop trigger if exists fittings_service_order_record on shop.fittings_service_orders;
create trigger fittings_service_order_record after insert or update on shop.fittings_service_orders
  for each row execute function shop.fittings_service_order_record();

-- A line is kept as written. It can be pulled once and removed once; nothing else changes.
create or replace function shop.fittings_service_line_guard()
returns trigger language plpgsql set search_path = shop, public as $$
begin
  if tg_op = 'DELETE' then raise exception 'this record is kept as written'; end if;
  if old.removed_at is not null then raise exception 'this record is kept as written'; end if;
  if (to_jsonb(new) - 'pulled' - 'removed_at' - 'removed_by') <> (to_jsonb(old) - 'pulled' - 'removed_at' - 'removed_by') then raise exception 'this record is kept as written'; end if;
  return new;
end; $$;
drop trigger if exists fittings_service_line_guard on shop.fittings_service_lines;
create trigger fittings_service_line_guard before update or delete on shop.fittings_service_lines
  for each row execute function shop.fittings_service_line_guard();

-- Takes parts off a shop's shelf for a job, or puts them back, on the record.
create or replace function shop.fittings_service_shelf(p_order bigint, p_location uuid, p_product text, p_qty integer, p_take boolean)
returns void language plpgsql set search_path = shop, public as $$
declare
  v_have integer;
begin
  if p_take then
    if exists (select 1 from fittings_pos_oversells o where o.product_id = p_product and o.location_id = p_location and o.settled_at is null) then
      raise exception 'count pending for %', p_product;
    end if;
    select qty into v_have from fittings_onhand where product_id = p_product and location_id = p_location for update;
    v_have := coalesce(v_have, 0);
    if v_have < p_qty then raise exception 'only % of % on this shelf', v_have, p_product; end if;
    perform set_config('shop.move_kind', 'sale', true);
    perform set_config('shop.move_note', left('Work order #' || p_order || ': pulled for the job', 200), true);
    update fittings_onhand set qty = qty - p_qty, updated_at = now() where product_id = p_product and location_id = p_location;
  else
    perform set_config('shop.move_kind', 'return', true);
    perform set_config('shop.move_note', left('Work order #' || p_order || ': put back', 200), true);
    insert into fittings_onhand (product_id, location_id, qty) values (p_product, p_location, p_qty)
    on conflict (product_id, location_id) do update set qty = fittings_onhand.qty + excluded.qty, updated_at = now();
  end if;
  perform set_config('shop.move_kind', '', true);
  perform set_config('shop.move_note', '', true);
end; $$;

-- The functions below run with the owner's rights, so the app can change lines
-- and write the record only through them. Each one checks the dealer itself.

-- Add a line to a job. p_line: {kind, description, product_id, qty, price_cents, taxable, no_charge, pull, tech_id, tech_name}
create or replace function shop.fittings_service_add_line(p_dealer uuid, p_order bigint, p_line jsonb, p_by_name text)
returns jsonb language plpgsql security definer set search_path = shop, public as $$
declare
  o fittings_service_orders%rowtype;
  v_kind text := p_line->>'kind';
  v_qty numeric := (p_line->>'qty')::numeric;
  v_price integer := (p_line->>'price_cents')::integer;
  v_free boolean := coalesce((p_line->>'no_charge')::boolean, false);
  v_desc text := left(btrim(coalesce(p_line->>'description', '')), 300);
  v_pn text := '';
  v_pull boolean := false;
  v_id bigint;
  p fittings_products%rowtype;
begin
  select * into o from fittings_service_orders where id = p_order and dealer_id = p_dealer for update;
  if not found then raise exception 'no such work order'; end if;
  if o.status not in ('estimate', 'open', 'waiting', 'done') then raise exception 'this work order is closed'; end if;
  if v_kind not in ('labor', 'part', 'other') then raise exception 'bad line'; end if;
  if v_qty is null or v_qty <= 0 or v_qty > 9999 then raise exception 'bad amount'; end if;
  if v_price is null or v_price < 0 then raise exception 'bad price'; end if;
  if v_kind = 'part' then
    select * into p from fittings_products where id = p_line->>'product_id';
    if not found then raise exception 'no such part'; end if;
    if v_qty <> trunc(v_qty) then raise exception 'bad amount'; end if;
    v_desc := p.name;
    v_pn := coalesce(p.part_number, '');
    -- A part on an estimate is only a quote. On a job, it is pulled unless told to wait.
    v_pull := o.status <> 'estimate' and coalesce((p_line->>'pull')::boolean, true);
    if v_pull then perform fittings_service_shelf(o.id, o.location_id, p.id, v_qty::integer, true); end if;
  elsif v_desc = '' then
    raise exception 'say what the line is';
  end if;
  insert into fittings_service_lines (order_id, dealer_id, kind, description, product_id, part_number, qty, price_cents, amount_cents, taxable, no_charge, pulled, tech_id, tech_name, added_by)
  values (o.id, p_dealer, v_kind, v_desc, case when v_kind = 'part' then p.id end, v_pn, v_qty, v_price,
    case when v_free then 0 else round(v_qty * v_price)::integer end,
    case when v_kind = 'part' then true else coalesce((p_line->>'taxable')::boolean, false) end, v_free, v_pull,
    case when v_kind = 'labor' then nullif(p_line->>'tech_id', '')::uuid end, case when v_kind = 'labor' then left(coalesce(p_line->>'tech_name', ''), 80) else '' end,
    left(coalesce(p_by_name, ''), 80))
  returning id into v_id;
  insert into fittings_service_events (order_id, dealer_id, kind, detail, by_name)
  values (o.id, p_dealer, 'line_added', jsonb_build_object('line_id', v_id, 'kind', v_kind, 'what', v_desc, 'qty', v_qty, 'price_cents', v_price, 'no_charge', v_free, 'pulled', v_pull), left(coalesce(p_by_name, ''), 80));
  update fittings_service_orders set changed_by = left(coalesce(p_by_name, ''), 80) where id = o.id;
  return jsonb_build_object('line_id', v_id, 'pulled', v_pull);
end; $$;

-- Pull a part that was quoted or waiting, now that it is on the shelf.
create or replace function shop.fittings_service_pull(p_dealer uuid, p_line bigint, p_by_name text)
returns void language plpgsql security definer set search_path = shop, public as $$
declare
  l fittings_service_lines%rowtype;
  o fittings_service_orders%rowtype;
begin
  select * into l from fittings_service_lines where id = p_line and dealer_id = p_dealer for update;
  if not found or l.removed_at is not null or l.kind <> 'part' then raise exception 'no such line'; end if;
  if l.pulled then raise exception 'already pulled'; end if;
  select * into o from fittings_service_orders where id = l.order_id for update;
  if o.status not in ('open', 'waiting', 'done') then raise exception 'open the work order first'; end if;
  perform fittings_service_shelf(o.id, o.location_id, l.product_id, l.qty::integer, true);
  update fittings_service_lines set pulled = true where id = l.id;
  insert into fittings_service_events (order_id, dealer_id, kind, detail, by_name)
  values (o.id, p_dealer, 'pulled', jsonb_build_object('line_id', l.id, 'what', l.description, 'qty', l.qty), left(coalesce(p_by_name, ''), 80));
end; $$;

-- Take a line off a job. A pulled part goes back on the shelf.
create or replace function shop.fittings_service_remove_line(p_dealer uuid, p_line bigint, p_by_name text)
returns void language plpgsql security definer set search_path = shop, public as $$
declare
  l fittings_service_lines%rowtype;
  o fittings_service_orders%rowtype;
begin
  select * into l from fittings_service_lines where id = p_line and dealer_id = p_dealer for update;
  if not found or l.removed_at is not null then raise exception 'no such line'; end if;
  select * into o from fittings_service_orders where id = l.order_id for update;
  if o.status not in ('estimate', 'open', 'waiting', 'done') then raise exception 'this work order is closed'; end if;
  if l.pulled then perform fittings_service_shelf(o.id, o.location_id, l.product_id, l.qty::integer, false); end if;
  update fittings_service_lines set pulled = false, removed_at = now(), removed_by = left(coalesce(p_by_name, ''), 80) where id = l.id;
  insert into fittings_service_events (order_id, dealer_id, kind, detail, by_name)
  values (o.id, p_dealer, 'line_removed', jsonb_build_object('line_id', l.id, 'kind', l.kind, 'what', l.description, 'qty', l.qty, 'put_back', l.pulled), left(coalesce(p_by_name, ''), 80));
  update fittings_service_orders set changed_by = left(coalesce(p_by_name, ''), 80) where id = o.id;
end; $$;

-- Bill a finished job: one counter invoice, paid now or put on the customer's account.
create or replace function shop.fittings_service_invoice(
  p_dealer uuid, p_order bigint, p_taxed boolean, p_exempt_reason text, p_exempt_note text,
  p_payments jsonb, p_terms_default integer, p_day date, p_by uuid, p_by_name text)
returns jsonb language plpgsql security definer set search_path = shop, public, extensions as $$
declare
  o fittings_service_orders%rowtype;
  cust fittings_pos_customers%rowtype;
  pay record;
  v_lines jsonb;
  v_sub integer;
  v_taxable integer;
  v_rate numeric := 0;
  v_tax integer := 0;
  v_total integer;
  v_paid integer := 0;
  v_left integer;
  v_terms integer := 0;
  v_due date;
  v_id bigint;
begin
  select * into o from fittings_service_orders where id = p_order and dealer_id = p_dealer for update;
  if not found then raise exception 'no such work order'; end if;
  if o.kind <> 'customer' then raise exception 'a shop job is not billed'; end if;
  if o.status not in ('open', 'waiting', 'done') then raise exception 'this work order cannot be billed'; end if;
  if exists (select 1 from fittings_service_lines l where l.order_id = o.id and l.removed_at is null and l.kind = 'part' and not l.pulled) then raise exception 'parts not pulled'; end if;

  select coalesce(jsonb_agg(jsonb_build_object('kind', l.kind, 'product_id', l.product_id, 'name', l.description, 'part_number', l.part_number, 'qty', l.qty,
           'price_cents', l.price_cents, 'amount_cents', l.amount_cents, 'taxable', l.taxable, 'no_charge', l.no_charge, 'tech_name', l.tech_name) order by l.id), '[]'::jsonb),
         coalesce(sum(l.amount_cents), 0)::integer, coalesce(sum(l.amount_cents) filter (where l.taxable), 0)::integer
    into v_lines, v_sub, v_taxable
    from fittings_service_lines l where l.order_id = o.id and l.removed_at is null;
  if jsonb_array_length(v_lines) = 0 then raise exception 'nothing to bill'; end if;

  select * into cust from fittings_pos_customers where id = o.customer_id and dealer_id = p_dealer for update;
  if not found then raise exception 'no such customer'; end if;

  if p_taxed then
    v_rate := fittings_tax_rate_on(o.location_id, p_day);
    if v_rate is null then raise exception 'no tax rate'; end if;
    v_tax := round(v_taxable * v_rate)::integer;
  elsif coalesce(p_exempt_reason, '') not in ('farm', 'resale', 'other') then
    raise exception 'say why no tax';
  else
    v_taxable := 0;
  end if;
  v_total := v_sub + v_tax;

  for pay in select x->>'kind' as kind, (x->>'amount_cents')::integer as amount from jsonb_array_elements(coalesce(p_payments, '[]'::jsonb)) x loop
    if pay.kind not in ('cash', 'check', 'card', 'other') or pay.amount is null or pay.amount < 1 then raise exception 'bad payment'; end if;
    v_paid := v_paid + pay.amount;
  end loop;
  if v_paid > v_total then raise exception 'paid too much'; end if;
  v_left := v_total - v_paid;
  if v_left > 0 then
    if not cust.on_account then raise exception 'no account'; end if;
    if cust.credit_limit_cents is not null and fittings_pos_owed(cust.id) + v_left > cust.credit_limit_cents then raise exception 'over limit'; end if;
    v_terms := coalesce(cust.terms_days, greatest(coalesce(p_terms_default, 0), 0));
    v_due := p_day + v_terms;
  end if;

  insert into fittings_pos_sales (dealer_id, location_id, customer_id, customer_name, lines, subtotal_cents, taxed, tax_rate, tax_cents, total_cents, taxable_cents,
      exempt_reason, exempt_note, terms_days, due_on, sold_on, rung_by, rung_by_name, note, work_order_id)
    values (p_dealer, o.location_id, cust.id, cust.name, v_lines, v_sub, p_taxed, v_rate, v_tax, v_total, v_taxable,
      case when p_taxed then '' else p_exempt_reason end, case when p_taxed then '' else left(coalesce(p_exempt_note, ''), 200) end,
      v_terms, v_due, p_day, p_by, left(coalesce(p_by_name, ''), 80), left('Work order #' || o.id, 200), o.id)
    returning id into v_id;
  insert into fittings_pos_payments (dealer_id, sale_id, kind, amount_cents, ref, taken_by, taken_by_name)
    select p_dealer, v_id, x->>'kind', (x->>'amount_cents')::integer, left(coalesce(x->>'ref', ''), 60), p_by, left(coalesce(p_by_name, ''), 80)
    from jsonb_array_elements(coalesce(p_payments, '[]'::jsonb)) x;
  update fittings_service_orders set status = 'invoiced', sale_id = v_id, changed_by = left(coalesce(p_by_name, ''), 80) where id = o.id;
  return jsonb_build_object('id', v_id, 'subtotal_cents', v_sub, 'taxable_cents', v_taxable, 'tax_cents', v_tax, 'tax_rate', v_rate, 'total_cents', v_total, 'paid_cents', v_paid, 'owed_cents', v_left, 'due_on', v_due);
end; $$;

-- Voiding a job's invoice reopens the job as done, ready to fix and bill again.
create or replace function shop.fittings_service_sale_voided()
returns trigger language plpgsql security definer set search_path = shop, public as $$
begin
  if new.voided_at is not null and old.voided_at is null and new.work_order_id is not null then
    update fittings_service_orders set status = 'done', sale_id = null, changed_by = new.voided_by where id = new.work_order_id and sale_id = new.id;
  end if;
  return new;
end; $$;
drop trigger if exists fittings_service_sale_voided on shop.fittings_pos_sales;
create trigger fittings_service_sale_voided after update of voided_at on shop.fittings_pos_sales
  for each row execute function shop.fittings_service_sale_voided();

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

alter table shop.fittings_service_orders enable row level security;
alter table shop.fittings_service_lines enable row level security;
alter table shop.fittings_service_events enable row level security;
revoke all on shop.fittings_service_orders, shop.fittings_service_lines, shop.fittings_service_events from anon, authenticated;
grant select, insert, update on shop.fittings_service_orders to service_role;
grant select on shop.fittings_service_lines, shop.fittings_service_events to service_role;
revoke all on function shop.fittings_service_order_guard() from public, anon, authenticated;
revoke all on function shop.fittings_service_order_record() from public, anon, authenticated;
revoke all on function shop.fittings_service_line_guard() from public, anon, authenticated;
revoke all on function shop.fittings_service_sale_voided() from public, anon, authenticated;
revoke all on function shop.fittings_service_shelf(bigint, uuid, text, integer, boolean) from public, anon, authenticated, service_role;
revoke all on function shop.fittings_service_add_line(uuid, bigint, jsonb, text) from public, anon, authenticated;
revoke all on function shop.fittings_service_pull(uuid, bigint, text) from public, anon, authenticated;
revoke all on function shop.fittings_service_remove_line(uuid, bigint, text) from public, anon, authenticated;
revoke all on function shop.fittings_service_invoice(uuid, bigint, boolean, text, text, jsonb, integer, date, uuid, text) from public, anon, authenticated;
revoke all on function shop.fittings_pos_void(uuid, bigint, text, uuid, text) from public, anon, authenticated;
grant execute on function shop.fittings_service_add_line(uuid, bigint, jsonb, text) to service_role;
grant execute on function shop.fittings_service_pull(uuid, bigint, text) to service_role;
grant execute on function shop.fittings_service_remove_line(uuid, bigint, text) to service_role;
grant execute on function shop.fittings_service_invoice(uuid, bigint, boolean, text, text, jsonb, integer, date, uuid, text) to service_role;
grant execute on function shop.fittings_pos_void(uuid, bigint, text, uuid, text) to service_role;

notify pgrst, 'reload schema';
