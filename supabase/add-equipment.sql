-- Equipment inventory: the machines a dealer has for sale.
--
-- Every unit lives in the dealer's own records. Two switches on each unit say
-- where the public may see it: on the dealer's own site, on Backroad Iron,
-- both, or neither. Nothing shows anywhere until the dealer turns a switch on.
--
--   fittings_equipment          one row per unit: what it is, its serial number,
--                               hours, condition, asking price, photos, where it
--                               stands (in stock, on hold, sold, removed), the
--                               two switches, and who bought it.
--   fittings_equipment_events   what happened to each unit, kept as written:
--                               added, price changed, put on hold, sold, shown
--                               or hidden, serial number changed. The database
--                               writes these itself on every change, so the app
--                               can't skip one or write a false one.
--
-- What the public can see comes only from fittings_equipment_listed(): units in
-- stock or on hold whose switch for that place is on. It never returns a serial
-- number, who a unit is held for, who bought it, or anything from a test shop.
--
-- A unit is never deleted. One entered by mistake, traded away or scrapped is
-- marked removed, with the reason. A sold unit is kept as it was sold; if the
-- sale falls through, fittings_equipment_unsell() puts it back in stock.
-- Selling to a customer on file adds the machine to that customer's record.
--
-- Needs add-pos-customer-records.sql and add-test-shops.sql. Safe to run more than once.

create table if not exists shop.fittings_equipment (
  id uuid primary key default gen_random_uuid(),
  dealer_id uuid not null references shop.fittings_dealers(id) on delete restrict,
  -- Which lot it sits on (optional).
  location_id uuid references shop.fittings_locations(id) on delete set null,
  -- The dealer's own number for the unit.
  stock_number text not null default '',
  make text not null default '',
  model text not null check (length(btrim(model)) between 1 and 120),
  year integer check (year between 1900 and 2100),
  serial text not null default '',
  hours numeric(9,1) check (hours >= 0),
  condition text not null default 'used' check (condition in ('new', 'used', 'rebuilt', 'parts')),
  -- No price means "call for price".
  price_cents integer check (price_cents >= 0),
  description text not null default '',
  photos text[] not null default '{}' check (coalesce(array_length(photos, 1), 0) <= 24),
  status text not null default 'in_stock' check (status in ('in_stock', 'on_hold', 'sold', 'removed')),
  held_for text not null default '',
  show_dealer_site boolean not null default false,
  show_backroad boolean not null default false,
  sold_to uuid references shop.fittings_pos_customers(id) on delete set null,
  sold_on date,
  sold_price_cents integer check (sold_price_cents >= 0),
  removed_why text not null default '',
  -- Who made the latest change. The record of changes takes its name from here.
  changed_by text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((status = 'sold') = (sold_on is not null)),
  check (status = 'sold' or (sold_to is null and sold_price_cents is null)),
  check (status <> 'removed' or length(btrim(removed_why)) > 0)
);
create index if not exists fittings_equipment_dealer on shop.fittings_equipment(dealer_id, status);
-- One unit on the lot per serial number. A sold one can come back in on trade later.
create unique index if not exists fittings_equipment_serial on shop.fittings_equipment(dealer_id, lower(serial))
  where serial <> '' and status in ('in_stock', 'on_hold');

