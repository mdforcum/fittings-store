-- ---------------------------------------------------------------------------
-- The tech's time clock on a work order.
--
-- A tech clocks on a job and off it. The database's clock is the only clock:
-- the times are now() when the punch is written, never a time sent by a
-- phone. Clocked time is turned into labor lines on the job when someone
-- adds it, rounded as the shop's Service settings say.
--
--   fittings_service_clock          one stretch of work on one job by one person
--   fittings_service_clock_events   every punch and every fix, kept as written
--   fittings_service_clock_on()     clock on a job (one open stretch per person)
--   fittings_service_clock_off()    clock off
--   fittings_service_clock_fix()    a manager corrects a stretch, with a reason
--   fittings_service_clock_bill()   clocked time on a job becomes labor lines
--
-- Needs add-service.sql. Safe to run more than once.
-- ---------------------------------------------------------------------------

create table if not exists shop.fittings_service_clock (
  id bigint generated always as identity primary key,
  dealer_id uuid not null references shop.fittings_dealers(id) on delete restrict,
  order_id bigint not null references shop.fittings_service_orders(id) on delete restrict,
  user_id uuid not null,
  user_name text not null default '',
  started_at timestamptz not null default now(),
  stopped_at timestamptz,
  -- The labor line this time was added to the job as. Null until then.
  line_id bigint references shop.fittings_service_lines(id) on delete restrict,
  note text not null default '' check (length(note) <= 300),
  check (stopped_at is null or stopped_at >= started_at),
  check (line_id is null or stopped_at is not null)
);
-- One person is on one job at a time.
create unique index if not exists fittings_service_clock_one_open on shop.fittings_service_clock(dealer_id, user_id) where stopped_at is null;
create index if not exists fittings_service_clock_order on shop.fittings_service_clock(order_id, id);

