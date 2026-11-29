-- Checks for add-pos-drawers.sql (scratch database with every shop change loaded):
--   psql -v ON_ERROR_STOP=1 -d <scratch> -f supabase/test-pos-drawers.sql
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

insert into shop.fittings_dealers (id, name, slug) values ('00000000-0000-4000-8000-0000000000d1', 'Drawer Dealer One', 'drawer-one'), ('00000000-0000-4000-8000-0000000000d2', 'Drawer Dealer Two', 'drawer-two');
insert into shop.fittings_locations (id, name, kind, dealer_id, code) values ('00000000-0000-4000-8000-0000000000c1', 'Shop one', 'store', '00000000-0000-4000-8000-0000000000d1', 'DR1');
insert into shop.fittings_products (id, name, part_number, qty, price_cents) values ('dr-cap', 'Drawer cap', 'DC-1', 0, 1000);
insert into shop.fittings_onhand (product_id, location_id, qty) values ('dr-cap', '00000000-0000-4000-8000-0000000000c1', 50);
insert into shop.fittings_pos_customers (id, dealer_id, name, on_account) values ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000d1', 'Acct', true);
-- sell(qty, payments, by): no tax, to the account customer.
create or replace function pg_temp.sell(p_qty integer, p_pay jsonb, p_by uuid) returns bigint language sql as $$
  select (shop.fittings_pos_sale('00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000c1', jsonb_build_array(jsonb_build_object('product_id', 'dr-cap', 'qty', p_qty, 'price_cents', 1000)),
    '00000000-0000-4000-8000-0000000000a1', false, 'other', 'test', p_pay, 30, date '2026-11-29', p_by, 'who', '')->>'id')::bigint;
$$;

-- No drawer open: cash is taken but sits in no drawer.
create temp table s0 as select pg_temp.sell(1, '[{"kind":"cash","amount_cents":1000}]', '00000000-0000-4000-8000-0000000000e1') as id;
select pg_temp.check((select drawer_id is null from shop.fittings_pos_payments where sale_id = (select id from s0)), 'with no drawer open, cash goes in no drawer');

select pg_temp.fails($q$select shop.fittings_pos_drawer_open('00000000-0000-4000-8000-0000000000d2', '00000000-0000-4000-8000-0000000000c1', '', 10000, '00000000-0000-4000-8000-0000000000e9', 'Lee')$q$, 'another dealer can''t open a drawer at this shop');
select pg_temp.fails($q$select shop.fittings_pos_drawer_open('00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000c1', '', -1, '00000000-0000-4000-8000-0000000000e1', 'Kim')$q$, 'a starting amount below zero is refused');
create temp table d1 as select shop.fittings_pos_drawer_open('00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000c1', 'Front', 10000, '00000000-0000-4000-8000-0000000000e1', 'Kim') as id;
select pg_temp.fails($q$select shop.fittings_pos_drawer_open('00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000c1', '', 5000, '00000000-0000-4000-8000-0000000000e1', 'Kim')$q$, 'a person has one open drawer per shop');
select pg_temp.check(shop.fittings_pos_drawer_expected((select id from d1)) = 10000, 'a new drawer should hold its starting amount');

-- One open drawer: everyone's cash goes in it. Checks and account balances don't.
create temp table s1 as select pg_temp.sell(3, '[{"kind":"cash","amount_cents":2000},{"kind":"check","amount_cents":500,"ref":"77"}]', '00000000-0000-4000-8000-0000000000e2') as id;
select pg_temp.check((select bool_and((kind = 'cash') = (drawer_id = (select id from d1))) and count(*) = 2 from shop.fittings_pos_payments where sale_id = (select id from s1)), 'with one drawer open, anyone''s cash goes in it; a check does not');
select pg_temp.check(shop.fittings_pos_drawer_expected((select id from d1)) = 12000, 'cash taken adds to what should be there');
select shop.fittings_pos_pay('00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000a1', 'cash', 500, '', '00000000-0000-4000-8000-0000000000e1', 'Kim');
select pg_temp.check(shop.fittings_pos_drawer_expected((select id from d1)) = 12500, 'cash paid on account goes in too');

-- Two open drawers: each person's cash goes in their own; someone with none has no drawer.
create temp table d2 as select shop.fittings_pos_drawer_open('00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000c1', 'Back', 5000, '00000000-0000-4000-8000-0000000000e2', 'Lee') as id;
create temp table s2 as select pg_temp.sell(1, '[{"kind":"cash","amount_cents":1000}]', '00000000-0000-4000-8000-0000000000e2') as id;
create temp table s3 as select pg_temp.sell(1, '[{"kind":"cash","amount_cents":1000}]', '00000000-0000-4000-8000-0000000000e3') as id;
select pg_temp.check((select drawer_id = (select id from d2) from shop.fittings_pos_payments where sale_id = (select id from s2)) and (select drawer_id is null from shop.fittings_pos_payments where sale_id = (select id from s3)), 'with two drawers open, cash goes in the taker''s own, or none if they have none');

