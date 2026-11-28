-- Checks for add-dealer-pins.sql (scratch database with every shop change loaded):
--   psql -v ON_ERROR_STOP=1 -d <scratch> -f supabase/test-dealer-pins.sql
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

insert into shop.fittings_dealers (id, name, slug) values ('00000000-0000-4000-8000-0000000000d1', 'Pin Test Dealer', 'pin-test');
insert into shop.fittings_dealer_users (id, dealer_id, email, name, password_hash, role) values
  -- A dealer's first login is its owner (add-dealer-owners.sql), so the boss comes first.
  ('00000000-0000-4000-8000-0000000000a0', '00000000-0000-4000-8000-0000000000d1', 'boss@pin.example', 'Boss', 'scrypt$00$11', 'manager'),
  ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000d1', 'sam@pin.example', 'Sam', 'scrypt$aa$bb', 'worker'),
  ('00000000-0000-4000-8000-0000000000a2', '00000000-0000-4000-8000-0000000000d1', 'doc@pin.example', 'Doc', 'scrypt$cc$dd', 'manager');

select pg_temp.check((select pin_hash is null and pin_failed = 0 and pin_locked_until is null from shop.fittings_dealer_users where email = 'sam@pin.example'), 'a login starts with no PIN');
select pg_temp.check((select shared_idle_minutes = 5 from shop.fittings_dealers where slug = 'pin-test'), 'a shared scanner asks after 5 idle minutes unless the dealer says otherwise');
select pg_temp.fails($q$update shop.fittings_dealers set shared_idle_minutes = -1 where slug = 'pin-test'$q$, 'idle minutes can''t go below zero');
select pg_temp.fails($q$update shop.fittings_dealers set shared_idle_minutes = 241 where slug = 'pin-test'$q$, 'idle minutes stop at four hours');
update shop.fittings_dealers set shared_idle_minutes = 0 where slug = 'pin-test';
select pg_temp.check((select shared_idle_minutes = 0 from shop.fittings_dealers where slug = 'pin-test'), '0 turns the question off');
select pg_temp.fails($q$update shop.fittings_dealer_users set pin_failed = -1 where email = 'sam@pin.example'$q$, 'wrong tries can''t go below zero');

-- Setting a PIN, counting wrong tries and locking leave the PIN alone.
update shop.fittings_dealer_users set pin_hash = 'scrypt$11$22', pin_set_at = now() where email in ('sam@pin.example', 'doc@pin.example');
update shop.fittings_dealer_users set pin_failed = 3 where email = 'sam@pin.example';
update shop.fittings_dealer_users set pin_failed = 0, pin_locked_until = now() + interval '15 minutes' where email = 'sam@pin.example';
update shop.fittings_dealer_users set last_login_at = now(), name = 'Sam P' where email = 'sam@pin.example';
select pg_temp.check((select pin_hash = 'scrypt$11$22' and pin_locked_until is not null from shop.fittings_dealer_users where email = 'sam@pin.example'), 'everyday changes keep the PIN and its lock');

-- A password reset clears the PIN and its lock.
update shop.fittings_dealer_users set password_hash = 'scrypt$ee$ff' where email = 'sam@pin.example';
select pg_temp.check((select pin_hash is null and pin_failed = 0 and pin_locked_until is null and pin_set_at is null from shop.fittings_dealer_users where email = 'sam@pin.example'), 'a password reset clears the PIN');
select pg_temp.check((select pin_hash = 'scrypt$11$22' from shop.fittings_dealer_users where email = 'doc@pin.example'), 'and only that person''s PIN');

-- Being made a manager clears the PIN (a manager's PIN has to be longer); being made a worker keeps it.
update shop.fittings_dealer_users set pin_hash = 'scrypt$11$22' where email = 'sam@pin.example';
update shop.fittings_dealer_users set role = 'manager' where email = 'sam@pin.example';
select pg_temp.check((select pin_hash is null from shop.fittings_dealer_users where email = 'sam@pin.example'), 'being made a manager clears the PIN');
update shop.fittings_dealer_users set role = 'worker' where email = 'doc@pin.example';
select pg_temp.check((select pin_hash = 'scrypt$11$22' from shop.fittings_dealer_users where email = 'doc@pin.example'), 'being made a worker keeps it');
update shop.fittings_dealer_users set role = 'manager', pin_hash = 'scrypt$33$44' where email = 'sam@pin.example';
select pg_temp.check((select pin_hash = 'scrypt$33$44' from shop.fittings_dealer_users where email = 'sam@pin.example'), 'a manager can then set a new one');

-- Turning a login off clears the PIN; turning it back on doesn't bring it back.
update shop.fittings_dealer_users set disabled = true where email = 'doc@pin.example';
select pg_temp.check((select pin_hash is null from shop.fittings_dealer_users where email = 'doc@pin.example'), 'turning a login off clears the PIN');
update shop.fittings_dealer_users set disabled = false where email = 'doc@pin.example';
select pg_temp.check((select pin_hash is null from shop.fittings_dealer_users where email = 'doc@pin.example'), 'turning it back on leaves the PIN cleared');

select pg_temp.check(not has_function_privilege('anon', 'shop.fittings_dealer_pin_reset()', 'execute'), 'the public can''t call the reset');
do $$ begin raise notice 'all passed'; end $$;
rollback;
