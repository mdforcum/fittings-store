-- ---------------------------------------------------------------------------
-- Service requests: a person with a machine that needs work asks a shop for
-- help, on Backroad Iron or on a dealer's own site.
--
--   fittings_service_shops           each shop's own switches: take requests on its
--                                    own site, take them on Backroad Iron, what it
--                                    works on, and whether it has a service truck
--   fittings_service_requests        one request, kept as it was sent
--   fittings_service_request_events  what happened to it, written by the database
--   fittings_service_shops_near()    the shops a person may pick from, closest first
--
-- Backroad Iron suggests shops by distance; the person picks one. Their
-- details go to that shop and to nobody else. The shop writes the request up
-- as an estimate (which makes the customer in its own records) or passes on
-- it with a reason. A test shop is never offered to the public; it can only
-- send itself practice requests.
--
-- Photos are kept in the private file store, never the public one.
--
-- Needs add-service.sql, add-test-shops.sql and add-zip-miles.sql. Safe to run
-- more than once.
-- ---------------------------------------------------------------------------

create table if not exists shop.fittings_service_shops (
  location_id uuid primary key references shop.fittings_locations(id) on delete cascade,
  dealer_id uuid not null references shop.fittings_dealers(id) on delete restrict,
  -- Offered to people asking for service on the dealer's own site.
  on_dealer_site boolean not null default false,
  -- Offered to people asking for service on Backroad Iron.
  on_backroad boolean not null default false,
  -- In the shop's own words: "Tractors, combines, diesel engines, hydraulics".
  works_on text not null default '' check (length(works_on) <= 300),
  -- Has a service truck that goes out to a machine.
  truck boolean not null default false,
  -- How far the truck goes. Null with a truck: no limit written down.
  truck_miles integer check (truck_miles between 1 and 500),
  changed_by text not null default '',
  updated_at timestamptz not null default now(),
  check (truck or truck_miles is null)
);

create or replace function shop.fittings_service_shop_guard()
returns trigger language plpgsql set search_path = shop, public as $$
begin
  if not exists (select 1 from fittings_locations l where l.id = new.location_id and l.dealer_id = new.dealer_id and l.kind = 'store') then raise exception 'not your shop'; end if;
  if tg_op = 'UPDATE' and new.dealer_id <> old.dealer_id then raise exception 'not your shop'; end if;
  new.updated_at := now();
  return new;
end; $$;
drop trigger if exists fittings_service_shop_guard on shop.fittings_service_shops;
create trigger fittings_service_shop_guard before insert or update on shop.fittings_service_shops
  for each row execute function shop.fittings_service_shop_guard();

create table if not exists shop.fittings_service_requests (
  id bigint generated always as identity primary key,
  dealer_id uuid not null references shop.fittings_dealers(id) on delete restrict,
  location_id uuid not null references shop.fittings_locations(id) on delete restrict,
  -- Where it was sent from: Backroad Iron, the dealer's own site, or a test shop's own practice button.
  via text not null check (via in ('backroad', 'dealer', 'practice')),
  name text not null check (length(btrim(name)) between 1 and 120),
  phone text not null default '',
  email text not null default '',
  zip text not null check (zip ~ '^\d{5}$'),
  machine_make text not null default '',
  machine_model text not null default '',
  machine_year integer check (machine_year between 1900 and 2100),
  machine_hours numeric(9,1) check (machine_hours >= 0),
  problem text not null check (length(btrim(problem)) between 1 and 2000),
  -- 'down': the machine is down and work is stopped. 'soon': this week. 'routine': whenever it fits.
  urgency text not null default 'soon' check (urgency in ('down', 'soon', 'routine')),
  -- False: the machine can't be brought in; someone has to come out to it.
  can_move boolean not null default true,
  -- Paths in the private file store.
  photos text[] not null default '{}' check (cardinality(photos) <= 4),
  -- Straight-line miles from the person's ZIP code to the shop, when both are known.
  miles numeric(6,1),
  -- The shops the person was shown, in the order shown: [{location_id, dealer, miles, reaches}].
  suggested jsonb not null default '[]',
  -- The words the person was shown about who gets their details, as they stood when it was sent.
  consent text not null check (length(btrim(consent)) > 0),
  status text not null default 'new' check (status in ('new', 'started', 'passed')),
  -- Set when the shop writes it up: the estimate, and the customer in the shop's own records.
  order_id bigint references shop.fittings_service_orders(id) on delete restrict,
  customer_id uuid references shop.fittings_pos_customers(id) on delete set null,
  pass_why text not null default '',
  handled_by text not null default '',
  handled_at timestamptz,
  created_at timestamptz not null default now(),
  check (phone <> '' or email <> ''),
  check ((status = 'started') = (order_id is not null)),
  check (status <> 'passed' or length(btrim(pass_why)) > 0)
);
create index if not exists fittings_service_requests_dealer on shop.fittings_service_requests(dealer_id, status, id desc);
create index if not exists fittings_service_requests_recent on shop.fittings_service_requests(created_at desc);