create table if not exists shop.fittings_service_clock_events (
  id bigint generated always as identity primary key,
  clock_id bigint not null references shop.fittings_service_clock(id) on delete restrict,
  dealer_id uuid not null references shop.fittings_dealers(id) on delete restrict,
  kind text not null check (kind in ('on', 'off', 'fixed', 'billed')),
  detail jsonb not null default '{}',
  by_name text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists fittings_service_clock_events_clock on shop.fittings_service_clock_events(clock_id, id);
drop trigger if exists fittings_service_clock_events_frozen on shop.fittings_service_clock_events;
create trigger fittings_service_clock_events_frozen before update or delete on shop.fittings_service_clock_events
  for each row execute function shop.fittings_frozen();

-- A stretch is changed only through the functions below, and never once it is on the bill.
create or replace function shop.fittings_service_clock_guard()
returns trigger language plpgsql set search_path = shop, public as $$
begin
  if tg_op = 'DELETE' then raise exception 'this record is kept as written'; end if;
  if tg_op = 'UPDATE' then
    -- Billed time is kept as billed. The one way back: its labor line is taken off the job, which frees the time again.
    if old.line_id is not null and not (new.line_id is null and coalesce(current_setting('shop.clock_release', true), '') = 'on'
        and to_jsonb(new) - 'line_id' = to_jsonb(old) - 'line_id') then
      raise exception 'already on the bill';
    end if;
    if new.dealer_id <> old.dealer_id or new.order_id <> old.order_id or new.user_id <> old.user_id then raise exception 'this record is kept as written'; end if;
  end if;
  return new;
end; $$;
drop trigger if exists fittings_service_clock_guard on shop.fittings_service_clock;
create trigger fittings_service_clock_guard before update or delete on shop.fittings_service_clock
  for each row execute function shop.fittings_service_clock_guard();

-- Taking a clocked-time labor line off the job frees that time to be fixed and added again.
create or replace function shop.fittings_service_clock_line_removed()
returns trigger language plpgsql security definer set search_path = shop, public as $$
begin
  if new.removed_at is not null and old.removed_at is null then
    perform set_config('shop.clock_release', 'on', true);
    update fittings_service_clock set line_id = null where line_id = new.id;
    perform set_config('shop.clock_release', '', true);
  end if;
  return new;
end; $$;
drop trigger if exists fittings_service_clock_line_removed on shop.fittings_service_lines;
create trigger fittings_service_clock_line_removed after update of removed_at on shop.fittings_service_lines
  for each row execute function shop.fittings_service_clock_line_removed();

-- Clock on a job. The job has to be one being worked: open, waiting or done.
create or replace function shop.fittings_service_clock_on(p_dealer uuid, p_order bigint, p_user uuid, p_user_name text)
returns bigint language plpgsql security definer set search_path = shop, public as $$
declare
  o fittings_service_orders%rowtype;
  v_id bigint;
begin
  select * into o from fittings_service_orders where id = p_order and dealer_id = p_dealer;
  if not found then raise exception 'no such work order'; end if;
  if o.status not in ('open', 'waiting', 'done') then raise exception 'open the work order first'; end if;
  if not exists (select 1 from fittings_dealer_users u where u.id = p_user and u.dealer_id = p_dealer and not u.disabled) then raise exception 'not on your team'; end if;
  if exists (select 1 from fittings_service_clock c where c.dealer_id = p_dealer and c.user_id = p_user and c.stopped_at is null) then raise exception 'already on the clock'; end if;
  insert into fittings_service_clock (dealer_id, order_id, user_id, user_name) values (p_dealer, o.id, p_user, left(coalesce(p_user_name, ''), 80)) returning id into v_id;
  insert into fittings_service_clock_events (clock_id, dealer_id, kind, detail, by_name) values (v_id, p_dealer, 'on', jsonb_build_object('order_id', o.id), left(coalesce(p_user_name, ''), 80));
  return v_id;
end; $$;

-- Clock off whatever job the person is on. Returns the stretch, or null if they weren't on the clock.
create or replace function shop.fittings_service_clock_off(p_dealer uuid, p_user uuid, p_note text, p_by_name text)
returns bigint language plpgsql security definer set search_path = shop, public as $$
declare
  c fittings_service_clock%rowtype;
begin
  select * into c from fittings_service_clock where dealer_id = p_dealer and user_id = p_user and stopped_at is null for update;
  if not found then return null; end if;
  update fittings_service_clock set stopped_at = now(), note = left(btrim(coalesce(p_note, '')), 300) where id = c.id;
  insert into fittings_service_clock_events (clock_id, dealer_id, kind, detail, by_name)
    values (c.id, p_dealer, 'off', jsonb_build_object('order_id', c.order_id, 'minutes', round(extract(epoch from now() - c.started_at) / 60)::integer, 'for', c.user_name), left(coalesce(p_by_name, ''), 80));
  return c.id;
end; $$;

-- A manager corrects a stretch: when it started and stopped. The reason and both times are kept.
create or replace function shop.fittings_service_clock_fix(p_dealer uuid, p_clock bigint, p_started timestamptz, p_stopped timestamptz, p_why text, p_by_name text)
returns void language plpgsql security definer set search_path = shop, public as $$
declare
  c fittings_service_clock%rowtype;
begin
  select * into c from fittings_service_clock where id = p_clock and dealer_id = p_dealer for update;
  if not found then raise exception 'no such time'; end if;
  if c.line_id is not null then raise exception 'already on the bill'; end if;
  if length(btrim(coalesce(p_why, ''))) < 3 then raise exception 'say why'; end if;
  if p_started is null or p_stopped is null or p_stopped < p_started then raise exception 'bad times'; end if;
  if p_stopped > now() + interval '5 minutes' then raise exception 'not in the future'; end if;
  if p_stopped - p_started > interval '24 hours' then raise exception 'too long'; end if;
  update fittings_service_clock set started_at = p_started, stopped_at = p_stopped where id = c.id;
  insert into fittings_service_clock_events (clock_id, dealer_id, kind, detail, by_name)
    values (c.id, p_dealer, 'fixed', jsonb_build_object('was_started', c.started_at, 'was_stopped', c.stopped_at, 'started', p_started, 'stopped', p_stopped, 'why', left(btrim(p_why), 200), 'for', c.user_name), left(coalesce(p_by_name, ''), 80));
end; $$;

-- Clocked time on a job that isn't on the bill yet becomes labor lines: one per
-- person, hours rounded to p_round_minutes (to the nearest), at p_rate. A
-- stretch still running is left for later. Returns how many lines were added.
create or replace function shop.fittings_service_clock_bill(p_dealer uuid, p_order bigint, p_rate integer, p_taxable boolean, p_round_minutes integer, p_by_name text)
returns integer language plpgsql security definer set search_path = shop, public as $$
declare
  p record;
  v_hours numeric;
  v_line jsonb;
  v_n integer := 0;
begin
  if p_round_minutes is null or p_round_minutes not in (1, 6, 15) then raise exception 'bad rounding'; end if;
  if p_rate is null or p_rate < 0 then raise exception 'bad price'; end if;
  perform 1 from fittings_service_orders where id = p_order and dealer_id = p_dealer for update;
  if not found then raise exception 'no such work order'; end if;
  for p in
    select c.user_id, max(c.user_name) as user_name, sum(extract(epoch from c.stopped_at - c.started_at)) / 60 as minutes, array_agg(c.id) as ids
      from fittings_service_clock c
     where c.order_id = p_order and c.dealer_id = p_dealer and c.stopped_at is not null and c.line_id is null
     group by c.user_id order by 2
  loop
    v_hours := round(round(p.minutes / p_round_minutes) * p_round_minutes / 60.0, 2);
    if v_hours <= 0 then
      v_hours := round(p_round_minutes / 60.0, 2);
    end if;
    v_line := fittings_service_add_line(p_dealer, p_order,
      jsonb_build_object('kind', 'labor', 'description', 'Clocked time: ' || p.user_name, 'qty', v_hours, 'price_cents', p_rate, 'taxable', p_taxable, 'tech_id', p.user_id, 'tech_name', p.user_name),
      p_by_name);
    update fittings_service_clock set line_id = (v_line->>'line_id')::bigint where id = any(p.ids);
    insert into fittings_service_clock_events (clock_id, dealer_id, kind, detail, by_name)
      select x, p_dealer, 'billed', jsonb_build_object('line_id', (v_line->>'line_id')::bigint, 'hours', v_hours), left(coalesce(p_by_name, ''), 80) from unnest(p.ids) x;
    v_n := v_n + 1;
  end loop;
  return v_n;
end; $$;

alter table shop.fittings_service_clock enable row level security;
alter table shop.fittings_service_clock_events enable row level security;
revoke all on shop.fittings_service_clock, shop.fittings_service_clock_events from anon, authenticated;
grant select on shop.fittings_service_clock, shop.fittings_service_clock_events to service_role;
revoke all on function shop.fittings_service_clock_guard() from public, anon, authenticated;
revoke all on function shop.fittings_service_clock_line_removed() from public, anon, authenticated;
revoke all on function shop.fittings_service_clock_on(uuid, bigint, uuid, text) from public, anon, authenticated;
revoke all on function shop.fittings_service_clock_off(uuid, uuid, text, text) from public, anon, authenticated;
revoke all on function shop.fittings_service_clock_fix(uuid, bigint, timestamptz, timestamptz, text, text) from public, anon, authenticated;
revoke all on function shop.fittings_service_clock_bill(uuid, bigint, integer, boolean, integer, text) from public, anon, authenticated;
grant execute on function shop.fittings_service_clock_on(uuid, bigint, uuid, text) to service_role;
grant execute on function shop.fittings_service_clock_off(uuid, uuid, text, text) to service_role;
grant execute on function shop.fittings_service_clock_fix(uuid, bigint, timestamptz, timestamptz, text, text) to service_role;
grant execute on function shop.fittings_service_clock_bill(uuid, bigint, integer, boolean, integer, text) to service_role;

notify pgrst, 'reload schema';
