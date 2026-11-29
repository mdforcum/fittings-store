-- Checks for add-pos-customer-records.sql (scratch database with every shop change loaded):
--   psql -v ON_ERROR_STOP=1 -d <scratch> -f supabase/test-pos-customer-records.sql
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

insert into shop.fittings_dealers (id, name, slug) values ('00000000-0000-4000-8000-0000000000d1', 'Rec Dealer One', 'rec-one'), ('00000000-0000-4000-8000-0000000000d2', 'Rec Dealer Two', 'rec-two');
insert into shop.fittings_pos_customers (id, dealer_id, name) values ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000d1', 'Dale Farmer'), ('00000000-0000-4000-8000-0000000000a2', '00000000-0000-4000-8000-0000000000d2', 'Other Customer');

insert into shop.fittings_pos_contacts (dealer_id, customer_id, name, role, can_charge) values ('00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000a1', 'Jo Farmer', 'Son', true);
insert into shop.fittings_pos_customer_machines (dealer_id, customer_id, make, model, year, serial, hours, hours_on) values ('00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000a1', 'New Holland', 'TC33D', 2003, 'G012345', 1850.5, date '2026-11-01');
insert into shop.fittings_pos_customer_notes (dealer_id, customer_id, body, by_name) values ('00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000a1', 'Prefers a call before 7 am', 'Kim');
select pg_temp.check((select count(*) = 1 from shop.fittings_pos_contacts) and (select count(*) = 1 from shop.fittings_pos_customer_machines) and (select count(*) = 1 from shop.fittings_pos_customer_notes), 'a customer has contacts, machines and notes');

select pg_temp.fails($q$insert into shop.fittings_pos_contacts (dealer_id, customer_id, name) values ('00000000-0000-4000-8000-0000000000d2', '00000000-0000-4000-8000-0000000000a1', 'Sneak')$q$, 'a contact can''t be added to another dealer''s customer');
select pg_temp.fails($q$insert into shop.fittings_pos_customer_machines (dealer_id, customer_id, model) values ('00000000-0000-4000-8000-0000000000d2', '00000000-0000-4000-8000-0000000000a1', 'X')$q$, 'nor a machine');
select pg_temp.fails($q$insert into shop.fittings_pos_customer_notes (dealer_id, customer_id, body) values ('00000000-0000-4000-8000-0000000000d2', '00000000-0000-4000-8000-0000000000a1', 'X')$q$, 'nor a note');
select pg_temp.fails($q$update shop.fittings_pos_contacts set customer_id = '00000000-0000-4000-8000-0000000000a2'$q$, 'a contact can''t be moved to another dealer''s customer');
select pg_temp.fails($q$insert into shop.fittings_pos_contacts (dealer_id, customer_id, name) values ('00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000a1', '  ')$q$, 'a contact needs a name');
select pg_temp.fails($q$insert into shop.fittings_pos_customer_machines (dealer_id, customer_id, model) values ('00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000a1', '')$q$, 'a machine needs a model');
select pg_temp.fails($q$insert into shop.fittings_pos_customer_machines (dealer_id, customer_id, model, year) values ('00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000a1', 'X', 1492)$q$, 'a year that can''t be right is refused');
select pg_temp.fails($q$insert into shop.fittings_pos_customer_machines (dealer_id, customer_id, model, hours) values ('00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000a1', 'X', -5)$q$, 'hours below zero are refused');
select pg_temp.fails($q$update shop.fittings_pos_customer_notes set body = 'changed'$q$, 'a note can''t be edited');
select pg_temp.fails($q$delete from shop.fittings_pos_customer_notes$q$, 'or removed');
update shop.fittings_pos_customer_machines set hours = 1900, hours_on = date '2026-11-29';
select pg_temp.check((select hours = 1900 from shop.fittings_pos_customer_machines), 'a machine''s hours can be brought up to date');

select pg_temp.check((select not ok_mail and not ok_email and not ok_text and not ok_backroad and consent_on is null and street = '' from shop.fittings_pos_customers where id = '00000000-0000-4000-8000-0000000000a1'), 'no customer is assumed to have agreed to be contacted');
update shop.fittings_pos_customers set street = '12 County Road 900', city = 'Sullivan', state = 'IL', zip = '61951', ok_mail = true, consent_on = date '2026-11-29', consent_by = 'Kim', consent_how = 'Said yes at the counter' where id = '00000000-0000-4000-8000-0000000000a1';
select pg_temp.check((select ok_mail and not ok_text and consent_by = 'Kim' and zip = '61951' from shop.fittings_pos_customers where id = '00000000-0000-4000-8000-0000000000a1'), 'an address and what the customer agreed to are kept, with who recorded it');
insert into shop.fittings_pos_consent_log (dealer_id, customer_id, ok_mail, ok_email, ok_text, ok_backroad, how, by_name) values ('00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000a1', true, false, false, false, 'Said yes at the counter', 'Kim');
select pg_temp.fails($q$update shop.fittings_pos_consent_log set ok_backroad = true$q$, 'the record of what a customer agreed to can''t be edited');
select pg_temp.fails($q$delete from shop.fittings_pos_consent_log$q$, 'or removed');
select pg_temp.fails($q$delete from shop.fittings_pos_customers where id = '00000000-0000-4000-8000-0000000000a1'$q$, 'a customer with a consent record can''t be erased out from under it');
select pg_temp.check(not has_table_privilege('anon', 'shop.fittings_pos_consent_log', 'select') and (select relrowsecurity from pg_class where oid = 'shop.fittings_pos_consent_log'::regclass), 'only the server can read the consent record');
select pg_temp.check((select bool_and(relrowsecurity) from pg_class where oid in ('shop.fittings_pos_contacts'::regclass, 'shop.fittings_pos_customer_machines'::regclass, 'shop.fittings_pos_customer_notes'::regclass))
  and not has_table_privilege('anon', 'shop.fittings_pos_contacts', 'select') and not has_table_privilege('authenticated', 'shop.fittings_pos_customer_machines', 'select'), 'only the server can read or write them');
do $$ begin raise notice 'all passed'; end $$;
rollback;
