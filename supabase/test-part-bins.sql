-- Checks for add-part-bins.sql (scratch database with every shop change loaded):
--   psql -v ON_ERROR_STOP=1 -d <scratch> -f supabase/test-part-bins.sql
begin;
create or replace function pg_temp.check(ok boolean, what text) returns void language plpgsql as $$
begin
  if not coalesce(ok, false) then raise exception 'FAILED: %', what; end if;
  raise notice 'pass: %', what;
end $$;
create or replace function pg_temp.fails(stmt text, what text) returns void language plpgsql as $$
begin
  begin
    execute stmt;
  exception when others then
    raise notice 'pass: % (%)', what, sqlerrm;
    return;
  end;
  raise exception 'FAILED: % (it went through)', what;
end $$;

-- Two shops, each with an aisle and bins; one shelf map with no location.
insert into shop.fittings_dealers (id, name, slug) values ('00000000-0000-4000-8000-0000000000d1', 'Bin Dealer One', 'bin-one'), ('00000000-0000-4000-8000-0000000000d2', 'Bin Dealer Two', 'bin-two');
insert into shop.fittings_locations (id, name, kind, dealer_id, code) values
  ('00000000-0000-4000-8000-0000000000c1', 'Shop one', 'store', '00000000-0000-4000-8000-0000000000d1', 'PB1'), ('00000000-0000-4000-8000-0000000000c2', 'Shop two', 'store', '00000000-0000-4000-8000-0000000000d2', 'PB2'),
  ('00000000-0000-4000-8000-0000000000c3', 'Shop three', 'store', '00000000-0000-4000-8000-0000000000d2', 'PB3');
insert into shop.fittings_shelf_spots (id, parent_id, level, code, label, sort, location_id) values
  ('00000000-0000-4000-8000-00000000a100', null, 'Aisle', 'PBA', '', 9001, '00000000-0000-4000-8000-0000000000c1'),
  ('00000000-0000-4000-8000-00000000b100', null, 'Aisle', 'PBB', '', 9002, '00000000-0000-4000-8000-0000000000c2'),
  ('00000000-0000-4000-8000-00000000c100', null, 'Aisle', 'PBC', '', 9003, null);
insert into shop.fittings_shelf_spots (id, parent_id, level, code, label, sort) values
  ('00000000-0000-4000-8000-00000000a101', '00000000-0000-4000-8000-00000000a100', 'Bin', '1', '', 1),
  ('00000000-0000-4000-8000-00000000a102', '00000000-0000-4000-8000-00000000a100', 'Bin', '2', '', 2),
  ('00000000-0000-4000-8000-00000000b101', '00000000-0000-4000-8000-00000000b100', 'Bin', '1', '', 1),
  ('00000000-0000-4000-8000-00000000c101', '00000000-0000-4000-8000-00000000c100', 'Bin', '1', '', 1);
insert into shop.fittings_products (id, name, type, sort) values ('pb-cap', 'Cap', 'other', 99990), ('pb-tee', 'Tee', 'other', 99991);

select pg_temp.check(shop.fittings_spot_location('00000000-0000-4000-8000-00000000a102') = '00000000-0000-4000-8000-0000000000c1', 'a bin belongs to the location on its top-level spot');
select pg_temp.check(shop.fittings_spot_location('00000000-0000-4000-8000-00000000c101') is null, 'a shelf map with no location has none');

select pg_temp.check(shop.fittings_put_in_bin('pb-cap', '00000000-0000-4000-8000-00000000a101') is null, 'a part with no bin there goes in, and had no bin before');
select pg_temp.check((select location_id = '00000000-0000-4000-8000-0000000000c1' from shop.fittings_part_bins where product_id = 'pb-cap'), 'the location is worked out from the bin');
select pg_temp.check(shop.fittings_put_in_bin('pb-cap', '00000000-0000-4000-8000-00000000b101') is null, 'the same part gets its own bin at a second shop');
select pg_temp.check((select count(*) = 2 from shop.fittings_part_bins where product_id = 'pb-cap'), 'each shop keeps its own bin for the part');
select pg_temp.check(shop.fittings_put_in_bin('pb-cap', '00000000-0000-4000-8000-00000000a102') = '00000000-0000-4000-8000-00000000a101', 'moving it within a shop says where it was');
select pg_temp.check((select count(*) = 2 and bool_or(spot_id = '00000000-0000-4000-8000-00000000a102') and bool_or(spot_id = '00000000-0000-4000-8000-00000000b101') and not bool_or(spot_id = '00000000-0000-4000-8000-00000000a101') from shop.fittings_part_bins where product_id = 'pb-cap'),
  'and leaves the other shop''s bin alone');