create table if not exists shop.fittings_service_request_events (
  id bigint generated always as identity primary key,
  request_id bigint not null references shop.fittings_service_requests(id) on delete restrict,
  dealer_id uuid not null references shop.fittings_dealers(id) on delete restrict,
  kind text not null check (kind in ('received', 'started', 'passed')),
  detail jsonb not null default '{}',
  by_name text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists fittings_service_request_events_request on shop.fittings_service_request_events(request_id, id);
drop trigger if exists fittings_service_request_events_frozen on shop.fittings_service_request_events;
create trigger fittings_service_request_events_frozen before update or delete on shop.fittings_service_request_events
  for each row execute function shop.fittings_frozen();

-- The rules a request always follows.
create or replace function shop.fittings_service_request_guard()
returns trigger language plpgsql set search_path = shop, public as $$
declare
  v_test boolean;
  v_recent integer;
begin
  if tg_op = 'DELETE' then raise exception 'this record is kept as written'; end if;
  if tg_op = 'INSERT' then
    if not exists (select 1 from fittings_locations l where l.id = new.location_id and l.dealer_id = new.dealer_id and l.kind = 'store' and l.active) then raise exception 'not your shop'; end if;
    if new.status <> 'new' then raise exception 'a request starts as new'; end if;
    v_test := fittings_is_test_dealer(new.dealer_id);
    if new.via = 'practice' then
      if not v_test then raise exception 'practice requests are for test shops'; end if;
    else
      if v_test then raise exception 'a test shop takes no real requests'; end if;
      if not exists (select 1 from fittings_service_shops s where s.location_id = new.location_id
                      and case new.via when 'backroad' then s.on_backroad else s.on_dealer_site end) then
        raise exception 'shop not taking requests';
      end if;
      -- One person can't flood the shops: five requests a day from one phone or one email.
      select count(*) into v_recent from fittings_service_requests r
       where r.created_at > now() - interval '24 hours' and r.via <> 'practice'
         and ((new.phone <> '' and regexp_replace(r.phone, '\D', '', 'g') = regexp_replace(new.phone, '\D', '', 'g'))
           or (new.email <> '' and lower(r.email) = lower(new.email)));
      if v_recent >= 5 then raise exception 'too many requests'; end if;
      -- And a shop can't be buried: twenty requests to one shop in an hour is a flood, not customers.
      select count(*) into v_recent from fittings_service_requests r
       where r.location_id = new.location_id and r.created_at > now() - interval '1 hour' and r.via <> 'practice';
      if v_recent >= 20 then raise exception 'shop has too many requests'; end if;
    end if;
    new.order_id := null;
    new.customer_id := null;
    new.pass_why := '';
    new.handled_by := '';
    new.handled_at := null;
    new.created_at := now();
    return new;
  end if;
  -- After it is sent, the request is kept as sent. The shop answers it once.
  if (to_jsonb(new) - 'status' - 'order_id' - 'customer_id' - 'pass_why' - 'handled_by' - 'handled_at')
     <> (to_jsonb(old) - 'status' - 'order_id' - 'customer_id' - 'pass_why' - 'handled_by' - 'handled_at') then
    raise exception 'this record is kept as written';
  end if;
  if old.status <> 'new' then raise exception 'already answered'; end if;
  if new.status = 'new' then raise exception 'this record is kept as written'; end if;
  if new.status = 'started' and not exists (select 1 from fittings_service_orders o where o.id = new.order_id and o.dealer_id = new.dealer_id) then
    raise exception 'no such work order';
  end if;
  if new.customer_id is not null and not exists (select 1 from fittings_pos_customers c where c.id = new.customer_id and c.dealer_id = new.dealer_id) then
    raise exception 'not your customer';
  end if;
  if new.status = 'passed' then new.order_id := null; new.customer_id := null; else new.pass_why := ''; end if;
  new.handled_at := now();
  return new;
end; $$;
drop trigger if exists fittings_service_request_guard on shop.fittings_service_requests;
create trigger fittings_service_request_guard before insert or update or delete on shop.fittings_service_requests
  for each row execute function shop.fittings_service_request_guard();

-- The record of what happened to a request, written by the database itself.
create or replace function shop.fittings_service_request_record()
returns trigger language plpgsql security definer set search_path = shop, public as $$
begin
  if tg_op = 'INSERT' then
    insert into fittings_service_request_events (request_id, dealer_id, kind, detail)
    values (new.id, new.dealer_id, 'received', jsonb_build_object('via', new.via, 'zip', new.zip, 'miles', new.miles, 'urgency', new.urgency, 'can_move', new.can_move, 'shown', jsonb_array_length(new.suggested)));
  elsif new.status = 'started' then
    insert into fittings_service_request_events (request_id, dealer_id, kind, detail, by_name)
    values (new.id, new.dealer_id, 'started', jsonb_build_object('order_id', new.order_id), new.handled_by);
  else
    insert into fittings_service_request_events (request_id, dealer_id, kind, detail, by_name)
    values (new.id, new.dealer_id, 'passed', jsonb_build_object('why', new.pass_why), new.handled_by);
  end if;
  return new;
end; $$;
drop trigger if exists fittings_service_request_record on shop.fittings_service_requests;
create trigger fittings_service_request_record after insert or update on shop.fittings_service_requests
  for each row execute function shop.fittings_service_request_record();

-- The shops a person may pick from, closest first. 'backroad': every dealer's
-- shops that take Backroad Iron requests. 'dealer': that dealer's own shops
-- that take requests on its own site. Never a test shop, never a closed one.
-- miles is null when a ZIP code isn't in the table of ZIP centers; the order
-- then falls back to the same mail region.
create or replace function shop.fittings_service_shops_near(p_zip text, p_channel text, p_dealer uuid default null)
returns table (
  location_id uuid, dealer_id uuid, dealer_name text, shop_name text, city text, state text, phone text,
  works_on text, truck boolean, truck_miles integer, miles numeric
) language sql stable set search_path = shop, public, extensions as $$
  select l.id, d.id, d.name, l.name, l.city, l.state, l.phone, s.works_on, s.truck, s.truck_miles, fittings_miles(l.zip, p_zip)
    from fittings_service_shops s
    join fittings_locations l on l.id = s.location_id and l.kind = 'store' and l.active
    join fittings_dealers d on d.id = l.dealer_id
   where not d.is_test
     and ((p_channel = 'backroad' and s.on_backroad)
       or (p_channel = 'dealer' and p_dealer is not null and l.dealer_id = p_dealer and s.on_dealer_site))
   order by fittings_nearness(l.id, p_zip, null) desc, d.name, l.name
   limit 25;
$$;

alter table shop.fittings_service_shops enable row level security;
alter table shop.fittings_service_requests enable row level security;
alter table shop.fittings_service_request_events enable row level security;
revoke all on shop.fittings_service_shops, shop.fittings_service_requests, shop.fittings_service_request_events from anon, authenticated;
grant select, insert, update on shop.fittings_service_shops to service_role;
grant select, insert, update on shop.fittings_service_requests to service_role;
grant select on shop.fittings_service_request_events to service_role;
revoke all on function shop.fittings_service_shop_guard() from public, anon, authenticated;
revoke all on function shop.fittings_service_request_guard() from public, anon, authenticated;
revoke all on function shop.fittings_service_request_record() from public, anon, authenticated;
revoke all on function shop.fittings_service_shops_near(text, text, uuid) from public, anon, authenticated;
grant execute on function shop.fittings_service_shops_near(text, text, uuid) to service_role;

notify pgrst, 'reload schema';
