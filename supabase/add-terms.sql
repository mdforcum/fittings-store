-- ---------------------------------------------------------------------------
-- The terms of service (kind 'dealer_agreement') and the staff notice:
-- versioned slots.
--
-- Backroad Iron writes each version (the words come from its attorney; none
-- are supplied here), publishes it, and from then on it is kept exactly as
-- published. Backroad Iron can amend the terms of service from time to time:
-- each new version carries an accept-by date, set when it is published. A
-- dealer's owner accepts for the dealership; each person with a login reads
-- the staff notice and says so. Who accepted which version, and when, is kept
-- as written.
--
--   fittings_terms             one version of one document
--   fittings_terms_accepted    one person's acceptance of one version
--   fittings_terms_publish()   publish a draft: it can never change again
--   fittings_terms_accept()    accept the newest published version
--
-- The dealer page does the locking (lib/terms.ts agreementState): a dealership
-- that has never accepted the terms of service can't use it until an owner
-- does; one that accepted an earlier version keeps working until the newest
-- version's accept-by date, then locks until an owner accepts.
--
-- Needs add-dealer-owners.sql. Safe to run more than once.
-- ---------------------------------------------------------------------------

create table if not exists shop.fittings_terms (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('dealer_agreement', 'staff_notice')),
  -- Numbered when published, 1, 2, 3... per kind. Null on a draft.
  version integer,
  title text not null check (length(btrim(title)) between 1 and 200),
  body text not null check (length(body) <= 100000),
  -- What changed from the version before, in a sentence or two, for the people asked to accept it.
  summary text not null default '' check (length(summary) <= 1000),
  written_by text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  published_at timestamptz,
  published_by text not null default '',
  -- Terms of service only: the last moment a dealership that accepted an earlier version can keep working without accepting this one.
  accept_by timestamptz,
  check ((version is null) = (published_at is null)),
  check (accept_by is null or (kind = 'dealer_agreement' and published_at is not null and accept_by >= published_at)),
  unique (kind, version)
);
-- For a copy of this file run before accept-by dates were added.
alter table shop.fittings_terms add column if not exists accept_by timestamptz;
-- At most one draft per kind.
create unique index if not exists fittings_terms_one_draft on shop.fittings_terms(kind) where published_at is null;

create or replace function shop.fittings_terms_guard()
returns trigger language plpgsql set search_path = shop, public as $$
begin
  if tg_op = 'DELETE' then
    if old.published_at is not null then raise exception 'a published version is kept as written'; end if;
    return old;
  end if;
  if tg_op = 'UPDATE' then
    if old.published_at is not null then raise exception 'a published version is kept as written'; end if;
    if new.kind <> old.kind then raise exception 'a published version is kept as written'; end if;
    -- Only fittings_terms_publish() numbers a version.
    if new.published_at is not null and coalesce(current_setting('shop.terms_publish', true), '') <> 'on' then raise exception 'publish it with fittings_terms_publish'; end if;
    new.created_at := old.created_at;
  else
    if new.published_at is not null or new.version is not null then raise exception 'a new version starts as a draft'; end if;
  end if;
  new.updated_at := now();
  return new;
end; $$;
drop trigger if exists fittings_terms_guard on shop.fittings_terms;
create trigger fittings_terms_guard before insert or update or delete on shop.fittings_terms
  for each row execute function shop.fittings_terms_guard();

create table if not exists shop.fittings_terms_accepted (
  id bigint generated always as identity primary key,
  terms_id bigint not null references shop.fittings_terms(id) on delete restrict,
  dealer_id uuid not null references shop.fittings_dealers(id) on delete restrict,
  user_id uuid not null,
  user_name text not null default '',
  user_email text not null default '',
  -- The dealer agreement is accepted by an owner, for the dealership.
  as_owner boolean not null default false,
  accepted_at timestamptz not null default now(),
  unique (terms_id, user_id)
);
create index if not exists fittings_terms_accepted_dealer on shop.fittings_terms_accepted(dealer_id, terms_id);
drop trigger if exists fittings_terms_accepted_frozen on shop.fittings_terms_accepted;
create trigger fittings_terms_accepted_frozen before update or delete on shop.fittings_terms_accepted
  for each row execute function shop.fittings_frozen();