-- Cash in and out.
select pg_temp.fails($q$select shop.fittings_pos_drawer_move('00000000-0000-4000-8000-0000000000d1', (select id from d1), 'paid_out', 1000, '', 'Kim')$q$, 'taking cash out needs a reason');
select pg_temp.fails($q$select shop.fittings_pos_drawer_move('00000000-0000-4000-8000-0000000000d1', (select id from d1), 'drop', 999999, 'to the safe', 'Kim')$q$, 'more than the drawer holds can''t be taken out');
select pg_temp.fails($q$select shop.fittings_pos_drawer_move('00000000-0000-4000-8000-0000000000d2', (select id from d1), 'paid_in', 100, 'change', 'Lee')$q$, 'another dealer can''t touch this drawer');
select shop.fittings_pos_drawer_move('00000000-0000-4000-8000-0000000000d1', (select id from d1), 'paid_out', 1500, 'Lunch for the crew', 'Kim');
select shop.fittings_pos_drawer_move('00000000-0000-4000-8000-0000000000d1', (select id from d1), 'drop', 5000, 'To the safe', 'Kim');
select shop.fittings_pos_drawer_move('00000000-0000-4000-8000-0000000000d1', (select id from d1), 'paid_in', 2000, 'Change from the bank', 'Kim');
select pg_temp.check(shop.fittings_pos_drawer_expected((select id from d1)) = 8000, 'what should be there follows cash put in, paid out and dropped (12500 - 1500 - 5000 + 2000)');
select pg_temp.fails($q$update shop.fittings_pos_drawer_moves set amount_cents = 1$q$, 'cash moves are kept as written');

-- A void hands cash back out of the open drawer.
select shop.fittings_pos_void('00000000-0000-4000-8000-0000000000d1', (select id from s1), 'Wrong part', '00000000-0000-4000-8000-0000000000e1', 'Kim');
select pg_temp.check(shop.fittings_pos_drawer_expected((select id from d1)) = 5500, 'a void takes the cash handed back out of the voider''s open drawer (2000 at the sale and 500 paid on account)');

-- Closing and checking.
select pg_temp.fails($q$select shop.fittings_pos_drawer_check('00000000-0000-4000-8000-0000000000d1', (select id from d1), '', 'Doc')$q$, 'an open drawer can''t be checked');
select pg_temp.fails($q$select shop.fittings_pos_drawer_close('00000000-0000-4000-8000-0000000000d1', (select id from d1), 5400, '', 'Kim')$q$, 'a count that is off needs a note');
create temp table c1 as select shop.fittings_pos_drawer_close('00000000-0000-4000-8000-0000000000d1', (select id from d1), 5400, 'Gave wrong change', 'Kim') as j;
select pg_temp.check((select (j->>'expected_cents')::int = 5500 and (j->>'counted_cents')::int = 5400 and (j->>'over_short_cents')::int = -100 from c1), 'closing says what should be there, what was counted, and the difference');
select pg_temp.check((select closed_at is not null and closed_by_name = 'Kim' and expected_cents = 5500 and counted_cents = 5400 and close_note = 'Gave wrong change' from shop.fittings_pos_drawers where id = (select id from d1)), 'the close is kept on the drawer');
select pg_temp.fails($q$select shop.fittings_pos_drawer_close('00000000-0000-4000-8000-0000000000d1', (select id from d1), 6000, '', 'Kim')$q$, 'a drawer is closed once');
select pg_temp.fails($q$select shop.fittings_pos_drawer_move('00000000-0000-4000-8000-0000000000d1', (select id from d1), 'paid_in', 100, 'late change', 'Kim')$q$, 'a closed drawer takes no more cash moves');
select pg_temp.fails($q$update shop.fittings_pos_drawers set counted_cents = 6000 where id = (select id from d1)$q$, 'a close can''t be edited');
select pg_temp.fails($q$update shop.fittings_pos_drawers set start_cents = 1 where id = (select id from d2)$q$, 'an open drawer''s start can''t be edited');
select pg_temp.fails($q$select shop.fittings_pos_drawer_check('00000000-0000-4000-8000-0000000000d2', (select id from d1), '', 'Lee')$q$, 'another dealer can''t check it');
select shop.fittings_pos_drawer_check('00000000-0000-4000-8000-0000000000d1', (select id from d1), 'Talked with Kim', 'Doc');
select pg_temp.check((select checked_at is not null and checked_by = 'Doc' and check_note = 'Talked with Kim' from shop.fittings_pos_drawers where id = (select id from d1)), 'a manager''s check is kept');
select pg_temp.fails($q$select shop.fittings_pos_drawer_check('00000000-0000-4000-8000-0000000000d1', (select id from d1), '', 'Doc')$q$, 'a drawer is checked once');
select pg_temp.check((select (shop.fittings_pos_drawer_close('00000000-0000-4000-8000-0000000000d1', (select id from d2), 6000, '', 'Lee')->>'over_short_cents')::int = 0), 'a count that matches closes with no note');
create temp table s4 as select pg_temp.sell(1, '[{"kind":"cash","amount_cents":1000}]', '00000000-0000-4000-8000-0000000000e1') as id;
select pg_temp.check((select drawer_id is null from shop.fittings_pos_payments where sale_id = (select id from s4)), 'cash after every drawer is closed goes in no drawer');
select pg_temp.fails($q$delete from shop.fittings_pos_drawers$q$, 'drawers can''t be removed');

select pg_temp.check((select bool_and(relrowsecurity) from pg_class where oid in ('shop.fittings_pos_drawers'::regclass, 'shop.fittings_pos_drawer_moves'::regclass)) and not has_table_privilege('anon', 'shop.fittings_pos_drawers', 'select')
  and not has_function_privilege('anon', 'shop.fittings_pos_drawer_close(uuid, bigint, integer, text, text)', 'execute'), 'only the server can read or write drawers');
do $$ begin raise notice 'all passed'; end $$;
rollback;
