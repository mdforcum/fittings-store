-- Checks for add-staff-counts.sql (scratch database with every shop change loaded):
--   psql -v ON_ERROR_STOP=1 -d <scratch> -f supabase/test-staff-counts.sql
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

insert into shop.fittings_products (id, name, type, sort) values ('sc-test-part', 'Test part', 'other', 99999);
insert into shop.fittings_staff_counts (product_id, from_qty, to_qty, asked_name) values ('sc-test-part', 5, 3, 'Kim');
select pg_temp.check((select status = 'pending' and location_id is null from shop.fittings_staff_counts where product_id = 'sc-test-part'), 'a count sent by staff starts out waiting');
select pg_temp.fails($q$insert into shop.fittings_staff_counts (product_id, from_qty, to_qty, asked_name) values ('sc-test-part', 5, 4, 'Lee')$q$, 'one waiting count per part and location');
select pg_temp.fails($q$insert into shop.fittings_staff_counts (product_id, from_qty, to_qty) values ('sc-test-part-2', 5, 4)$q$, 'the part has to exist');
select pg_temp.fails($q$update shop.fittings_staff_counts set to_qty = -1 where product_id = 'sc-test-part'$q$, 'a count can''t be below zero');
select pg_temp.fails($q$update shop.fittings_staff_counts set status = 'maybe' where product_id = 'sc-test-part'$q$, 'only the known answers');
update shop.fittings_staff_counts set status = 'approved', decided_name = 'Max', decided_at = now() where product_id = 'sc-test-part';
insert into shop.fittings_staff_counts (product_id, from_qty, to_qty, asked_name) values ('sc-test-part', 3, 2, 'Kim');
select pg_temp.check((select count(*) = 2 from shop.fittings_staff_counts where product_id = 'sc-test-part'), 'once answered, another can be sent for the same part');
select pg_temp.check((select relrowsecurity from pg_class where oid = 'shop.fittings_staff_counts'::regclass) and not has_table_privilege('anon', 'shop.fittings_staff_counts', 'select') and not has_table_privilege('service_role', 'shop.fittings_staff_counts', 'delete'), 'only the site''s server reads it, and it can''t delete from it');
delete from shop.fittings_products where id = 'sc-test-part';
select pg_temp.check((select count(*) = 0 from shop.fittings_staff_counts where product_id = 'sc-test-part'), 'deleting the part clears its waiting counts');
do $$ begin raise notice 'all passed'; end $$;
rollback;
