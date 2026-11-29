-- Cash drawers at the dealer counter.
--
-- A drawer is opened with a counted starting amount, takes the cash from
-- sales and payments on account, can have cash put in or taken out with a
-- reason, and is closed with a count. The difference between what should be
-- there and what was counted is the over or short. A manager then checks the
-- close. Everything is kept as written.
--
--   fittings_pos_drawers       one row per drawer, from open to close
--   fittings_pos_drawer_moves  cash put in, paid out, or dropped to the safe
--   fittings_pos_payments.drawer_id  which drawer a cash payment went into
--
-- A cash payment goes into the open drawer of the person who took it; if they
-- have none and the shop has exactly one open drawer, into that one; else none.
--
-- Needs add-pos.sql. Safe to run more than once.

create table if not exists shop.fittings_pos_drawers (
  id bigint generated always as identity primary key,
  dealer_id uuid not null references shop.fittings_dealers(id) on delete restrict,
  location_id uuid not null references shop.fittings_locations(id) on delete restrict,
  label text not null default '',
  opened_by uuid,
  opened_by_name text not null default '',
  opened_at timestamptz not null default now(),
  start_cents integer not null check (start_cents >= 0),
  closed_at timestamptz,
  closed_by_name text not null default '',
  -- What should have been there at close, and what was counted.
  expected_cents integer,
  counted_cents integer check (counted_cents >= 0),
  close_note text not null default '',
  -- A manager's check of the close.
  checked_at timestamptz,
  checked_by text not null default '',
  check_note text not null default ''
);
-- One open drawer per person per shop.
create unique index if not exists fittings_pos_drawers_open on shop.fittings_pos_drawers(location_id, opened_by) where closed_at is null;
create index if not exists fittings_pos_drawers_dealer on shop.fittings_pos_drawers(dealer_id, opened_at desc);

-- Kept as written: a drawer is closed once and checked once, and nothing else changes.
create or replace function shop.fittings_pos_drawer_guard()
returns trigger language plpgsql set search_path = shop, public as $$
declare
  shut text[] := array['closed_at', 'closed_by_name', 'expected_cents', 'counted_cents', 'close_note'];
  seen text[] := array['checked_at', 'checked_by', 'check_note'];
begin
  if tg_op = 'DELETE' then raise exception 'this record is kept as written'; end if;
  if (to_jsonb(new) - shut - seen) <> (to_jsonb(old) - shut - seen) then raise exception 'this record is kept as written'; end if;
  if old.closed_at is not null and (to_jsonb(new) - seen) <> (to_jsonb(old) - seen) then raise exception 'this record is kept as written'; end if;
  if old.checked_at is not null then raise exception 'this record is kept as written'; end if;
  if new.checked_at is not null and new.closed_at is null then raise exception 'close it first'; end if;
  return new;
end; $$;
drop trigger if exists fittings_pos_drawers_guard on shop.fittings_pos_drawers;
create trigger fittings_pos_drawers_guard before update or delete on shop.fittings_pos_drawers for each row execute function shop.fittings_pos_drawer_guard();

