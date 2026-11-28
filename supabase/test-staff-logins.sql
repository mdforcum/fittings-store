-- Checks for add-staff-logins.sql (scratch database with every shop change loaded):
--   psql -v ON_ERROR_STOP=1 -d <scratch> -f supabase/test-staff-logins.sql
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

insert into shop.fittings_staff_users (email, name, password_hash) values ('kim@bri.example', 'Kim', 'scrypt$aa$bb');
select pg_temp.check((select role = 'staff' and not disabled and failed_logins = 0 and sessions_end_at is null from shop.fittings_staff_users), 'a new login starts as staff, switched on');
select pg_temp.fails($q$insert into shop.fittings_staff_users (email, password_hash) values ('kim@bri.example', 'scrypt$aa$bb')$q$, 'one login per email');
select pg_temp.fails($q$insert into shop.fittings_staff_users (email, password_hash) values ('Kim2@Bri.example', 'scrypt$aa$bb')$q$, 'emails are kept in small letters');
select pg_temp.fails($q$insert into shop.fittings_staff_users (email, password_hash) values ('not-an-email', 'scrypt$aa$bb')$q$, 'an email has to look like one');
select pg_temp.fails($q$insert into shop.fittings_staff_users (email, password_hash) values ('lee@bri.example', 'hunter2')$q$, 'a password is only ever kept hashed');
select pg_temp.fails($q$update shop.fittings_staff_users set role = 'owner'$q$, 'nobody is made owner in the table');
update shop.fittings_staff_users set role = 'manager';
select pg_temp.check((select role = 'manager' from shop.fittings_staff_users), 'a login can be made a manager');

insert into shop.fittings_staff_events (user_id, user_name, role, action, detail) select id, name, role, 'order.return', '{"order_id":"o-1"}' from shop.fittings_staff_users;
select pg_temp.fails($q$update shop.fittings_staff_events set user_name = 'Someone else'$q$, 'a line on the record can''t be changed');
select pg_temp.check(not has_table_privilege('service_role', 'shop.fittings_staff_events', 'delete') and not has_table_privilege('service_role', 'shop.fittings_staff_events', 'update'), 'the site''s server can''t remove or rewrite the record');
select pg_temp.check(has_table_privilege('service_role', 'shop.fittings_staff_events', 'insert') and has_table_privilege('service_role', 'shop.fittings_staff_users', 'update'), 'it can add to the record and keep the logins');
select pg_temp.check(not has_table_privilege('anon', 'shop.fittings_staff_users', 'select') and not has_table_privilege('authenticated', 'shop.fittings_staff_events', 'select'), 'the public can read neither');
select pg_temp.check((select bool_and(relrowsecurity) from pg_class where oid in ('shop.fittings_staff_users'::regclass, 'shop.fittings_staff_events'::regclass)), 'row security is on for both');
select pg_temp.fails($q$delete from shop.fittings_staff_users$q$, 'a login with lines on the record can''t be deleted, only turned off');
update shop.fittings_staff_users set disabled = true;
select pg_temp.check((select count(*) = 1 and bool_and(user_name = 'Kim') from shop.fittings_staff_events), 'the record stays, with the name kept');
do $$ begin raise notice 'all passed'; end $$;
rollback;