-- Publish the draft of a kind as the next version. From then on it can't
-- change. For the terms of service, p_days is how many days a dealership that
-- accepted an earlier version has to accept this one (0 to 365).
drop function if exists shop.fittings_terms_publish(text, text);
create or replace function shop.fittings_terms_publish(p_kind text, p_by_name text, p_days integer default 30)
returns integer language plpgsql security definer set search_path = shop, public as $$
declare
  d fittings_terms%rowtype;
  v integer;
begin
  select * into d from fittings_terms where kind = p_kind and published_at is null for update;
  if not found then raise exception 'no draft'; end if;
  if length(btrim(d.body)) = 0 then raise exception 'nothing written'; end if;
  if p_days is null or p_days < 0 or p_days > 365 then raise exception 'days out of range'; end if;
  select coalesce(max(version), 0) + 1 into v from fittings_terms where kind = p_kind;
  perform set_config('shop.terms_publish', 'on', true);
  update fittings_terms set version = v, published_at = now(), published_by = left(coalesce(p_by_name, ''), 80),
    accept_by = case when p_kind = 'dealer_agreement' then now() + make_interval(days => p_days) end
    where id = d.id;
  perform set_config('shop.terms_publish', '', true);
  return v;
end; $$;

-- One person accepts the newest published version of a kind. The dealer
-- agreement needs an owner of the dealership; the staff notice anyone with a
-- login. Accepting the same version twice does nothing.
create or replace function shop.fittings_terms_accept(p_kind text, p_version integer, p_user uuid)
returns bigint language plpgsql security definer set search_path = shop, public as $$
declare
  t fittings_terms%rowtype;
  u record;
  v_id bigint;
begin
  select * into t from fittings_terms where kind = p_kind and published_at is not null order by version desc limit 1;
  if not found then raise exception 'nothing published'; end if;
  -- The page showed a version; if a newer one came out since, it has to be read first.
  if t.version <> p_version then raise exception 'newer version'; end if;
  select id, dealer_id, name, email, is_owner, disabled into u from fittings_dealer_users where id = p_user;
  if not found or u.disabled then raise exception 'not a login'; end if;
  if p_kind = 'dealer_agreement' and not u.is_owner then raise exception 'owner only'; end if;
  select id into v_id from fittings_terms_accepted where terms_id = t.id and user_id = p_user;
  if found then return v_id; end if;
  insert into fittings_terms_accepted (terms_id, dealer_id, user_id, user_name, user_email, as_owner)
    values (t.id, u.dealer_id, p_user, left(coalesce(u.name, ''), 80), left(coalesce(u.email, ''), 120), p_kind = 'dealer_agreement')
    returning id into v_id;
  return v_id;
end; $$;

alter table shop.fittings_terms enable row level security;
alter table shop.fittings_terms_accepted enable row level security;
revoke all on shop.fittings_terms, shop.fittings_terms_accepted from anon, authenticated;
grant select, insert, update, delete on shop.fittings_terms to service_role;
grant select on shop.fittings_terms_accepted to service_role;
revoke all on function shop.fittings_terms_guard() from public, anon, authenticated;
revoke all on function shop.fittings_terms_publish(text, text, integer) from public, anon, authenticated;
revoke all on function shop.fittings_terms_accept(text, integer, uuid) from public, anon, authenticated;
grant execute on function shop.fittings_terms_publish(text, text, integer) to service_role;
grant execute on function shop.fittings_terms_accept(text, integer, uuid) to service_role;

notify pgrst, 'reload schema';
