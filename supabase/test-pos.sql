-- Checks for add-pos.sql (scratch database with every shop change loaded):
--   psql -v ON_ERROR_STOP=1 -d <scratch> -f supabase/test-pos.sql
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

insert into shop.fittings_dealers (id, name, slug) values ('00000000-0000-4000-8000-0000000000d1', 'Pos Dealer One', 'pos-one'), ('00000000-0000-4000-8000-0000000000d2', 'Pos Dealer Two', 'pos-two');
insert into shop.fittings_locations (id, name, kind, dealer_id, code) values
  ('00000000-0000-4000-8000-0000000000c1', 'Shop one', 'store', '00000000-0000-4000-8000-0000000000d1', 'PS1'),
  ('00000000-0000-4000-8000-0000000000c2', 'Shop two', 'store', '00000000-0000-4000-8000-0000000000d2', 'PS2');
insert into shop.fittings_products (id, name, part_number, qty, price_cents) values ('ps-cap', 'Pos cap', 'PC-1', 0, 1000), ('ps-tee', 'Pos tee', 'PT-1', 0, 333);
insert into shop.fittings_onhand (product_id, location_id, qty) values ('ps-cap', '00000000-0000-4000-8000-0000000000c1', 10), ('ps-tee', '00000000-0000-4000-8000-0000000000c1', 10), ('ps-cap', '00000000-0000-4000-8000-0000000000c2', 5);
insert into shop.fittings_pos_customers (id, dealer_id, name, on_account, terms_days, credit_limit_cents) values
  ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000d1', 'Acct Farmer', true, 15, 5000),
  ('00000000-0000-4000-8000-0000000000a2', '00000000-0000-4000-8000-0000000000d1', 'Cash Only', false, null, null),
  ('00000000-0000-4000-8000-0000000000a3', '00000000-0000-4000-8000-0000000000d2', 'Other Dealer Customer', true, null, null);

-- Tax rates by start date.
select pg_temp.check(shop.fittings_tax_rate_on('00000000-0000-4000-8000-0000000000c1', date '2026-11-29') is null, 'a shop has no rate until one is entered');
insert into shop.fittings_tax_rates (location_id, rate, effective_from, source, entered_by) values
  ('00000000-0000-4000-8000-0000000000c1', 0.06250, date '2026-01-01', 'test', 'tester'),
  ('00000000-0000-4000-8000-0000000000c1', 0.07250, date '2026-07-01', 'test', 'tester');
select pg_temp.check(shop.fittings_tax_rate_on('00000000-0000-4000-8000-0000000000c1', date '2026-06-30') = 0.0625 and shop.fittings_tax_rate_on('00000000-0000-4000-8000-0000000000c1', date '2026-07-01') = 0.0725, 'the rate is the one that had started by that day');
select pg_temp.check(shop.fittings_tax_rate_on('00000000-0000-4000-8000-0000000000c1', date '2025-12-31') is null, 'and there is none before the first start date');
insert into shop.fittings_tax_rates (location_id, rate, effective_from) values ('00000000-0000-4000-8000-0000000000c1', 0.07500, date '2026-07-01');
select pg_temp.check(shop.fittings_tax_rate_on('00000000-0000-4000-8000-0000000000c1', date '2026-11-29') = 0.075, 'a later entry for the same day corrects the earlier one');
select pg_temp.fails($q$update shop.fittings_tax_rates set rate = 0 where location_id = '00000000-0000-4000-8000-0000000000c1'$q$, 'a rate is kept as written');
select pg_temp.fails($q$insert into shop.fittings_tax_rates (location_id, rate, effective_from) values ('00000000-0000-4000-8000-0000000000c1', 1.5, date '2026-07-01')$q$, 'a rate of 100% or more is refused');

-- A cash sale with tax.
create temp table r as select shop.fittings_pos_sale('00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000c1',
  '[{"product_id":"ps-cap","qty":2,"price_cents":1000},{"product_id":"ps-tee","qty":3,"price_cents":333}]', null, true, '', '',
  '[{"kind":"cash","amount_cents":3224}]', 30, date '2026-11-29', null, 'Kim', '') as j;
select pg_temp.check((select (j->>'subtotal_cents')::int = 2999 and (j->>'tax_cents')::int = 225 and (j->>'total_cents')::int = 3224 and (j->>'owed_cents')::int = 0 from r), 'tax is the shop''s rate on the whole sale, rounded to the cent (2999 x 7.5% = 224.925 -> 225)');
select pg_temp.check((select qty = 8 from shop.fittings_onhand where product_id = 'ps-cap' and location_id = '00000000-0000-4000-8000-0000000000c1') and (select qty = 7 from shop.fittings_onhand where product_id = 'ps-tee' and location_id = '00000000-0000-4000-8000-0000000000c1'), 'the parts come off that shop''s shelf');
select pg_temp.check((select s.taxed and s.tax_rate = 0.075 and s.sold_on = date '2026-11-29' and s.due_on is null and s.rung_by_name = 'Kim' and s.counter_sale_id is not null and s.lines->0->>'name' = 'Pos cap' and s.lines->0->>'part_number' = 'PC-1'
  from shop.fittings_pos_sales s where s.id = (select (j->>'id')::bigint from r)), 'the sale keeps the rate, the day, who rang it and each part''s name');
