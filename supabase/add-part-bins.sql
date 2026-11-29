-- ---------------------------------------------------------------------------
-- Each shop keeps its own bin for a part.
--
-- Until now a part had one bin for the whole network (fittings_products.spot_id),
-- so two shops stocking the same part couldn't both say where they keep it.
-- Now a part has one bin per location: fittings_part_bins holds a part, a bin,
-- and the location that bin's shelf map belongs to. The location is always
-- worked out from the bin, never taken from the caller, so a part can't be
-- filed under the wrong shop.
--
-- Every bin a part has today is carried over.
--
-- fittings_products.spot_id stays, with a narrower meaning: the part's bin at
-- Backroad Iron's own shop (the house dealer's location, a location that isn't
-- a dealer's, or a shelf map with no location). The functions here keep it in step, so the storefront's
-- "find it in our shop" and the back office's pick list read it as before. A
-- part whose old bin was at a dealer's shop has it cleared there: that bin now
-- lives only in fittings_part_bins, and is no longer shown as "ours".
--
-- A dealer's storefront reads its own bins through fittings_dealer_bins.
--
-- Needs the shelf map (add-space-map-locations.sql), add-operations.sql and
-- add-routing.sql. Safe to run more than once.
-- ---------------------------------------------------------------------------

create table if not exists shop.fittings_part_bins (
  product_id text not null references shop.fittings_products(id) on delete cascade,
  spot_id uuid not null references shop.fittings_shelf_spots(id) on delete cascade,
  -- The location the bin's shelf map belongs to; null for a shelf map with no location.
  location_id uuid references shop.fittings_locations(id) on delete cascade,
  placed_at timestamptz not null default now()
);
-- One bin per part per location.
create unique index if not exists fittings_part_bins_one_per_place
  on shop.fittings_part_bins(product_id, coalesce(location_id, '00000000-0000-0000-0000-000000000000'::uuid));
create index if not exists fittings_part_bins_spot on shop.fittings_part_bins(spot_id);

-- The location a spot's shelf map belongs to: the location on its top-level spot.
create or replace function shop.fittings_spot_location(p_spot uuid)
returns uuid language sql stable set search_path = shop, public as $$
  with recursive up as (
    select id, parent_id, location_id from fittings_shelf_spots where id = p_spot
    union all
    select s.id, s.parent_id, s.location_id from fittings_shelf_spots s join up on s.id = up.parent_id
  )
  select location_id from up where parent_id is null limit 1;
$$;

-- True for Backroad Iron's own shop: no location at all, a location with no
-- dealer, or one that belongs to the house dealer (fittings_house_dealer, from
-- add-routing.sql: the dealer named in the settings, else "backroad-iron").
create or replace function shop.fittings_house_location(p_loc uuid)
returns boolean language sql stable set search_path = shop, public as $$
  select p_loc is null or exists (
    select 1 from fittings_locations l
    where l.id = p_loc
      and (l.dealer_id is null or l.dealer_id = fittings_house_dealer()));
$$;

create or replace function shop.fittings_part_bin_place()
returns trigger language plpgsql set search_path = shop, public as $$
begin
  new.location_id := fittings_spot_location(new.spot_id);
  return new;
end; $$;
drop trigger if exists fittings_part_bins_place on shop.fittings_part_bins;
create trigger fittings_part_bins_place before insert or update on shop.fittings_part_bins
  for each row execute function shop.fittings_part_bin_place();

-- When a top-level spot moves to another location, the bins under it move with it.
create or replace function shop.fittings_spot_location_moved()
returns trigger language plpgsql set search_path = shop, public as $$
begin
  if new.parent_id is null and new.location_id is distinct from old.location_id then
    update fittings_part_bins set placed_at = placed_at
      where spot_id in (
        with recursive down as (
          select id from fittings_shelf_spots where id = new.id
          union all
          select s.id from fittings_shelf_spots s join down on s.parent_id = down.id
        ) select id from down);
    -- The part's own bin follows: kept when the map is now Backroad Iron's, dropped when it is now a dealer's.
    if fittings_house_location(new.location_id) then
      update fittings_products p set spot_id = b.spot_id from fittings_part_bins b
        where b.product_id = p.id and b.location_id is not distinct from new.location_id and p.spot_id is distinct from b.spot_id;
    else
      update fittings_products p set spot_id = null from fittings_part_bins b
        where b.product_id = p.id and b.location_id = new.location_id and p.spot_id = b.spot_id;
    end if;
  end if;
  return new;
