-- Checks for add-pos-oversell.sql (scratch database with every shop change loaded):
--   psql -v ON_ERROR_STOP=1 -d <scratch> -f supabase/test-pos-oversell.sql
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

insert into shop.fittings_dealers (id, name, slug) values ('00000000-0000-4000-8000-0000000000d1', 'Over Dealer One', 'over-one'), ('00000000-0000-4000-8000-0000000000d2', 'Over Dealer Two', 'over-two');
insert into shop.fittings_locations (id, name, kind, dealer_id, code) values ('00000000-0000-4000-8000-0000000000c1', 'Shop one', 'store', '00000000-0000-4000-8000-0000000000d1', 'OV1');
insert into shop.fittings_products (id, name, part_number, qty, price_cents) values ('ov-cap', 'Over cap', 'OC-1', 0, 1000), ('ov-tee', 'Over tee', 'OT-1', 0, 500), ('ov-nut', 'Over nut', 'ON-1', 0, 100);
insert into shop.fittings_onhand (product_id, location_id, qty) values ('ov-cap', '00000000-0000-4000-8000-0000000000c1', 1), ('ov-tee', '00000000-0000-4000-8000-0000000000c1', 5);

-- p(lines, oversold): a cash sale with no tax, paid in full.
create or replace function pg_temp.sell(p_lines jsonb, p_over jsonb, p_cents integer) returns jsonb language sql as $$
  select shop.fittings_pos_sale('00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000c1', p_lines, null, false, 'other', 'test',
    jsonb_build_array(jsonb_build_object('kind', 'cash', 'amount_cents', p_cents)), 30, date '2026-11-29', null, 'Kim', '', p_over);
$$;

select pg_temp.fails($q$select pg_temp.sell('[{"product_id":"ov-cap","qty":3,"price_cents":1000}]', '[]', 3000)$q$, 'selling past the count with no shelf count given is still refused');
select pg_temp.fails($q$select pg_temp.sell('[{"product_id":"ov-cap","qty":3,"price_cents":1000}]', '[{"product_id":"ov-cap","counted":2}]', 3000)$q$, 'a shelf count lower than the number sold is refused');
select pg_temp.fails($q$select shop.fittings_pos_sale('00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000c1', '[{"product_id":"ov-cap","qty":3,"price_cents":1000}]', null, false, 'other', 'test', '[{"kind":"cash","amount_cents":3000}]', 30, date '2026-11-29', null, 'Kim', '')$q$, 'the sale as first written still refuses past the count');

create temp table r as select pg_temp.sell('[{"product_id":"ov-cap","qty":3,"price_cents":1000},{"product_id":"ov-tee","qty":2,"price_cents":500}]', '[{"product_id":"ov-cap","counted":4}]', 4000) as j;
select pg_temp.check((select jsonb_array_length(j->'oversold') = 1 and (j->'oversold'->0->>'system_qty')::int = 1 and (j->'oversold'->0->>'sold_qty')::int = 3 and (j->'oversold'->0->>'counted_qty')::int = 4 and (j->>'total_cents')::int = 4000 from r), 'with the seller''s shelf count, the sale goes through and says what was oversold');
select pg_temp.check((select qty = 0 from shop.fittings_onhand where product_id = 'ov-cap') and (select qty = 3 from shop.fittings_onhand where product_id = 'ov-tee'), 'the oversold part''s count goes to zero, never below; other parts come off as usual');
select pg_temp.check((select o.system_qty = 1 and o.sold_qty = 3 and o.counted_qty = 4 and o.sold_by_name = 'Kim' and o.settled_at is null and o.sale_id = (select (j->>'id')::bigint from r) from shop.fittings_pos_oversells o where o.product_id = 'ov-cap'), 'the shortfall is written down with who sold and what they counted');
select pg_temp.check((select count(*) = 1 from shop.fittings_pos_oversells), 'only the part sold past its count is written down');
select pg_temp.check((select count(*) = 1 and bool_and(l.total_cents = 4000) from shop.fittings_counter_sales l where l.id = (select counter_sale_id from shop.fittings_pos_sales where id = (select (j->>'id')::bigint from r))), 'the counter sale is recorded as before');