select pg_temp.check((select count(*) = 1 and sum(amount_cents) = 3224 from shop.fittings_pos_payments where sale_id = (select (j->>'id')::bigint from r)), 'and the money taken');

-- Refusals.
select pg_temp.fails($q$select shop.fittings_pos_sale('00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000c2', '[{"product_id":"ps-cap","qty":1,"price_cents":1000}]', null, true, '', '', '[{"kind":"cash","amount_cents":1000}]', 30, date '2026-11-29', null, 'Kim', '')$q$, 'a dealer can''t sell from another dealer''s shop');
select pg_temp.fails($q$select shop.fittings_pos_sale('00000000-0000-4000-8000-0000000000d2', '00000000-0000-4000-8000-0000000000c2', '[{"product_id":"ps-cap","qty":1,"price_cents":1000}]', null, true, '', '', '[{"kind":"cash","amount_cents":1000}]', 30, date '2026-11-29', null, 'Lee', '')$q$, 'a taxed sale is refused at a shop with no rate');
select pg_temp.fails($q$select shop.fittings_pos_sale('00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000c1', '[{"product_id":"ps-cap","qty":1,"price_cents":1000}]', null, false, '', '', '[{"kind":"cash","amount_cents":1000}]', 30, date '2026-11-29', null, 'Kim', '')$q$, 'a sale with no tax needs a reason');
select pg_temp.fails($q$select shop.fittings_pos_sale('00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000c1', '[{"product_id":"ps-cap","qty":1,"price_cents":1000}]', null, true, '', '', '[{"kind":"cash","amount_cents":2000}]', 30, date '2026-11-29', null, 'Kim', '')$q$, 'more than the total can''t be taken');
select pg_temp.fails($q$select shop.fittings_pos_sale('00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000c1', '[{"product_id":"ps-cap","qty":1,"price_cents":1000}]', null, true, '', '', '[]', 30, date '2026-11-29', null, 'Kim', '')$q$, 'a balance needs a customer');
select pg_temp.fails($q$select shop.fittings_pos_sale('00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000c1', '[{"product_id":"ps-cap","qty":1,"price_cents":1000}]', '00000000-0000-4000-8000-0000000000a2', true, '', '', '[]', 30, date '2026-11-29', null, 'Kim', '')$q$, 'and that customer must be set up for an account');
select pg_temp.fails($q$select shop.fittings_pos_sale('00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000c1', '[{"product_id":"ps-cap","qty":1,"price_cents":1000}]', '00000000-0000-4000-8000-0000000000a3', true, '', '', '[]', 30, date '2026-11-29', null, 'Kim', '')$q$, 'another dealer''s customer can''t be used');
select pg_temp.fails($q$select shop.fittings_pos_sale('00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000c1', '[{"product_id":"ps-cap","qty":99,"price_cents":1000}]', null, true, '', '', '[]', 30, date '2026-11-29', null, 'Kim', '')$q$, 'more than the shelf holds is refused');
select pg_temp.fails($q$select shop.fittings_pos_sale('00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000c1', '[{"product_id":"nope","qty":1,"price_cents":1000}]', null, true, '', '', '[]', 30, date '2026-11-29', null, 'Kim', '')$q$, 'a part not in the catalog is refused');
select pg_temp.check((select qty = 8 from shop.fittings_onhand where product_id = 'ps-cap' and location_id = '00000000-0000-4000-8000-0000000000c1') and (select count(*) = 1 from shop.fittings_pos_sales), 'a refused sale changes nothing');

-- A farm sale with no tax, part cash, the rest on account.
create temp table r2 as select shop.fittings_pos_sale('00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000c1',
  '[{"product_id":"ps-cap","qty":3,"price_cents":1000}]', '00000000-0000-4000-8000-0000000000a1', false, 'farm', 'Combine parts',
  '[{"kind":"check","amount_cents":1000,"ref":"1042"}]', 30, date '2026-11-29', null, 'Kim', '') as j;
select pg_temp.check((select (j->>'tax_cents')::int = 0 and (j->>'total_cents')::int = 3000 and (j->>'owed_cents')::int = 2000 and j->>'due_on' = '2026-12-14' from r2), 'no tax, and the balance is due by the customer''s own terms (15 days)');
select pg_temp.check((select not s.taxed and s.exempt_reason = 'farm' and s.exempt_note = 'Combine parts' and s.customer_name = 'Acct Farmer' and s.terms_days = 15 from shop.fittings_pos_sales s where s.id = (select (j->>'id')::bigint from r2)), 'the sale keeps why no tax was charged');
select pg_temp.check(shop.fittings_pos_owed('00000000-0000-4000-8000-0000000000a1') = 2000, 'the customer owes the balance');
select pg_temp.fails($q$select shop.fittings_pos_sale('00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000c1', '[{"product_id":"ps-cap","qty":4,"price_cents":1000}]', '00000000-0000-4000-8000-0000000000a1', false, 'farm', '', '[]', 30, date '2026-11-29', null, 'Kim', '')$q$, 'a sale that would pass the credit limit is refused');
create temp table r3 as select shop.fittings_pos_sale('00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000c1',
  '[{"product_id":"ps-tee","qty":1,"price_cents":400}]', '00000000-0000-4000-8000-0000000000a1', true, '', '', '[]', 30, date '2026-11-30', null, 'Kim', '') as j;
