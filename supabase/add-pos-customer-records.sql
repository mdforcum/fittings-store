-- Fuller customer records at the dealer counter: the people on an account,
-- the machines a customer owns, and notes about them.
--
--   fittings_pos_contacts           people who buy for a customer; whether each may charge to the account
--   fittings_pos_customer_machines  what the customer runs: make, model, year, serial number, hours
--   fittings_pos_customer_notes     dated notes, kept as written
--
-- It also gives a customer a proper mailing address (street, city, state, ZIP)
-- and records how they agreed to be contacted about offers: by mail, email or
-- text, and whether they agreed that the dealer may share their details with
-- Backroad Iron. That is the only sharing there is: a dealer's customers go to
-- Backroad Iron when the customer agreed, and to nobody else.
-- Nothing is assumed: every box starts unticked. A tick is kept with the day,
-- who recorded it and how the customer agreed, and every change (a yes or a
-- taking back) is written to fittings_pos_consent_log, kept as written.
--
-- A dealer sees only its own. Service work orders will hang off the customer
-- and the machine.
--
-- Needs add-pos.sql. Safe to run more than once.

alter table shop.fittings_pos_customers
  add column if not exists street text not null default '',
  add column if not exists city text not null default '',
  add column if not exists state text not null default '',
  add column if not exists zip text not null default '',
  add column if not exists ok_mail boolean not null default false,
  add column if not exists ok_email boolean not null default false,
  add column if not exists ok_text boolean not null default false,
  -- The customer agreed that this dealer may share their details with Backroad Iron, and to hear from Backroad Iron.
  add column if not exists ok_backroad boolean not null default false,
  add column if not exists consent_on date,
  add column if not exists consent_by text not null default '',
  add column if not exists consent_how text not null default '';

-- Every change to what a customer agreed to: what it was after the change, who recorded it, and how.
create table if not exists shop.fittings_pos_consent_log (
  id bigint generated always as identity primary key,
  dealer_id uuid not null references shop.fittings_dealers(id) on delete restrict,
  customer_id uuid not null references shop.fittings_pos_customers(id) on delete restrict,
  ok_mail boolean not null,
  ok_email boolean not null,
  ok_text boolean not null,
  ok_backroad boolean not null,
  how text not null default '',
  -- The words the person at the counter was shown when they recorded it.
  wording text not null default '',
  by_name text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists fittings_pos_consent_log_customer on shop.fittings_pos_consent_log(customer_id, id desc);
drop trigger if exists fittings_pos_consent_log_frozen on shop.fittings_pos_consent_log;
create trigger fittings_pos_consent_log_frozen before update or delete on shop.fittings_pos_consent_log for each row execute function shop.fittings_frozen();

create table if not exists shop.fittings_pos_contacts (
  id uuid primary key default gen_random_uuid(),
  dealer_id uuid not null references shop.fittings_dealers(id) on delete restrict,
  customer_id uuid not null references shop.fittings_pos_customers(id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 120),
  role text not null default '',
  phone text not null default '',
  email text not null default '',
  -- May put a sale on the customer's account.
  can_charge boolean not null default false,
  note text not null default '',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists fittings_pos_contacts_customer on shop.fittings_pos_contacts(customer_id);

create table if not exists shop.fittings_pos_customer_machines (
  id uuid primary key default gen_random_uuid(),
  dealer_id uuid not null references shop.fittings_dealers(id) on delete restrict,
  customer_id uuid not null references shop.fittings_pos_customers(id) on delete cascade,
  make text not null default '',
  model text not null check (length(btrim(model)) between 1 and 120),
  year integer check (year between 1900 and 2100),
  serial text not null default '',
  -- What the customer calls it: "the loader tractor", unit 12.
  nickname text not null default '',
  hours numeric(9,1) check (hours >= 0),
  hours_on date,
  note text not null default '',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists fittings_pos_customer_machines_customer on shop.fittings_pos_customer_machines(customer_id);
create index if not exists fittings_pos_customer_machines_serial on shop.fittings_pos_customer_machines(dealer_id, lower(serial)) where serial <> '';

create table if not exists shop.fittings_pos_customer_notes (
  id bigint generated always as identity primary key,
  dealer_id uuid not null references shop.fittings_dealers(id) on delete restrict,
  customer_id uuid not null references shop.fittings_pos_customers(id) on delete cascade,
  body text not null check (length(btrim(body)) between 1 and 1000),
  by_name text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists fittings_pos_customer_notes_customer on shop.fittings_pos_customer_notes(customer_id, id desc);
-- A note is kept as written (it goes only if the whole customer is removed).
create or replace function shop.fittings_pos_note_frozen()
returns trigger language plpgsql set search_path = shop, public as $$
begin
  if tg_op = 'UPDATE' then raise exception 'this record is kept as written'; end if;
  if exists (select 1 from fittings_pos_customers where id = old.customer_id) then raise exception 'this record is kept as written'; end if;
  return old;
end; $$;
drop trigger if exists fittings_pos_customer_notes_frozen on shop.fittings_pos_customer_notes;
create trigger fittings_pos_customer_notes_frozen before update or delete on shop.fittings_pos_customer_notes for each row execute function shop.fittings_pos_note_frozen();

-- A contact, machine or note always belongs to the same dealer as its customer.
create or replace function shop.fittings_pos_record_dealer()
returns trigger language plpgsql set search_path = shop, public as $$
begin
  if not exists (select 1 from fittings_pos_customers c where c.id = new.customer_id and c.dealer_id = new.dealer_id) then
    raise exception 'not your customer';
  end if;
  return new;
end; $$;
drop trigger if exists fittings_pos_contacts_dealer on shop.fittings_pos_contacts;
create trigger fittings_pos_contacts_dealer before insert or update on shop.fittings_pos_contacts for each row execute function shop.fittings_pos_record_dealer();
drop trigger if exists fittings_pos_customer_machines_dealer on shop.fittings_pos_customer_machines;
create trigger fittings_pos_customer_machines_dealer before insert or update on shop.fittings_pos_customer_machines for each row execute function shop.fittings_pos_record_dealer();
drop trigger if exists fittings_pos_customer_notes_dealer on shop.fittings_pos_customer_notes;
create trigger fittings_pos_customer_notes_dealer before insert on shop.fittings_pos_customer_notes for each row execute function shop.fittings_pos_record_dealer();

alter table shop.fittings_pos_contacts enable row level security;
alter table shop.fittings_pos_customer_machines enable row level security;
alter table shop.fittings_pos_customer_notes enable row level security;
alter table shop.fittings_pos_consent_log enable row level security;
revoke all on shop.fittings_pos_consent_log from anon, authenticated;
grant select, insert on shop.fittings_pos_consent_log to service_role;
revoke all on shop.fittings_pos_contacts, shop.fittings_pos_customer_machines, shop.fittings_pos_customer_notes from anon, authenticated;
grant select, insert, update on shop.fittings_pos_contacts, shop.fittings_pos_customer_machines to service_role;
grant select, insert on shop.fittings_pos_customer_notes to service_role;
revoke all on function shop.fittings_pos_note_frozen() from public, anon, authenticated;
revoke all on function shop.fittings_pos_record_dealer() from public, anon, authenticated;

notify pgrst, 'reload schema';
