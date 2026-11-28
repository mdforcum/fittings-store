-- ---------------------------------------------------------------------------
-- Every dealer has an owner login.
--
-- An owner is a manager who can also manage the dealership's own logins from
-- the dealer page: add a person, set a new password, change a role, turn a
-- login off or on, and make another manager an owner too.
--
-- The rules kept here, whatever page or tool makes the change:
--   * an owner is always a manager;
--   * a dealer's first login is its owner;
--   * a dealer with logins switched on always has at least one owner switched
--     on: the last one can't be turned off, demoted or have "owner" removed
--     until another manager is made an owner.
-- Turning a login off also ends its open sessions for good (sessions_end_at).
--
-- For dealers that already have logins and no owner, the longest-standing
-- manager switched on becomes the owner (or, with no manager, the
-- longest-standing login switched on, who is made a manager).
--
-- Needs add-operations.sql and add-dealer-roles.sql. Safe to run more than once.
-- ---------------------------------------------------------------------------

alter table shop.fittings_dealer_users add column if not exists is_owner boolean not null default false;
-- Sessions that began before this moment are over. Set when a login is turned
-- off, so turning it back on doesn't bring an old session back to life.
alter table shop.fittings_dealer_users add column if not exists sessions_end_at timestamptz;

-- True when the dealer has an owner switched on, other than the login given.
create or replace function shop.fittings_dealer_has_owner(p_dealer uuid, p_except uuid)
returns boolean language sql stable set search_path = shop, public as $$
  select exists (select 1 from fittings_dealer_users where dealer_id = p_dealer and is_owner and not disabled and id is distinct from p_except);
$$;

create or replace function shop.fittings_dealer_owner_rules()
returns trigger language plpgsql set search_path = shop, public as $$
begin
  if tg_op = 'DELETE' then
    -- The whole dealer is going: nothing to keep an owner for.
    if not exists (select 1 from fittings_dealers where id = old.dealer_id) then return old; end if;
    if old.is_owner and not old.disabled and not fittings_dealer_has_owner(old.dealer_id, old.id)
       and exists (select 1 from fittings_dealer_users where dealer_id = old.dealer_id and not disabled and id <> old.id) then
      raise exception 'last owner';
    end if;
    return old;
  end if;
  if tg_op = 'INSERT' then
    -- A dealer's first login switched on is its owner.
    if not new.disabled and not fittings_dealer_has_owner(new.dealer_id, new.id) then
      new.is_owner := true;
      new.role := 'manager';
    end if;
  end if;
  if new.is_owner and new.role <> 'manager' then raise exception 'owner must be a manager'; end if;
  if tg_op = 'UPDATE' and old.is_owner and not old.disabled and (not new.is_owner or new.disabled)
     and not fittings_dealer_has_owner(old.dealer_id, old.id) then
    raise exception 'last owner';
  end if;
  return new;
end; $$;

drop trigger if exists fittings_dealer_users_owner on shop.fittings_dealer_users;
create trigger fittings_dealer_users_owner before insert or update or delete on shop.fittings_dealer_users
  for each row execute function shop.fittings_dealer_owner_rules();

-- Dealers that already have logins and no owner get one.
with pick as (
  select distinct on (u.dealer_id) u.id
  from shop.fittings_dealer_users u
  where not u.disabled and not shop.fittings_dealer_has_owner(u.dealer_id, null)
  order by u.dealer_id, (u.role = 'manager') desc, u.created_at, u.id
)
update shop.fittings_dealer_users u set is_owner = true, role = 'manager' from pick where u.id = pick.id;

revoke all on function shop.fittings_dealer_owner_rules() from public, anon, authenticated;
revoke all on function shop.fittings_dealer_has_owner(uuid, uuid) from public, anon, authenticated;
grant execute on function shop.fittings_dealer_has_owner(uuid, uuid) to service_role;

notify pgrst, 'reload schema';