select pg_temp.check(shop.fittings_put_in_bin('pb-cap', '00000000-0000-4000-8000-00000000a102') = '00000000-0000-4000-8000-00000000a102' and (select count(*) = 2 from shop.fittings_part_bins where product_id = 'pb-cap'), 'putting it where it already is changes nothing');
select pg_temp.check(shop.fittings_put_in_bin('pb-cap', '00000000-0000-4000-8000-00000000c101') is null, 'a part can also go on a shelf map with no location');
select pg_temp.check((select count(*) = 3 from shop.fittings_part_bins where product_id = 'pb-cap'), 'which counts as its own place');
select pg_temp.check((select spot_id = '00000000-0000-4000-8000-00000000c101' from shop.fittings_products where id = 'pb-cap'), 'a bin on a map that isn''t a dealer''s is also kept on the part, as Backroad Iron''s own');
select pg_temp.check(shop.fittings_house_location(null) and not shop.fittings_house_location('00000000-0000-4000-8000-0000000000c1'), 'a dealer''s shop is never Backroad Iron''s own');
update shop.fittings_settings set house_dealer_id = '00000000-0000-4000-8000-0000000000d2' where id = 1;
select pg_temp.check(shop.fittings_house_location('00000000-0000-4000-8000-0000000000c2') and not shop.fittings_house_location('00000000-0000-4000-8000-0000000000c1'), 'the house dealer''s own shop is Backroad Iron''s own');
update shop.fittings_settings set house_dealer_id = null where id = 1;
select pg_temp.check((select spot_id = '00000000-0000-4000-8000-00000000a102' from shop.fittings_dealer_bins('00000000-0000-4000-8000-0000000000d1') where product_id = 'pb-cap')
  and (select spot_id = '00000000-0000-4000-8000-00000000b101' from shop.fittings_dealer_bins('00000000-0000-4000-8000-0000000000d2') where product_id = 'pb-cap'), 'each dealer''s storefront is told that dealer''s own bin');
select pg_temp.check((select count(*) = 1 from shop.fittings_dealer_bins('00000000-0000-4000-8000-0000000000d1')) and has_function_privilege('anon', 'shop.fittings_dealer_bins(uuid)', 'execute'), 'and nobody else''s, readable by the storefront');
select pg_temp.fails($q$insert into shop.fittings_part_bins (product_id, spot_id) values ('pb-cap', '00000000-0000-4000-8000-00000000a101')$q$, 'a second bin at the same shop is refused');
select pg_temp.fails($q$insert into shop.fittings_part_bins (product_id, spot_id, location_id) values ('pb-tee', '00000000-0000-4000-8000-00000000a101', '00000000-0000-4000-8000-0000000000c2')$q$ || $q$; select 1/(select count(*) from shop.fittings_part_bins where product_id = 'pb-tee' and location_id = '00000000-0000-4000-8000-0000000000c1')$q$ || $q$; select 1/0$q$,
  'a caller can''t file a bin under another shop: the location given is ignored');
select pg_temp.fails($q$select shop.fittings_put_in_bin('pb-cap', '00000000-0000-4000-8000-0000000fffff')$q$, 'a bin that isn''t there is refused');
select pg_temp.fails($q$select shop.fittings_put_in_bin('pb-nope', '00000000-0000-4000-8000-00000000a101')$q$, 'so is a part that isn''t there');

