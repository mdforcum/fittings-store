-- Checks for add-return-checks.sql (scratch database with every shop change loaded):
--   psql -v ON_ERROR_STOP=1 -d <scratch> -f supabase/test-return-checks.sql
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

insert into shop.fittings_dealers (id, name, slug) values ('00000000-0000-4000-8000-0000000000d1', 'Return Test Dealer', 'return-test'), ('00000000-0000-4000-8000-0000000000d2', 'Other Dealer', 'other-test');
insert into shop.fittings_locations (id, name, kind, dealer_id, code) values ('00000000-0000-4000-8000-0000000000c1', 'Return shop', 'store', '00000000-0000-4000-8000-0000000000d1', 'RTS');
insert into shop.fittings_dealer_users (id, dealer_id, email, name, password_hash, role) values
  -- A dealer's first login is its owner (add-dealer-owners.sql), so the manager comes first.
  ('00000000-0000-4000-8000-0000000000a2', '00000000-0000-4000-8000-0000000000d1', 'doc@ret.example', 'Doc', 'scrypt$cc$dd', 'manager'),
  ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000d1', 'sam@ret.example', 'Sam', 'scrypt$aa$bb', 'worker'),
  ('00000000-0000-4000-8000-0000000000a3', '00000000-0000-4000-8000-0000000000d2', 'eve@other.example', 'Eve', 'scrypt$ee$ff', 'manager');
insert into shop.fittings_orders (id, status, ship_method) values ('00000000-0000-4000-8000-0000000000f1', 'shipped', 'parcel');
insert into shop.fittings_return_checks (order_id, dealer_id, location_id, lines, reason)
  values ('00000000-0000-4000-8000-0000000000f1', '00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000c1',
          '[{"product_id":"a","name":"Cap","part_number":"C-1","qty":2},{"product_id":"b","name":"Tee","part_number":"T-1","qty":1}]', 'Wrong size');
select pg_temp.check((select status = 'waiting' and result = '[]'::jsonb from shop.fittings_return_checks), 'an ask starts out waiting');
select pg_temp.fails($q$insert into shop.fittings_return_checks (order_id, dealer_id, location_id, lines) values ('00000000-0000-4000-8000-0000000000f1', '00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000c1', '[]')$q$,
  'one open ask per order and location');
select pg_temp.fails($q$update shop.fittings_return_checks set status = 'lost'$q$, 'only the known statuses');

create or replace function pg_temp.decide(u text, res text, note text default '') returns void language sql as $$
  select shop.fittings_return_check_decide((select id from shop.fittings_return_checks limit 1), u::uuid, res::jsonb, note);
$$;
select pg_temp.fails($q$select pg_temp.decide('00000000-0000-4000-8000-0000000000a1', '[{"product_id":"a","qty_back":2,"restock":true},{"product_id":"b","qty_back":1,"restock":true}]')$q$, 'a worker can''t check a return');
select pg_temp.fails($q$select pg_temp.decide('00000000-0000-4000-8000-0000000000a3', '[{"product_id":"a","qty_back":2,"restock":true},{"product_id":"b","qty_back":1,"restock":true}]')$q$, 'another dealer''s manager can''t either');
select pg_temp.fails($q$select pg_temp.decide('00000000-0000-4000-8000-0000000000a2', '[{"product_id":"a","qty_back":2,"restock":true}]')$q$, 'every part asked about needs an answer');
select pg_temp.fails($q$select pg_temp.decide('00000000-0000-4000-8000-0000000000a2', '[{"product_id":"a","qty_back":3,"restock":true},{"product_id":"b","qty_back":1,"restock":true}]')$q$, 'no more can come back than were asked about');
select pg_temp.fails($q$select pg_temp.decide('00000000-0000-4000-8000-0000000000a2', '[{"product_id":"a","qty_back":-1,"restock":true},{"product_id":"b","qty_back":1,"restock":true}]')$q$, 'not less than none');
select pg_temp.fails($q$select pg_temp.decide('00000000-0000-4000-8000-0000000000a2', '[{"product_id":"a","qty_back":"two","restock":true},{"product_id":"b","qty_back":1,"restock":true}]')$q$, 'a count has to be a number');
select pg_temp.check((select status = 'waiting' from shop.fittings_return_checks), 'a refused check changes nothing');
select pg_temp.check((select count(*) = 0 from shop.fittings_onhand where location_id = '00000000-0000-4000-8000-0000000000c1'), 'and puts nothing on the shelf');

select pg_temp.decide('00000000-0000-4000-8000-0000000000a2', '[{"product_id":"a","qty_back":1,"restock":true},{"product_id":"b","qty_back":0,"restock":true},{"product_id":"zzz","qty_back":9,"restock":true}]', '  One cap came back, box opened  ');
select pg_temp.check((select status = 'checked' and decided_name = 'Doc' and decided_at is not null and dealer_note = 'One cap came back, box opened' from shop.fittings_return_checks), 'the manager''s check is kept with their name and note');
select pg_temp.check((select result = '[{"product_id":"a","qty_back":1,"restock":true},{"product_id":"b","qty_back":0,"restock":false}]'::jsonb from shop.fittings_return_checks),
  'the answer covers only the parts asked about, and nothing that didn''t come back is restocked');
select pg_temp.check((select count(*) = 1 and bool_and(user_name = 'Doc' and detail = '{"back":1,"asked":3,"restocked":1}'::jsonb) from shop.fittings_dealer_events where action = 'return_checked'), 'the check is on the dealer''s activity record');
select pg_temp.check((select qty = 1 from shop.fittings_onhand where product_id = 'a' and location_id = '00000000-0000-4000-8000-0000000000c1'), 'the part fit to sell is back on the dealer''s shelf count');
select pg_temp.check((select count(*) = 0 from shop.fittings_onhand where product_id = 'b' and location_id = '00000000-0000-4000-8000-0000000000c1'), 'the part that didn''t come back is not');
select pg_temp.check((select count(*) = 1 and bool_and(delta = 1 and kind = 'return' and order_id = '00000000-0000-4000-8000-0000000000f1' and note = 'Return checked by Doc') from shop.fittings_stock_moves where location_id = '00000000-0000-4000-8000-0000000000c1'),
  'the stock history says why the count went up');
select pg_temp.fails($q$select pg_temp.decide('00000000-0000-4000-8000-0000000000a2', '[{"product_id":"a","qty_back":2,"restock":true},{"product_id":"b","qty_back":1,"restock":true}]')$q$, 'a check can''t be answered twice');

update shop.fittings_return_checks set status = 'done', closed_at = now();
insert into shop.fittings_return_checks (order_id, dealer_id, location_id, lines) values ('00000000-0000-4000-8000-0000000000f1', '00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000c1', '[{"product_id":"b","name":"Tee","part_number":"T-1","qty":1}]');
select pg_temp.check((select count(*) = 2 from shop.fittings_return_checks), 'once one is done, a later return on the same order can be asked about');
select pg_temp.check((select relrowsecurity from pg_class where oid = 'shop.fittings_return_checks'::regclass) and not has_function_privilege('anon', 'shop.fittings_return_check_decide(bigint, uuid, jsonb, text)', 'execute'), 'only the site''s server can read it or answer');
do $$ begin raise notice 'all passed'; end $$;
rollback;
