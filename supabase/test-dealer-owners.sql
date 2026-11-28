-- Checks for add-dealer-owners.sql (scratch database with every shop change loaded):
--   psql -v ON_ERROR_STOP=1 -d <scratch> -f supabase/test-dealer-owners.sql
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
create or replace function pg_temp.u(e text) returns shop.fittings_dealer_users language sql as $$ select * from shop.fittings_dealer_users where email = e $$;

insert into shop.fittings_dealers (id, name, slug) values ('00000000-0000-4000-8000-0000000000d1', 'Owner Test Dealer', 'owner-test'), ('00000000-0000-4000-8000-0000000000d2', 'Second Dealer', 'owner-test-2');
insert into shop.fittings_dealer_users (dealer_id, email, name, password_hash, role) values ('00000000-0000-4000-8000-0000000000d1', 'first@own.example', 'First', 'scrypt$aa$bb', 'worker');
select pg_temp.check((select is_owner and role = 'manager' from pg_temp.u('first@own.example')), 'a dealer''s first login is its owner, and a manager');
insert into shop.fittings_dealer_users (dealer_id, email, name, password_hash, role) values
  ('00000000-0000-4000-8000-0000000000d1', 'sam@own.example', 'Sam', 'scrypt$aa$bb', 'worker'),
  ('00000000-0000-4000-8000-0000000000d1', 'max@own.example', 'Max', 'scrypt$aa$bb', 'manager');
select pg_temp.check((select not is_owner and role = 'worker' from pg_temp.u('sam@own.example')) and (select not is_owner from pg_temp.u('max@own.example')), 'later logins are not owners unless made one');

select pg_temp.fails($q$update shop.fittings_dealer_users set is_owner = true where email = 'sam@own.example'$q$, 'a worker can''t be an owner');
select pg_temp.fails($q$update shop.fittings_dealer_users set disabled = true where email = 'first@own.example'$q$, 'the only owner can''t be turned off');
select pg_temp.fails($q$update shop.fittings_dealer_users set is_owner = false where email = 'first@own.example'$q$, 'nor have owner removed');
select pg_temp.fails($q$update shop.fittings_dealer_users set role = 'worker' where email = 'first@own.example'$q$, 'nor be made a worker');
select pg_temp.fails($q$delete from shop.fittings_dealer_users where email = 'first@own.example'$q$, 'nor be deleted while others still use the page');
update shop.fittings_dealer_users set name = 'First One', last_login_at = now(), failed_logins = 2 where email = 'first@own.example';
select pg_temp.check((select name = 'First One' and is_owner from pg_temp.u('first@own.example')), 'everyday changes to the owner are fine');

update shop.fittings_dealer_users set is_owner = true where email = 'max@own.example';
select pg_temp.check((select is_owner from pg_temp.u('max@own.example')), 'a manager can be made an owner too');
update shop.fittings_dealer_users set disabled = true where email = 'first@own.example';
select pg_temp.check((select disabled from pg_temp.u('first@own.example')), 'with a second owner, the first can be turned off');
select pg_temp.fails($q$update shop.fittings_dealer_users set is_owner = false where email = 'max@own.example'$q$, 'an owner who is turned off doesn''t count: the one left is the last');
select pg_temp.fails($q$update shop.fittings_dealer_users set disabled = true where email = 'max@own.example'$q$, 'so that one can''t be turned off either');
update shop.fittings_dealer_users set disabled = false where email = 'first@own.example';
update shop.fittings_dealer_users set is_owner = false where email = 'max@own.example';
select pg_temp.check((select not is_owner and role = 'manager' from pg_temp.u('max@own.example')), 'with the first back on, owner can be removed from the other; they stay a manager');

-- Each dealer stands on its own.
insert into shop.fittings_dealer_users (dealer_id, email, name, password_hash) values ('00000000-0000-4000-8000-0000000000d2', 'solo@own2.example', 'Solo', 'scrypt$aa$bb');
select pg_temp.check((select is_owner from pg_temp.u('solo@own2.example')), 'another dealer''s first login is that dealer''s owner');
select pg_temp.fails($q$update shop.fittings_dealer_users set disabled = true where email = 'solo@own2.example'$q$, 'an owner at one dealer doesn''t cover another');

-- A dealer left with no owner (as before this change) gets one when the file runs again.
alter table shop.fittings_dealer_users disable trigger fittings_dealer_users_owner;
update shop.fittings_dealer_users set is_owner = false, role = case email when 'max@own.example' then 'manager' else 'worker' end where dealer_id = '00000000-0000-4000-8000-0000000000d1';
update shop.fittings_dealer_users set is_owner = false, role = 'worker' where email = 'solo@own2.example';
alter table shop.fittings_dealer_users enable trigger fittings_dealer_users_owner;
with pick as (
  select distinct on (u.dealer_id) u.id from shop.fittings_dealer_users u
  where not u.disabled and not shop.fittings_dealer_has_owner(u.dealer_id, null)
  order by u.dealer_id, (u.role = 'manager') desc, u.created_at, u.id
)
update shop.fittings_dealer_users u set is_owner = true, role = 'manager' from pick where u.id = pick.id;
select pg_temp.check((select is_owner from pg_temp.u('max@own.example')) and (select count(*) = 1 from shop.fittings_dealer_users where dealer_id = '00000000-0000-4000-8000-0000000000d1' and is_owner), 'where there is a manager, the manager becomes the owner');
select pg_temp.check((select is_owner and role = 'manager' from pg_temp.u('solo@own2.example')), 'where there is none, the longest-standing login is made a manager and the owner');

-- Removing a whole dealer still works.
delete from shop.fittings_dealers where id = '00000000-0000-4000-8000-0000000000d2';
select pg_temp.check((select count(*) = 0 from shop.fittings_dealer_users where email = 'solo@own2.example'), 'removing a dealer removes its logins, owner and all');
select pg_temp.check(not has_function_privilege('anon', 'shop.fittings_dealer_has_owner(uuid, uuid)', 'execute'), 'the public can''t ask who has an owner');
do $$ begin raise notice 'all passed'; end $$;
rollback;
