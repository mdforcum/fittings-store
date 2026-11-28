-- ---------------------------------------------------------------------------
-- A dealer checks a return before Backroad Iron refunds it.
--
-- When parts that came off a dealer's shelf are coming back, Backroad Iron
-- asks that dealer to check them. The dealer's manager says how many came
-- back and whether each is fit to sell again. Parts fit to sell go back on
-- that dealer's shelf count right then, with a line in the stock history.
-- Backroad Iron then does the refund, and the dealer's statement changes at
-- that point, as it always has. The refund itself never moves to the dealer.
--
-- One open ask per order and location. Who asked for what, who checked it and
-- when stay on the row, and the check goes on the dealer's activity record.
--
-- Needs add-operations.sql and add-dealer-roles.sql. Safe to run more than once.
-- ---------------------------------------------------------------------------

create table if not exists shop.fittings_return_checks (
  id bigint generated always as identity primary key,
  order_id uuid not null references shop.fittings_orders(id) on delete cascade,
  dealer_id uuid not null references shop.fittings_dealers(id) on delete cascade,
  location_id uuid not null references shop.fittings_locations(id) on delete cascade,
  -- What Backroad Iron expects back: [{product_id, name, part_number, qty}]
  lines jsonb not null,
  reason text not null default '',
  status text not null default 'waiting' check (status in ('waiting', 'checked', 'done', 'cancelled')),
  -- What the dealer found: [{product_id, qty_back, restock}]
  result jsonb not null default '[]'::jsonb,
  dealer_note text not null default '',
  decided_by uuid references shop.fittings_dealer_users(id) on delete set null,
  decided_name text not null default '',
  decided_at timestamptz,
  asked_at timestamptz not null default now(),
  closed_at timestamptz
);
create unique index if not exists fittings_return_checks_one_open on shop.fittings_return_checks(order_id, location_id) where status in ('waiting', 'checked');
create index if not exists fittings_return_checks_dealer on shop.fittings_return_checks(dealer_id, status);

alter table shop.fittings_return_checks enable row level security;
revoke all on shop.fittings_return_checks from anon, authenticated;
grant select, insert, update on shop.fittings_return_checks to service_role;

-- The dealer's manager says what came back. Every part asked about gets an
-- answer: how many came back (0 up to the number asked) and whether they are
-- fit to sell again. The ones fit to sell go back on the shelf here, so the
-- refund that follows must not put them back a second time.
create or replace function shop.fittings_return_check_decide(p_id bigint, p_user uuid, p_result jsonb, p_note text)
returns void language plpgsql set search_path = shop, public, extensions as $$
declare
  c fittings_return_checks;
  u fittings_dealer_users;
  l jsonb;
  r jsonb;
  v_back integer;
  v_clean jsonb := '[]'::jsonb;
  v_total integer := 0;
  v_asked integer := 0;
  v_restocked integer := 0;
begin
  select * into c from fittings_return_checks where id = p_id for update;
  if c.id is null then raise exception 'no such return'; end if;
  u := fittings_dealer_person(p_user, c.location_id);
  if u.role <> 'manager' then raise exception 'manager needed'; end if;
  if c.status <> 'waiting' then raise exception 'already decided'; end if;
  for l in select * from jsonb_array_elements(c.lines) loop
    select x into r from jsonb_array_elements(coalesce(p_result, '[]'::jsonb)) x where x->>'product_id' = l->>'product_id' limit 1;
    if r is null or jsonb_typeof(r->'qty_back') is distinct from 'number' then raise exception 'say how many came back'; end if;
    v_back := (r->>'qty_back')::integer;
    if v_back < 0 or v_back > (l->>'qty')::integer then raise exception 'more came back than were asked about'; end if;
    v_clean := v_clean || jsonb_build_object('product_id', l->>'product_id', 'qty_back', v_back, 'restock', v_back > 0 and coalesce((r->>'restock')::boolean, false));
    v_total := v_total + v_back;
    v_asked := v_asked + (l->>'qty')::integer;
    if v_back > 0 and coalesce((r->>'restock')::boolean, false) then
      perform set_config('shop.move_kind', 'return', true);
      perform set_config('shop.move_order', c.order_id::text, true);
      perform set_config('shop.move_note', left('Return checked by ' || coalesce(nullif(u.name, ''), u.email), 200), true);
      insert into fittings_onhand (product_id, location_id, qty) values (l->>'product_id', c.location_id, v_back)
        on conflict (product_id, location_id) do update set qty = fittings_onhand.qty + excluded.qty, updated_at = now();
      v_restocked := v_restocked + v_back;
    end if;
  end loop;
  perform set_config('shop.move_kind', '', true);
  perform set_config('shop.move_order', '', true);
  perform set_config('shop.move_note', '', true);
  update fittings_return_checks
    set status = 'checked', result = v_clean, dealer_note = left(btrim(coalesce(p_note, '')), 300),
        decided_by = u.id, decided_name = coalesce(nullif(u.name, ''), u.email), decided_at = now()
    where id = p_id;
  insert into fittings_dealer_events (dealer_id, user_id, user_name, role, action, order_id, location_id, detail)
    values (u.dealer_id, u.id, coalesce(nullif(u.name, ''), u.email), u.role, 'return_checked', c.order_id, c.location_id,
            jsonb_build_object('back', v_total, 'asked', v_asked, 'restocked', v_restocked));
end; $$;

revoke all on function shop.fittings_return_check_decide(bigint, uuid, jsonb, text) from public, anon, authenticated;
grant execute on function shop.fittings_return_check_decide(bigint, uuid, jsonb, text) to service_role;

notify pgrst, 'reload schema';