-- An aisle moved to another location takes its bins' parts with it.
select shop.fittings_put_in_bin('pb-tee', '00000000-0000-4000-8000-00000000c101');
update shop.fittings_shelf_spots set location_id = '00000000-0000-4000-8000-0000000000c3' where id = '00000000-0000-4000-8000-00000000c100';
select pg_temp.check((select location_id = '00000000-0000-4000-8000-0000000000c3' from shop.fittings_part_bins where product_id = 'pb-tee'), 'giving a shelf map a location moves its bins'' parts with it');
select pg_temp.check((select spot_id is null from shop.fittings_products where id = 'pb-tee'), 'and, now a dealer''s map, its bins stop being Backroad Iron''s own');
update shop.fittings_shelf_spots set location_id = null where id = '00000000-0000-4000-8000-00000000c100';
select pg_temp.check((select spot_id = '00000000-0000-4000-8000-00000000c101' from shop.fittings_products where id = 'pb-tee'), 'handing the map back makes them Backroad Iron''s own again');

select shop.fittings_take_from_bin('pb-cap', '00000000-0000-4000-8000-00000000b101');
select pg_temp.check((select count(*) = 0 from shop.fittings_part_bins where product_id = 'pb-cap' and location_id = '00000000-0000-4000-8000-0000000000c2'), 'a part can be taken out of one shop''s bin');
select pg_temp.check((select count(*) = 2 from shop.fittings_part_bins where product_id = 'pb-cap'), 'and keeps its bins elsewhere, for now');
select pg_temp.check((select spot_id = '00000000-0000-4000-8000-00000000c101' from shop.fittings_products where id = 'pb-cap'), 'taking it out of a dealer''s bin leaves Backroad Iron''s own bin alone');
select shop.fittings_take_from_bin('pb-cap', '00000000-0000-4000-8000-00000000c101');
select pg_temp.check((select spot_id is null from shop.fittings_products where id = 'pb-cap'), 'taking it out of Backroad Iron''s own bin clears it on the part');
delete from shop.fittings_shelf_spots where id = '00000000-0000-4000-8000-00000000a102';
select pg_temp.check((select count(*) = 0 from shop.fittings_part_bins where spot_id = '00000000-0000-4000-8000-00000000a102'), 'removing a bin clears what was filed in it');

-- The carry-over: a part's old single bin becomes its bin at that bin's shop.
update shop.fittings_products set spot_id = '00000000-0000-4000-8000-00000000b101' where id = 'pb-tee';
delete from shop.fittings_part_bins where product_id = 'pb-tee';
insert into shop.fittings_part_bins (product_id, spot_id)
  select p.id, p.spot_id from shop.fittings_products p
  where p.spot_id is not null and exists (select 1 from shop.fittings_shelf_spots s where s.id = p.spot_id) and not exists (select 1 from shop.fittings_part_bins b where b.product_id = p.id)
  on conflict do nothing;
select pg_temp.check((select spot_id = '00000000-0000-4000-8000-00000000b101' and location_id = '00000000-0000-4000-8000-0000000000c2' from shop.fittings_part_bins where product_id = 'pb-tee'), 'a part''s old bin is carried over as its bin at that shop');
update shop.fittings_products p set spot_id = null
  where p.spot_id is not null and exists (select 1 from shop.fittings_part_bins b where b.product_id = p.id and b.spot_id = p.spot_id) and not shop.fittings_house_location(shop.fittings_spot_location(p.spot_id));
select pg_temp.check((select spot_id is null from shop.fittings_products where id = 'pb-tee'), 'and, being at a dealer''s shop, is no longer shown as Backroad Iron''s own');
select pg_temp.check((select relrowsecurity from pg_class where oid = 'shop.fittings_part_bins'::regclass) and not has_table_privilege('anon', 'shop.fittings_part_bins', 'select') and not has_function_privilege('anon', 'shop.fittings_put_in_bin(text, uuid)', 'execute'), 'only the site''s server reads or changes bins');
do $$ begin raise notice 'all passed'; end $$;
rollback;