create table if not exists shop.fittings_pos_drawer_moves (
  id bigint generated always as identity primary key,
  drawer_id bigint not null references shop.fittings_pos_drawers(id) on delete restrict,
  dealer_id uuid not null references shop.fittings_dealers(id) on delete restrict,
  -- paid_in: cash put in. paid_out: cash paid out of the drawer. drop: cash moved to the safe or bank.
  kind text not null check (kind in ('paid_in', 'paid_out', 'drop')),
  amount_cents integer not null check (amount_cents > 0),
  reason text not null check (length(btrim(reason)) >= 3),
  by_name text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists fittings_pos_drawer_moves_drawer on shop.fittings_pos_drawer_moves(drawer_id);
drop trigger if exists fittings_pos_drawer_moves_frozen on shop.fittings_pos_drawer_moves;
create trigger fittings_pos_drawer_moves_frozen before update or delete on shop.fittings_pos_drawer_moves for each row execute function shop.fittings_frozen();

alter table shop.fittings_pos_payments add column if not exists drawer_id bigint references shop.fittings_pos_drawers(id) on delete restrict;
create index if not exists fittings_pos_payments_drawer on shop.fittings_pos_payments(drawer_id);

-- The open drawer a person's cash goes into at a shop: their own, else the shop's only open one.
create or replace function shop.fittings_pos_drawer_for(p_location uuid, p_user uuid)
returns bigint language sql stable set search_path = shop, public as $$
  select coalesce(
    (select id from fittings_pos_drawers where location_id = p_location and closed_at is null and opened_by = p_user limit 1),
    (select min(id) from fittings_pos_drawers where location_id = p_location and closed_at is null having count(*) = 1));
$$;

-- Cash taken (or handed back) is put in a drawer as it is written.
create or replace function shop.fittings_pos_payment_drawer()
returns trigger language plpgsql set search_path = shop, public as $$
begin
  if new.kind = 'cash' and new.drawer_id is null then
    new.drawer_id := fittings_pos_drawer_for((select location_id from fittings_pos_sales where id = new.sale_id), new.taken_by);
  end if;
  return new;
end; $$;
drop trigger if exists fittings_pos_payments_drawer on shop.fittings_pos_payments;
create trigger fittings_pos_payments_drawer before insert on shop.fittings_pos_payments for each row execute function shop.fittings_pos_payment_drawer();

-- What should be in a drawer: the start, plus cash taken, plus cash put in, less cash paid out and dropped.
create or replace function shop.fittings_pos_drawer_expected(p_drawer bigint)
returns integer language sql stable set search_path = shop, public as $$
  select (d.start_cents
    + coalesce((select sum(p.amount_cents) from fittings_pos_payments p where p.drawer_id = d.id and p.kind = 'cash'), 0)
    + coalesce((select sum(case when m.kind = 'paid_in' then m.amount_cents else -m.amount_cents end) from fittings_pos_drawer_moves m where m.drawer_id = d.id), 0))::integer
  from fittings_pos_drawers d where d.id = p_drawer;
$$;

create or replace function shop.fittings_pos_drawer_open(p_dealer uuid, p_location uuid, p_label text, p_start integer, p_by uuid, p_by_name text)
returns bigint language plpgsql set search_path = shop, public as $$
declare
  v_id bigint;
begin
  if not exists (select 1 from fittings_locations where id = p_location and dealer_id = p_dealer and kind = 'store' and active) then raise exception 'not your shop'; end if;
  if p_start is null or p_start < 0 then raise exception 'bad start'; end if;
  if exists (select 1 from fittings_pos_drawers where location_id = p_location and opened_by is not distinct from p_by and closed_at is null) then raise exception 'drawer already open'; end if;
  insert into fittings_pos_drawers (dealer_id, location_id, label, opened_by, opened_by_name, start_cents)
    values (p_dealer, p_location, left(coalesce(p_label, ''), 60), p_by, left(coalesce(p_by_name, ''), 80), p_start) returning id into v_id;
  return v_id;
end; $$;

create or replace function shop.fittings_pos_drawer_move(p_dealer uuid, p_drawer bigint, p_kind text, p_amount integer, p_reason text, p_by_name text)
returns void language plpgsql set search_path = shop, public as $$
begin
  perform 1 from fittings_pos_drawers where id = p_drawer and dealer_id = p_dealer and closed_at is null for update;
  if not found then raise exception 'no open drawer'; end if;
  if p_kind not in ('paid_in', 'paid_out', 'drop') or p_amount is null or p_amount < 1 then raise exception 'bad move'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'say why'; end if;
  if p_kind <> 'paid_in' and p_amount > fittings_pos_drawer_expected(p_drawer) then raise exception 'more than in the drawer'; end if;
  insert into fittings_pos_drawer_moves (drawer_id, dealer_id, kind, amount_cents, reason, by_name)
    values (p_drawer, p_dealer, p_kind, p_amount, left(btrim(p_reason), 200), left(coalesce(p_by_name, ''), 80));
end; $$;

-- Close with a count. Returns {expected_cents, counted_cents, over_short_cents}. A count that is off needs a note.
create or replace function shop.fittings_pos_drawer_close(p_dealer uuid, p_drawer bigint, p_counted integer, p_note text, p_by_name text)
returns jsonb language plpgsql set search_path = shop, public as $$
declare
  v_expected integer;
begin
  perform 1 from fittings_pos_drawers where id = p_drawer and dealer_id = p_dealer and closed_at is null for update;
  if not found then raise exception 'no open drawer'; end if;
  if p_counted is null or p_counted < 0 then raise exception 'bad count'; end if;
  v_expected := fittings_pos_drawer_expected(p_drawer);
  if p_counted <> v_expected and length(btrim(coalesce(p_note, ''))) < 3 then raise exception 'say why it is off'; end if;
  update fittings_pos_drawers set closed_at = now(), closed_by_name = left(coalesce(p_by_name, ''), 80), expected_cents = v_expected, counted_cents = p_counted, close_note = left(btrim(coalesce(p_note, '')), 200)
    where id = p_drawer;
  return jsonb_build_object('expected_cents', v_expected, 'counted_cents', p_counted, 'over_short_cents', p_counted - v_expected);
end; $$;

-- A manager checks a closed drawer.
create or replace function shop.fittings_pos_drawer_check(p_dealer uuid, p_drawer bigint, p_note text, p_by_name text)
returns void language plpgsql set search_path = shop, public as $$
begin
  perform 1 from fittings_pos_drawers where id = p_drawer and dealer_id = p_dealer and closed_at is not null and checked_at is null for update;
  if not found then raise exception 'nothing to check'; end if;
  update fittings_pos_drawers set checked_at = now(), checked_by = left(coalesce(p_by_name, ''), 80), check_note = left(btrim(coalesce(p_note, '')), 200) where id = p_drawer;
end; $$;

alter table shop.fittings_pos_drawers enable row level security;
alter table shop.fittings_pos_drawer_moves enable row level security;
revoke all on shop.fittings_pos_drawers, shop.fittings_pos_drawer_moves from anon, authenticated;
grant select, insert, update on shop.fittings_pos_drawers to service_role;
grant select, insert on shop.fittings_pos_drawer_moves to service_role;
revoke all on function shop.fittings_pos_drawer_guard() from public, anon, authenticated;
revoke all on function shop.fittings_pos_payment_drawer() from public, anon, authenticated;
revoke all on function shop.fittings_pos_drawer_for(uuid, uuid) from public, anon, authenticated;
revoke all on function shop.fittings_pos_drawer_expected(bigint) from public, anon, authenticated;
revoke all on function shop.fittings_pos_drawer_open(uuid, uuid, text, integer, uuid, text) from public, anon, authenticated;
revoke all on function shop.fittings_pos_drawer_move(uuid, bigint, text, integer, text, text) from public, anon, authenticated;
revoke all on function shop.fittings_pos_drawer_close(uuid, bigint, integer, text, text) from public, anon, authenticated;
revoke all on function shop.fittings_pos_drawer_check(uuid, bigint, text, text) from public, anon, authenticated;
grant execute on function shop.fittings_pos_drawer_for(uuid, uuid) to service_role;
grant execute on function shop.fittings_pos_drawer_expected(bigint) to service_role;
grant execute on function shop.fittings_pos_drawer_open(uuid, uuid, text, integer, uuid, text) to service_role;
grant execute on function shop.fittings_pos_drawer_move(uuid, bigint, text, integer, text, text) to service_role;
grant execute on function shop.fittings_pos_drawer_close(uuid, bigint, integer, text, text) to service_role;
grant execute on function shop.fittings_pos_drawer_check(uuid, bigint, text, text) to service_role;

notify pgrst, 'reload schema';
