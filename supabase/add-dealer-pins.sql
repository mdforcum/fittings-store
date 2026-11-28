-- ---------------------------------------------------------------------------
-- PIN switching on a shared scanner.
--
-- A shop's scanner stays signed in to the dealer page. Each person sets a
-- short PIN (with their password) and taps their name and PIN to take over,
-- so every pack, check, count and shipment is kept under the right name.
--
-- The PIN is only good on a device that is already signed in to the same
-- dealer with an email and password; it is never a way in on its own. It is
-- kept hashed, like a password, and wrong tries lock it for a while.
--
-- A PIN is cleared when the person's password is reset, when they are made a
-- manager (a manager's PIN has to be longer) and when their login is turned
-- off, so an old PIN never outlives the change.
--
-- Also: how long a shared scanner sits idle before it asks who is using it.
-- Each dealer sets its own; 0 turns the question off.
--
-- Needs add-dealers.sql and add-dealer-roles.sql. Safe to run more than once.
-- ---------------------------------------------------------------------------

alter table shop.fittings_dealer_users
  add column if not exists pin_hash text,
  add column if not exists pin_failed integer not null default 0,
  add column if not exists pin_locked_until timestamptz,
  add column if not exists pin_set_at timestamptz;

alter table shop.fittings_dealers
  add column if not exists shared_idle_minutes integer not null default 5;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'fittings_dealers_shared_idle_ok') then
    alter table shop.fittings_dealers add constraint fittings_dealers_shared_idle_ok check (shared_idle_minutes between 0 and 240);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'fittings_dealer_users_pin_failed_ok') then
    alter table shop.fittings_dealer_users add constraint fittings_dealer_users_pin_failed_ok check (pin_failed >= 0);
  end if;
end $$;

create or replace function shop.fittings_dealer_pin_reset()
returns trigger language plpgsql set search_path = shop, public as $$
begin
  if new.password_hash is distinct from old.password_hash
     or (new.role = 'manager' and old.role is distinct from 'manager')
     or (new.disabled and not old.disabled) then
    new.pin_hash := null;
    new.pin_failed := 0;
    new.pin_locked_until := null;
    new.pin_set_at := null;
  end if;
  return new;
end; $$;

drop trigger if exists fittings_dealer_users_pin_reset on shop.fittings_dealer_users;
create trigger fittings_dealer_users_pin_reset before update on shop.fittings_dealer_users
  for each row execute function shop.fittings_dealer_pin_reset();

revoke all on function shop.fittings_dealer_pin_reset() from public, anon, authenticated;

notify pgrst, 'reload schema';