-- Blocked until a manager settles it.
select pg_temp.fails($q$select pg_temp.sell('[{"product_id":"ov-cap","qty":1,"price_cents":1000}]', '[{"product_id":"ov-cap","counted":9}]', 1000)$q$, 'the part can''t be sold again while its count is waiting, even with a new shelf count');
select pg_temp.fails($q$select shop.fittings_pos_sale('00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000c1', '[{"product_id":"ov-cap","qty":1,"price_cents":1000}]', null, false, 'other', 'test', '[{"kind":"cash","amount_cents":1000}]', 30, date '2026-11-29', null, 'Kim', '')$q$, 'nor through the sale as first written');
select pg_temp.check((select (pg_temp.sell('[{"product_id":"ov-tee","qty":1,"price_cents":500}]', '[]', 500)->>'total_cents')::int = 500), 'other parts still sell');
select pg_temp.fails($q$update shop.fittings_pos_oversells set sold_qty = 9$q$, 'the record can''t be changed');
select pg_temp.fails($q$delete from shop.fittings_pos_oversells$q$, 'or removed');

-- Settling.
select pg_temp.fails($q$select shop.fittings_pos_oversell_settle('00000000-0000-4000-8000-0000000000d2', (select id from shop.fittings_pos_oversells limit 1), 1, '', 'Lee')$q$, 'another dealer can''t settle it');
select pg_temp.fails($q$select shop.fittings_pos_oversell_settle('00000000-0000-4000-8000-0000000000d1', (select id from shop.fittings_pos_oversells limit 1), -1, '', 'Doc')$q$, 'a count below zero is refused');
select shop.fittings_pos_oversell_settle('00000000-0000-4000-8000-0000000000d1', (select id from shop.fittings_pos_oversells limit 1), 1, 'Found one behind the bin', 'Doc');
select pg_temp.check((select qty = 1 from shop.fittings_onhand where product_id = 'ov-cap') and (select settled_at is not null and settled_by = 'Doc' and settled_qty = 1 and settle_note = 'Found one behind the bin' from shop.fittings_pos_oversells where product_id = 'ov-cap'), 'a manager sets the true count, and the record keeps who and what');
select pg_temp.check((select kind = 'count' and note like 'Count after selling past the shelf count%' from shop.fittings_stock_moves where product_id = 'ov-cap' order by id desc limit 1), 'the stock record shows it as a count');
select pg_temp.fails($q$select shop.fittings_pos_oversell_settle('00000000-0000-4000-8000-0000000000d1', (select id from shop.fittings_pos_oversells limit 1), 5, '', 'Doc')$q$, 'it can''t be settled twice');
select pg_temp.check((select (pg_temp.sell('[{"product_id":"ov-cap","qty":1,"price_cents":1000}]', '[]', 1000)->>'total_cents')::int = 1000), 'once settled, the part sells again');

-- A part with no shelf row at all, then voids.
create temp table r2 as select pg_temp.sell('[{"product_id":"ov-nut","qty":2,"price_cents":100}]', '[{"product_id":"ov-nut","counted":2}]', 200) as j;
select pg_temp.check((select system_qty = 0 and sold_qty = 2 from shop.fittings_pos_oversells where product_id = 'ov-nut'), 'a part the shop never counted can be oversold the same way');
select shop.fittings_pos_void('00000000-0000-4000-8000-0000000000d1', (select (j->>'id')::bigint from r2), 'Customer changed mind', null, 'Doc');
select pg_temp.check((select coalesce((select qty from shop.fittings_onhand where product_id = 'ov-nut'), 0) = 0) and (select settled_at is null from shop.fittings_pos_oversells where product_id = 'ov-nut'), 'voiding a sale still waiting on a count puts back only what the count had, and it stays waiting');
select shop.fittings_pos_void('00000000-0000-4000-8000-0000000000d1', (select (j->>'id')::bigint from r), 'Wrong parts', null, 'Doc');
select pg_temp.check((select qty = 3 from shop.fittings_onhand where product_id = 'ov-cap') and (select qty = 4 from shop.fittings_onhand where product_id = 'ov-tee'), 'voiding a settled oversold sale puts every part back (0 after the later sale, plus 3; tee 2 plus 2)');

select pg_temp.check((select relrowsecurity from pg_class where oid = 'shop.fittings_pos_oversells'::regclass) and not has_table_privilege('anon', 'shop.fittings_pos_oversells', 'select')
  and not has_function_privilege('anon', 'shop.fittings_pos_oversell_settle(uuid, bigint, integer, text, text)', 'execute'), 'only the server can read or write it');
do $$ begin raise notice 'all passed'; end $$;
rollback;
