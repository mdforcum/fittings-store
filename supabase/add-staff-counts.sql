-- ---------------------------------------------------------------------------
-- Back-office staff send a count to a manager.
--
-- Setting or correcting a count is a manager's job. When staff find a count
-- that is off, they type what they counted and send it. A manager approves it
-- (the count is set then, with both names in the stock history) or declines
-- it. One waiting count per part and location: a newer one replaces it.
--
-- Needs add-operations.sql and add-staff-logins.sql. Safe to run more than once.
-- ---------------------------------------------------------------------------

create table if not exists shop.fittings_staff_counts (
  id bigint generated always as identity primary key,
  product_id text not null references shop.fittings_products(id) on delete cascade,
  -- null when the shop keeps one count per part, with no locations
  location_id uuid references shop.fittings_locations(id) on delete cascade,
  from_qty integer not null,
  to_qty integer not null check (to_qty between 0 and 100000),
  note text not null default '',
  asked_by uuid references shop.fittings_staff_users(id) on delete set null,
  asked_name text not null default '',
  status text not null default 'pending' check (status in ('pending', 'approved', 'declined')),
  decided_name text not null default '',
  decided_at timestamptz,
  asked_at timestamptz not null default now()
);
create unique index if not exists fittings_staff_counts_one_waiting
  on shop.fittings_staff_counts(product_id, coalesce(location_id, '00000000-0000-0000-0000-000000000000'::uuid)) where status = 'pending';

alter table shop.fittings_staff_counts enable row level security;
revoke all on shop.fittings_staff_counts from anon, authenticated;
grant select, insert, update on shop.fittings_staff_counts to service_role;

notify pgrst, 'reload schema';