select pg_temp.check(shop.fittings_pos_owed('00000000-0000-4000-8000-0000000000a1') = 2430, 'a second invoice adds to what is owed (400 + 30 tax)');

-- Paying on account: oldest invoice first.
select pg_temp.fails($q$select shop.fittings_pos_pay('00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000a1', 'cash', 9999, '', null, 'Kim')$q$, 'more than is owed can''t be taken');
select pg_temp.fails($q$select shop.fittings_pos_pay('00000000-0000-4000-8000-0000000000d2', '00000000-0000-4000-8000-0000000000a1', 'cash', 100, '', null, 'Lee')$q$, 'another dealer can''t take a payment on this customer');
create temp table p1 as select shop.fittings_pos_pay('00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000a1', 'check', 2100, '1050', null, 'Kim') as j;
select pg_temp.check((select jsonb_array_length(j) = 2 and (j->0->>'amount_cents')::int = 2000 and (j->0->>'sale_id')::bigint = (select (j->>'id')::bigint from r2) and (j->1->>'amount_cents')::int = 100 from p1), 'a payment clears the oldest invoice first, then the next');
select pg_temp.check(shop.fittings_pos_owed('00000000-0000-4000-8000-0000000000a1') = 330 and (select bool_and(on_account) from shop.fittings_pos_payments where ref = '1050'), 'what is owed drops, and the money is marked as paid on account');
select pg_temp.fails($q$delete from shop.fittings_pos_payments$q$, 'payments are kept as written');

-- Voiding.
select pg_temp.fails($q$select shop.fittings_pos_void('00000000-0000-4000-8000-0000000000d2', (select (j->>'id')::bigint from r), 'wrong part', null, 'Lee')$q$, 'another dealer can''t void this sale');
select pg_temp.fails($q$select shop.fittings_pos_void('00000000-0000-4000-8000-0000000000d1', (select (j->>'id')::bigint from r), '', null, 'Doc')$q$, 'a void needs a reason');
select shop.fittings_pos_void('00000000-0000-4000-8000-0000000000d1', (select (j->>'id')::bigint from r), 'Rang the wrong part', null, 'Doc');
select pg_temp.check((select qty = 7 from shop.fittings_onhand where product_id = 'ps-cap' and location_id = '00000000-0000-4000-8000-0000000000c1') and (select qty = 9 from shop.fittings_onhand where product_id = 'ps-tee' and location_id = '00000000-0000-4000-8000-0000000000c1'), 'a void puts the parts back on the shelf');
select pg_temp.check((select sum(amount_cents) = 0 and count(*) = 2 from shop.fittings_pos_payments where sale_id = (select (j->>'id')::bigint from r)), 'and writes the money handed back');
select pg_temp.check((select voided_at is not null and voided_by = 'Doc' and void_reason = 'Rang the wrong part' and total_cents = 3224 from shop.fittings_pos_sales where id = (select (j->>'id')::bigint from r)), 'the sale stays on the record, marked void');
select pg_temp.fails($q$select shop.fittings_pos_void('00000000-0000-4000-8000-0000000000d1', (select (j->>'id')::bigint from r), 'again please', null, 'Doc')$q$, 'a sale can''t be voided twice');
select pg_temp.fails($q$update shop.fittings_pos_sales set total_cents = 1$q$, 'a sale''s numbers can''t be changed');
select pg_temp.fails($q$delete from shop.fittings_pos_sales$q$, 'or removed');
select shop.fittings_pos_void('00000000-0000-4000-8000-0000000000d1', (select (j->>'id')::bigint from r3), 'Customer changed mind', null, 'Doc');
select pg_temp.check(shop.fittings_pos_owed('00000000-0000-4000-8000-0000000000a1') = 0, 'a voided invoice is no longer owed, and what was paid on it is handed back');

select pg_temp.check((select bool_and(relrowsecurity) from pg_class where oid in ('shop.fittings_tax_rates'::regclass, 'shop.fittings_pos_customers'::regclass, 'shop.fittings_pos_sales'::regclass, 'shop.fittings_pos_payments'::regclass))
  and not has_table_privilege('anon', 'shop.fittings_pos_sales', 'select') and not has_table_privilege('authenticated', 'shop.fittings_pos_customers', 'select')
  and not has_function_privilege('anon', 'shop.fittings_pos_sale(uuid, uuid, jsonb, uuid, boolean, text, text, jsonb, integer, date, uuid, text, text)', 'execute'), 'only the server can read or write the counter''s records');
do $$ begin raise notice 'all passed'; end $$;
rollback;