create table if not exists shop.fittings_equipment_events (
  id bigint generated always as identity primary key,
  equipment_id uuid not null references shop.fittings_equipment(id) on delete restrict,
  dealer_id uuid not null references shop.fittings_dealers(id) on delete restrict,
  kind text not null check (kind in ('added', 'changed', 'price', 'status', 'shown', 'serial')),
  detail jsonb not null default '{}',
  by_name text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists fittings_equipment_events_unit on shop.fittings_equipment_events(equipment_id, id desc);
drop trigger if exists fittings_equipment_events_frozen on shop.fittings_equipment_events;
create trigger fittings_equipment_events_frozen before update or delete on shop.fittings_equipment_events
  for each row execute function shop.fittings_frozen();

-- A machine on a customer's record can point back at the unit they bought here.
alter table shop.fittings_pos_customer_machines
  add column if not exists equipment_id uuid references shop.fittings_equipment(id) on delete set null;
create index if not exists fittings_pos_customer_machines_equipment on shop.fittings_pos_customer_machines(equipment_id) where equipment_id is not null;

-- The rules a unit always follows.
create or replace function shop.fittings_equipment_guard()
returns trigger language plpgsql set search_path = shop, public as $$
begin
  if tg_op = 'UPDATE' then
    if new.dealer_id <> old.dealer_id then raise exception 'a unit stays with its dealer'; end if;
    if old.status = 'sold' and new.status = 'sold' then raise exception 'a sold unit is kept as it was sold'; end if;
    new.created_at := old.created_at;
  end if;
  if new.location_id is not null and not exists (select 1 from fittings_locations l where l.id = new.location_id and l.dealer_id = new.dealer_id) then
    raise exception 'not your location';
  end if;
  if new.sold_to is not null and not exists (select 1 from fittings_pos_customers c where c.id = new.sold_to and c.dealer_id = new.dealer_id) then
    raise exception 'not your customer';
  end if;
  if new.status <> 'on_hold' then new.held_for := ''; end if;
  if new.status <> 'removed' then new.removed_why := ''; end if;
  new.updated_at := now();
  return new;
end; $$;
drop trigger if exists fittings_equipment_guard on shop.fittings_equipment;
create trigger fittings_equipment_guard before insert or update on shop.fittings_equipment
  for each row execute function shop.fittings_equipment_guard();

-- The record of changes, written by the database itself.
create or replace function shop.fittings_equipment_record()
returns trigger language plpgsql security definer set search_path = shop, public as $$
declare
  v_fields text[] := '{}';
begin
  if tg_op = 'INSERT' then
    insert into fittings_equipment_events (equipment_id, dealer_id, kind, detail, by_name)
    values (new.id, new.dealer_id, 'added', jsonb_build_object('make', new.make, 'model', new.model, 'year', new.year, 'serial', new.serial, 'price_cents', new.price_cents, 'status', new.status), new.changed_by);
    if new.show_dealer_site or new.show_backroad then
      insert into fittings_equipment_events (equipment_id, dealer_id, kind, detail, by_name)
      values (new.id, new.dealer_id, 'shown', jsonb_build_object('dealer_site', new.show_dealer_site, 'backroad', new.show_backroad, 'was_dealer_site', false, 'was_backroad', false), new.changed_by);
    end if;
    return new;
  end if;

  if new.price_cents is distinct from old.price_cents then
    insert into fittings_equipment_events (equipment_id, dealer_id, kind, detail, by_name)
    values (new.id, new.dealer_id, 'price', jsonb_build_object('was', old.price_cents, 'now', new.price_cents), new.changed_by);
  end if;
  if new.status <> old.status then
    insert into fittings_equipment_events (equipment_id, dealer_id, kind, detail, by_name)
    values (new.id, new.dealer_id, 'status', jsonb_strip_nulls(jsonb_build_object(
      'was', old.status, 'now', new.status, 'held_for', nullif(new.held_for, ''), 'removed_why', nullif(new.removed_why, ''),
      'sold_to', coalesce(new.sold_to, old.sold_to), 'sold_on', coalesce(new.sold_on, old.sold_on), 'sold_price_cents', coalesce(new.sold_price_cents, old.sold_price_cents))), new.changed_by);
  end if;
  if new.show_dealer_site <> old.show_dealer_site or new.show_backroad <> old.show_backroad then
    insert into fittings_equipment_events (equipment_id, dealer_id, kind, detail, by_name)
    values (new.id, new.dealer_id, 'shown', jsonb_build_object('dealer_site', new.show_dealer_site, 'backroad', new.show_backroad, 'was_dealer_site', old.show_dealer_site, 'was_backroad', old.show_backroad), new.changed_by);
  end if;
  if new.serial <> old.serial then
    insert into fittings_equipment_events (equipment_id, dealer_id, kind, detail, by_name)
    values (new.id, new.dealer_id, 'serial', jsonb_build_object('was', old.serial, 'now', new.serial), new.changed_by);
  end if;
  if new.make <> old.make then v_fields := array_append(v_fields, 'make'); end if;
  if new.model <> old.model then v_fields := array_append(v_fields, 'model'); end if;
  if new.year is distinct from old.year then v_fields := array_append(v_fields, 'year'); end if;
  if new.hours is distinct from old.hours then v_fields := array_append(v_fields, 'hours'); end if;
  if new.condition <> old.condition then v_fields := array_append(v_fields, 'condition'); end if;
  if new.stock_number <> old.stock_number then v_fields := array_append(v_fields, 'stock_number'); end if;
  if new.description <> old.description then v_fields := array_append(v_fields, 'description'); end if;
  if new.location_id is distinct from old.location_id then v_fields := array_append(v_fields, 'location'); end if;
  if new.photos <> old.photos then v_fields := array_append(v_fields, 'photos'); end if;
  if new.status = 'on_hold' and old.status = 'on_hold' and new.held_for <> old.held_for then v_fields := array_append(v_fields, 'held_for'); end if;
  if array_length(v_fields, 1) > 0 then
    insert into fittings_equipment_events (equipment_id, dealer_id, kind, detail, by_name)
    values (new.id, new.dealer_id, 'changed', jsonb_build_object('fields', to_jsonb(v_fields)), new.changed_by);
  end if;
  return new;
end; $$;
drop trigger if exists fittings_equipment_record on shop.fittings_equipment;
create trigger fittings_equipment_record after insert or update on shop.fittings_equipment
  for each row execute function shop.fittings_equipment_record();

-- Mark a unit sold. With a customer on file, the machine goes on that customer's record.
create or replace function shop.fittings_equipment_sell(p_dealer uuid, p_id uuid, p_customer uuid, p_price_cents integer, p_on date, p_by text)
returns jsonb language plpgsql set search_path = shop, public as $$
declare
  u fittings_equipment%rowtype;
  v_machine uuid;
begin
  select * into u from fittings_equipment where id = p_id and dealer_id = p_dealer for update;
  if not found then raise exception 'not your unit'; end if;
  if u.status not in ('in_stock', 'on_hold') then raise exception 'this unit is not for sale'; end if;
  if p_on is null then raise exception 'say what day it sold'; end if;
  if p_price_cents is not null and p_price_cents < 0 then raise exception 'the price cannot be below zero'; end if;

  update fittings_equipment
     set status = 'sold', sold_to = p_customer, sold_on = p_on, sold_price_cents = p_price_cents, changed_by = coalesce(p_by, '')
   where id = p_id;

  if p_customer is not null then
    select id into v_machine from fittings_pos_customer_machines where equipment_id = p_id and customer_id = p_customer;
    if v_machine is null then
      insert into fittings_pos_customer_machines (dealer_id, customer_id, make, model, year, serial, hours, hours_on, note, equipment_id)
      values (p_dealer, p_customer, u.make, u.model, u.year, u.serial, u.hours, case when u.hours is null then null else p_on end, 'Bought here', p_id)
      returning id into v_machine;
    else
      update fittings_pos_customer_machines set active = true, updated_at = now() where id = v_machine;
    end if;
  end if;
  return jsonb_build_object('id', p_id, 'machine_id', v_machine);
end; $$;

-- The sale fell through, or it was marked sold by mistake: back in stock.
create or replace function shop.fittings_equipment_unsell(p_dealer uuid, p_id uuid, p_by text)
returns jsonb language plpgsql set search_path = shop, public as $$
declare
  u fittings_equipment%rowtype;
begin
  select * into u from fittings_equipment where id = p_id and dealer_id = p_dealer for update;
  if not found then raise exception 'not your unit'; end if;
  if u.status <> 'sold' then raise exception 'this unit is not marked sold'; end if;
  -- Another unit with this serial number may have come in since.
  if u.serial <> '' and exists (select 1 from fittings_equipment o where o.dealer_id = p_dealer and o.id <> p_id and lower(o.serial) = lower(u.serial) and o.status in ('in_stock', 'on_hold')) then
    raise exception 'another unit on the lot has this serial number';
  end if;
  update fittings_equipment set status = 'in_stock', sold_to = null, sold_on = null, sold_price_cents = null, changed_by = coalesce(p_by, '') where id = p_id;
  update fittings_pos_customer_machines set active = false, updated_at = now() where equipment_id = p_id and active;
  return jsonb_build_object('id', p_id);
end; $$;

-- What the public may see, for one place: 'dealer' (that dealer's own site) or
-- 'backroad' (Backroad Iron; every dealer, or just one).
create or replace function shop.fittings_equipment_listed(p_channel text, p_dealer uuid default null)
returns table (
  id uuid, dealer_id uuid, dealer_name text, city text, state text, stock_number text, make text, model text, year integer,
  hours numeric, condition text, price_cents integer, description text, photos text[], status text, updated_at timestamptz
) language sql stable security definer set search_path = shop, public as $$
  select e.id, e.dealer_id, d.name, coalesce(l.city, ''), coalesce(l.state, ''), e.stock_number, e.make, e.model, e.year,
         e.hours, e.condition, e.price_cents, e.description, e.photos, e.status, e.updated_at
    from fittings_equipment e
    join fittings_dealers d on d.id = e.dealer_id
    left join lateral (
      select x.city, x.state from fittings_locations x
       where x.dealer_id = e.dealer_id and x.active and (e.location_id is null or x.id = e.location_id)
       order by (x.id = e.location_id) desc, x.sort, x.name limit 1
    ) l on true
   where e.status in ('in_stock', 'on_hold')
     and not d.is_test
     and ((p_channel = 'dealer' and p_dealer is not null and e.dealer_id = p_dealer and e.show_dealer_site)
       or (p_channel = 'backroad' and e.show_backroad and (p_dealer is null or e.dealer_id = p_dealer)))
   order by e.updated_at desc, e.id;
$$;

alter table shop.fittings_equipment enable row level security;
alter table shop.fittings_equipment_events enable row level security;
revoke all on shop.fittings_equipment, shop.fittings_equipment_events from anon, authenticated;
grant select, insert, update on shop.fittings_equipment to service_role;
grant select on shop.fittings_equipment_events to service_role;
revoke all on function shop.fittings_equipment_guard() from public, anon, authenticated;
revoke all on function shop.fittings_equipment_record() from public, anon, authenticated;
revoke all on function shop.fittings_equipment_sell(uuid, uuid, uuid, integer, date, text) from public, anon, authenticated;
revoke all on function shop.fittings_equipment_unsell(uuid, uuid, text) from public, anon, authenticated;
grant execute on function shop.fittings_equipment_sell(uuid, uuid, uuid, integer, date, text) to service_role;
grant execute on function shop.fittings_equipment_unsell(uuid, uuid, text) to service_role;
revoke all on function shop.fittings_equipment_listed(text, uuid) from public;
grant execute on function shop.fittings_equipment_listed(text, uuid) to anon, authenticated, service_role;

notify pgrst, 'reload schema';