end; $$;
drop trigger if exists fittings_shelf_spots_location_moved on shop.fittings_shelf_spots;
create trigger fittings_shelf_spots_location_moved after update on shop.fittings_shelf_spots
  for each row execute function shop.fittings_spot_location_moved();

-- Put a part in a bin. It replaces the part's bin at that bin's location and
-- leaves its bins at other locations alone. Returns the bin it was in there.
create or replace function shop.fittings_put_in_bin(p_product text, p_spot uuid)
returns uuid language plpgsql set search_path = shop, public as $$
declare
  v_loc uuid;
  v_was uuid;
begin
  if not exists (select 1 from fittings_shelf_spots where id = p_spot) then raise exception 'no such bin'; end if;
  if not exists (select 1 from fittings_products where id = p_product) then raise exception 'no such part'; end if;
  v_loc := fittings_spot_location(p_spot);
  select spot_id into v_was from fittings_part_bins where product_id = p_product and location_id is not distinct from v_loc for update;
  if v_was is not distinct from p_spot then return v_was; end if;
  delete from fittings_part_bins where product_id = p_product and location_id is not distinct from v_loc;
  insert into fittings_part_bins (product_id, spot_id) values (p_product, p_spot);
  -- Backroad Iron's own bin is also kept on the part itself.
  if fittings_house_location(v_loc) then update fittings_products set spot_id = p_spot where id = p_product; end if;
  return v_was;
end; $$;

-- Take a part out of a bin (it then has no bin at that location).
create or replace function shop.fittings_take_from_bin(p_product text, p_spot uuid)
returns void language sql set search_path = shop, public as $$
  delete from fittings_part_bins where product_id = p_product and spot_id = p_spot;
  update fittings_products set spot_id = null where id = p_product and spot_id = p_spot;
$$;

-- Carry over the one bin each part has today.
insert into shop.fittings_part_bins (product_id, spot_id)
  select p.id, p.spot_id from shop.fittings_products p
  where p.spot_id is not null
    and exists (select 1 from shop.fittings_shelf_spots s where s.id = p.spot_id)
    and not exists (select 1 from shop.fittings_part_bins b where b.product_id = p.id)
  on conflict do nothing;

-- A dealer's storefront shows where a part sits in that dealer's own store, the
-- way the main store shows Backroad Iron's bin. One bin per part: with several
-- stores, the first store by name.
create or replace function shop.fittings_dealer_bins(p_dealer uuid)
returns table (product_id text, spot_id uuid)
language sql stable security definer set search_path = shop, public as $$
  select distinct on (b.product_id) b.product_id, b.spot_id
  from fittings_part_bins b join fittings_locations l on l.id = b.location_id
  where l.kind = 'store' and l.dealer_id = p_dealer and l.active
  order by b.product_id, l.name, l.id;
$$;

-- A bin at a dealer's shop is no longer the part's own bin. Skipped when the
-- database can't tell which dealer is Backroad Iron, so nothing is cleared by mistake.
update shop.fittings_products p set spot_id = null
  where p.spot_id is not null
    and shop.fittings_house_dealer() is not null
    and exists (select 1 from shop.fittings_part_bins b where b.product_id = p.id and b.spot_id = p.spot_id)
    and not shop.fittings_house_location(shop.fittings_spot_location(p.spot_id));

alter table shop.fittings_part_bins enable row level security;
revoke all on shop.fittings_part_bins from anon, authenticated;
grant select, insert, update, delete on shop.fittings_part_bins to service_role;
revoke all on function shop.fittings_spot_location(uuid) from public, anon, authenticated;
revoke all on function shop.fittings_put_in_bin(text, uuid) from public, anon, authenticated;
revoke all on function shop.fittings_take_from_bin(text, uuid) from public, anon, authenticated;
revoke all on function shop.fittings_part_bin_place() from public, anon, authenticated;
revoke all on function shop.fittings_house_location(uuid) from public, anon, authenticated;
grant execute on function shop.fittings_house_location(uuid) to service_role;
revoke all on function shop.fittings_spot_location_moved() from public, anon, authenticated;
revoke all on function shop.fittings_dealer_bins(uuid) from public;
grant execute on function shop.fittings_dealer_bins(uuid) to anon, authenticated, service_role;
grant execute on function shop.fittings_spot_location(uuid) to service_role;
grant execute on function shop.fittings_put_in_bin(text, uuid) to service_role;
grant execute on function shop.fittings_take_from_bin(text, uuid) to service_role;

notify pgrst, 'reload schema';
