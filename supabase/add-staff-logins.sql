-- ---------------------------------------------------------------------------
-- Named logins for Backroad Iron's own people.
--
-- Until now the back office had one shared password. That password still
-- works and is the only way to manage these logins. Each person can now have
-- their own email and password, as a manager or as staff, so the record
-- shows who did what. What each role may do is decided by the site
-- (lib/staff.ts); this file keeps the logins and the record.
--
-- The record (fittings_staff_events) is kept as written: lines are added,
-- never changed or removed.
--
-- Needs add-operations.sql (for fittings_frozen). Safe to run more than once.
-- ---------------------------------------------------------------------------

create table if not exists shop.fittings_staff_users (
  id uuid primary key default gen_random_uuid(),
  email text not null unique check (email = lower(email) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  name text not null default '',
  -- scrypt: "scrypt$<salt hex>$<hash hex>"
  password_hash text not null check (password_hash like 'scrypt$%'),
  role text not null default 'staff' check (role in ('manager', 'staff')),
  disabled boolean not null default false,
  -- after repeated wrong passwords the login waits a while
  failed_logins integer not null default 0 check (failed_logins >= 0),
  locked_until timestamptz,
  -- Sessions that began before this moment are over. Set when a login is turned
  -- off, so turning it back on doesn't bring an old session back to life.
  sessions_end_at timestamptz,
  created_at timestamptz not null default now(),
  last_login_at timestamptz
);
alter table shop.fittings_staff_users add column if not exists sessions_end_at timestamptz;

create table if not exists shop.fittings_staff_events (
  id bigint generated always as identity primary key,
  -- A login with lines on the record can't be deleted, only turned off.
  user_id uuid references shop.fittings_staff_users(id) on delete restrict,
  user_name text not null default '',
  role text not null default '',
  action text not null,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists fittings_staff_events_recent on shop.fittings_staff_events(id desc);
drop trigger if exists fittings_staff_events_frozen on shop.fittings_staff_events;
create trigger fittings_staff_events_frozen before update on shop.fittings_staff_events
  for each row execute function shop.fittings_frozen();

alter table shop.fittings_staff_users enable row level security;
alter table shop.fittings_staff_events enable row level security;
revoke all on shop.fittings_staff_users, shop.fittings_staff_events from anon, authenticated;
grant select, insert, update on shop.fittings_staff_users to service_role;
grant select, insert on shop.fittings_staff_events to service_role;

notify pgrst, 'reload schema';
