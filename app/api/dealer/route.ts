// The dealer portal's API: a dealer signs in with its own login and sees only
// orders with parts on its shelves, its pick lists and its statements.
import { sameOrigin } from "@/lib/auth";
import { currentDealer, dealerChangePassword, dealerClearPin, dealerPinSwitch, dealerSetPin, dealerSignIn, dealerSignOut, type DealerSession } from "@/lib/dealer-session";
import { COUNT_DAY_CHOICES, countBins, countDaysKey, isLoose, looseId, readCountDays, withLastCounts, type CountBin, type CountOutcome } from "@/lib/counting";
import { MAX_IDLE_MINUTES, pinsReady, readIdle, readPeople, type Person } from "@/lib/pins";
import { okEmail } from "@/lib/operations";
import { hashPassword, passwordProblem } from "@/lib/passwords";
import { isTestShop } from "@/lib/test-shop";
import { runEquipment } from "@/lib/equipment-server";
import { requestsWaiting } from "@/lib/service-requests-server";
import { jobsToBill, runService } from "@/lib/service-server";
import { LOCKED_MESSAGE, acceptTerms, agreementLocked, dealerTerms, type DealerTerms } from "@/lib/terms-server";
import { ELSEWHERE } from "@/lib/putaway";
import { drawersToCheck, pendingOversells, runPos } from "@/lib/pos-server";
import type { Oversell } from "@/lib/pos";
import { binFinder } from "@/lib/bins";
import { loadPlacements, putInBin } from "@/lib/bins-server";
import { askProblem, askable, readCheck, returnCheckProblem, type ReturnCheck } from "@/lib/return-checks";
import { OWNERS_ONLY, ownerProblem, ownersReady, readTeam, teamProblem, type TeamChange, type TeamPerson } from "@/lib/team";
import type { ShipFrom } from "@/lib/admin-types";
import { saveLabelStyles } from "@/lib/bin-labels-server";
import { LABELS_KEY, QUOTE_MINUTES, labelCharge, packageGuess, parcelFrom, quoteKey, readLabels, readQuote, signQuote, type PartShipping } from "@/lib/labels";
import { DEALER_REFRESH_KEY, IMPORT_LIMIT, locationShipFrom, readDealerRefresh, runningLow, type LowLine } from "@/lib/operations";
import { buildIndex, readPartPhoto } from "@/lib/lookup-server";
import { onhandMap } from "@/lib/places";
import { pullOrder, pullProgress, type PullLine } from "@/lib/pulling";
import { findIt, spotCode, spotPath, type Spot } from "@/lib/shelf";
import { lineOf, mySpots, planSave, removeProblem, suggestTopCode, type MapSpot } from "@/lib/shelf-map";
import { OVERRIDE_MIN, checkProblem, readRules, splitCounts, type DealerRules, type Role, type ShipCheck } from "@/lib/roles";
import { normalizeLocation } from "@/lib/places";
import { monthOf, monthRange, readSettlement } from "@/lib/settlements";
import { adminDb, env, getConfig, json, setConfig } from "@/lib/server";
import { buyLabel, freshLabelUrl, getRates, type ShipTo } from "@/lib/shippo";
import type { SupabaseClient } from "@supabase/supabase-js";

export const dynamic = "force-dynamic";

type Payload = Record<string, unknown>;
const str = (v: unknown, max = 200) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const isId = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

export type PortalOrder = {
  id: string;
  number: number;
  status: string;
  ship_method: string;
  created_at: string;
  customer_name: string | null;
  phone: string | null;
  ship_to: Record<string, string> | null;
  notes: string;
  /** Only the parts this dealer pulls, by location. */
  lines: PullLine[];
  shipped: Array<{ location_id: string; carrier: string; tracking_number: string; shipped_at: string; has_label: boolean }>;
  /** A starting package for each location, from the parts' saved weight and box size. Blank where unknown. */
  packages: Record<string, { weight_lb: string; length: string; width: string; height: string }>;
  /** Who packed and who checked, by location, when the dealer asks for a second check. */
  checks: Record<string, ShipCheck>;
};

/** A count waiting for a manager's yes or no. */
export type PortalWaiting = {
  id: number;
  location_id: string;
  product_id: string;
  name: string;
  part_number: string;
  from_qty: number;
  to_qty: number;
  /** The count on the shelf right now, which may have moved since it was asked. */
  now: number;
  asked_name: string;
  asked_at: string;
  mine: boolean;
};

/** One line of the dealer's activity log. */
export type PortalEvent = { id: number; action: string; user_name: string; role: string; order_number: number | null; detail: Record<string, unknown>; created_at: string };

/** The dealer's own shelves: the catalog, the counts at its locations, and what's running low there. */
export type PortalStock = {
  products: Array<{ id: string; name: string; part_number: string; price_cents: number | null }>;
  /** part → location → count, for this dealer's locations only. */
  onhand: Record<string, Record<string, number>>;
  low: LowLine[];
  /** part → location → how many were sold past the shelf count and not yet settled: the page shows the count that far below zero. */
  short?: Record<string, Record<string, number>>;
};

/** A label price offered to the dealer; the token buys it. */
export type PortalQuote = { carrier: string; service: string; days: number | null; price_cents: number; token: string };

export type PortalData = {
  /** test: a practice shop for checking the live site (supabase/add-test-shops.sql). */
  dealer: { name: string; test: boolean };
  user: { email: string; name: string };
  /** Backroad Iron's support email, from Settings. */
  support_email: string;
  /** The dealer can buy labels here on Backroad Iron's shipping account. */
  labels: boolean;
  locations: Array<{ id: string; name: string; code: string }>;
  orders: PortalOrder[];
  /** Minutes between the page's own reloads while it is on screen; 0 is off. */
  refresh_minutes: number;
  /** The signed-in person and what they may do. */
  me: { id: string; name: string; role: Role; owner: boolean };
  /** The dealership's logins, for its owner to manage (supabase/add-dealer-owners.sql). Null for everyone else. */
  team: TeamPerson[] | null;
  /** This dealer's own rules: the second check and held counts. */
  rules: DealerRules;
  /** Counts waiting for a manager: all of them for a manager, a worker's own for a worker. */
  waiting: PortalWaiting[];
  /** Check-offs are saved (supabase/add-pull-marks.sql has run); otherwise they last only on this screen. */
  pull_ready: boolean;
  /** Returns Backroad Iron has asked this dealer to check (supabase/add-return-checks.sql), with the order's number. */
  returns: Array<ReturnCheck & { order_number: number | null }>;
  /** True once supabase/add-return-checks.sql has run: a dealer can start a return for parts brought back to it. */
  returns_ready: boolean;
  /** Parts sold past their shelf count at the counter, waiting for a manager to set the true count. */
  oversells: Oversell[];
  /** Closed cash drawers waiting for a manager's check. */
  drawers_to_check: number;
  /** Requests for service from the public that nobody has answered yet (supabase/add-service-requests.sql). */
  service_requests: number;
  /** Customer jobs whose work is done and that haven't been billed yet (supabase/add-service.sql). */
  jobs_to_bill: number;
  /** The dealer agreement (for an owner) and the staff notice this person is asked to read (supabase/add-terms.sql). */
  terms: DealerTerms;
  /** PIN switching on a shared scanner (supabase/add-dealer-pins.sql): who can take over, and when an idle scanner asks. */
  pins: { ready: boolean; idle_minutes: number; people: Person[] };
};

async function load(db: SupabaseClient, s: DealerSession): Promise<PortalData> {
  const [lo, st, lab, every, dl, pp, rc] = await Promise.all([
    db.from("fittings_locations").select("id, name, code").eq("dealer_id", s.dealer.id).eq("kind", "store").order("sort"),
    db.from("fittings_settings").select("email").eq("id", 1).maybeSingle(),
    getConfig<unknown>(db, LABELS_KEY),
    getConfig<unknown>(db, DEALER_REFRESH_KEY),
    db.from("fittings_dealers").select("*").eq("id", s.dealer.id).maybeSingle(),
    db.from("fittings_dealer_users").select("*").eq("dealer_id", s.dealer.id).limit(500),
    db.from("fittings_return_checks").select("*").eq("dealer_id", s.dealer.id).eq("status", "waiting").order("id").limit(200),
  ]);
  // Returns waiting for this dealer's check. Before the database change has run there are none.
  const checks = (rc.error ? [] : ((rc.data ?? []) as Array<Record<string, unknown>>)).map(readCheck);
  const numbers = new Map<string, number>();
  if (checks.length) {
    const on = await db.from("fittings_orders").select("id, number").in("id", [...new Set(checks.map((c) => c.order_id))]);
    for (const o of (on.data ?? []) as Array<{ id: string; number: number }>) numbers.set(o.id, o.number);
  }
  const returns: PortalData["returns"] = checks.map((c) => ({ ...c, order_number: numbers.get(c.order_id) ?? null }));
  // Only names, roles and whether a PIN is set ever leave the server.
  const peopleRows = (pp.error ? [] : (pp.data ?? [])) as Array<Record<string, unknown>>;
  const dealerRow = dl.error ? null : (dl.data as Record<string, unknown> | null);
  const pinsOn = pinsReady(peopleRows) && !!dealerRow && "shared_idle_minutes" in dealerRow;
  const pins: PortalData["pins"] = { ready: pinsOn, idle_minutes: pinsOn ? readIdle(dealerRow?.shared_idle_minutes) : 0, people: pinsOn ? readPeople(peopleRows, s.user.id, Date.now()) : [] };
  const locations = (lo.data ?? []) as PortalData["locations"];
  const mine = locations.map((l) => l.id);
  // Second checks and held counts came with supabase/add-dealer-roles.sql; without it there are no rules.
  const [ck, cr] = mine.length
    ? await Promise.all([
        db.from("fittings_ship_checks").select("*").in("location_id", mine).limit(5000),
        db.from("fittings_count_requests").select("*").eq("dealer_id", s.dealer.id).eq("status", "pending").order("id").limit(500),
      ])
    : [{ data: [], error: null }, { data: [], error: null }];
  const rules = readRules(dl.error ? null : (dl.data as Record<string, unknown> | null), !ck.error && !cr.error);
  const checkRows = (ck.error ? [] : (ck.data ?? [])) as Array<Record<string, unknown>>;
  const checksFor = (orderId: string) => {
    const out: PortalOrder["checks"] = {};
    for (const c of checkRows) {
      if (c.order_id !== orderId) continue;
      out[String(c.location_id)] = {
        packed_by: typeof c.packed_by === "string" ? c.packed_by : null,
        packed_name: String(c.packed_name ?? ""),
        packed_at: String(c.packed_at ?? ""),
        checked_name: String(c.checked_name ?? ""),
        checked_at: typeof c.checked_at === "string" ? c.checked_at : null,
        override_reason: String(c.override_reason ?? ""),
      };
    }
    return out;
  };
  const waiting = await waitingCounts(db, s, rules.ready ? ((cr.data ?? []) as Array<Record<string, unknown>>) : []);
  const base = {
    dealer: { name: s.dealer.name, test: isTestShop(dealerRow) },
    user: { email: s.user.email, name: s.user.name },
    support_email: ((st.data as { email?: string } | null)?.email ?? "").trim(),
    labels: readLabels(lab).on && !!env.shippo && !!env.secret,
    locations,
    orders: [] as PortalOrder[],
    refresh_minutes: readDealerRefresh(every),
    me: { id: s.user.id, name: s.user.name || s.user.email, role: s.user.role, owner: s.user.owner },
    team: s.user.owner && ownersReady(peopleRows) ? readTeam(peopleRows, s.user.id) : null,
    rules,
    waiting,
    pull_ready: false,
    returns,
    returns_ready: !rc.error,
    oversells: (await pendingOversells(db, s.dealer.id)).rows,
    drawers_to_check: s.user.role === "manager" ? await drawersToCheck(db, s.dealer.id) : 0,
    service_requests: await requestsWaiting(db, s.dealer.id),
    jobs_to_bill: await jobsToBill(db, s.dealer.id),
    terms: await dealerTerms(db, s),
    pins,
  };
  if (!mine.length) return base;
  const al = await db.from("fittings_allocations").select("order_id, product_id, location_id, qty").in("location_id", mine).limit(5000);
  const ids = [...new Set((al.data ?? []).map((a) => a.order_id as string))];
  if (!ids.length) return base;
  const since = new Date(Date.now() - 90 * 86400_000).toISOString();
  const shipments = async () => {
    const q = (cols: string) => db.from("fittings_shipments").select(cols).in("order_id", ids.slice(0, 1000)).in("location_id", mine);
    // The label column came with supabase/add-dealer-labels.sql.
    const full = await q("order_id, location_id, carrier, tracking_number, shipped_at, shippo_transaction_id");
    return full.error ? await q("order_id, location_id, carrier, tracking_number, shipped_at") : full;
  };
  const [o, sh] = await Promise.all([
    db
      .from("fittings_orders")
      .select("id, number, status, ship_method, created_at, customer_name, phone, ship_to, notes, items:fittings_order_items(product_id, name, part_number)")
      .in("id", ids.slice(0, 1000))
      .in("status", ["paid", "shipped"])
      .gte("created_at", since)
      .order("created_at", { ascending: false })
      .limit(150),
    shipments(),
  ]);
  const shipRows = (sh.error ? [] : (sh.data ?? [])) as unknown as Array<Record<string, unknown>>;
  // Saved check-offs (supabase/add-pull-marks.sql) and where each part sits, for the walk.
  const allParts = [...new Set((al.data ?? []).map((a) => a.product_id as string))].slice(0, 1000);
  const [pm, ps, sp] = await Promise.all([
    db.from("fittings_pull_marks").select("order_id, location_id, product_id, picked_qty, picked_name").in("order_id", ids.slice(0, 1000)).in("location_id", mine),
    loadPlacements(db, allParts),
    db.from("fittings_shelf_spots").select("id, parent_id, level, code, label, sort").limit(20000),
  ]);
  const pullReady = !pm.error;
  const markOf = new Map(((pm.error ? [] : (pm.data ?? [])) as Array<Record<string, unknown>>).map((m) => [`${m.order_id}:${m.location_id}:${m.product_id}`, m]));
  const spots = (sp.error ? [] : (sp.data ?? [])) as Spot[];
  // Each shop has its own bin for a part: a line shows the bin at the shop filling it.
  const binAt = binFinder(ps.rows);
  const binOf = (productId: string, locationId: string): PullLine["bin"] => findIt(spots, binAt(productId, locationId));
  // Saved shipping details for the parts on these orders (blank when a part has none).
  const partIds = [...new Set((al.data ?? []).map((a) => a.product_id as string))];
  const pd = partIds.length ? await db.from("fittings_products").select("id, weight_oz, length_in, width_in, height_in").in("id", partIds.slice(0, 1000)) : { data: [], error: null };
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v !== "" && Number.isFinite(Number(v)) ? Number(v) : null);
  const details = new Map<string, Omit<PartShipping, "qty">>();
  for (const p of (pd.error ? [] : (pd.data ?? [])) as Array<Record<string, unknown>>) {
    details.set(String(p.id), { weight_oz: num(p.weight_oz), length_in: num(p.length_in), width_in: num(p.width_in), height_in: num(p.height_in) });
  }
  const packagesFor = (orderId: string) => {
    const out: PortalOrder["packages"] = {};
    for (const a of al.data ?? []) {
      if (a.order_id !== orderId) continue;
      const loc = a.location_id as string;
      const lines = (al.data ?? [])
        .filter((x) => x.order_id === orderId && x.location_id === loc)
        .map((x) => ({ qty: x.qty as number, ...(details.get(x.product_id as string) ?? { weight_oz: null, length_in: null, width_in: null, height_in: null }) }));
      out[loc] ??= packageGuess(lines);
    }
    return out;
  };
  const orders = ((o.data ?? []) as Array<Record<string, unknown> & { items: Array<{ product_id: string; name: string; part_number: string | null }> }>).map(
    (r): PortalOrder => ({
      id: r.id as string,
      number: r.number as number,
      status: r.status as string,
      ship_method: r.ship_method === "pickup" ? "pickup" : "parcel",
      created_at: r.created_at as string,
      customer_name: (r.customer_name as string | null) ?? null,
      phone: (r.phone as string | null) ?? null,
      ship_to: (r.ship_to as Record<string, string> | null) ?? null,
      notes: (r.notes as string) ?? "",
      lines: pullOrder(
        (al.data ?? [])
          .filter((a) => a.order_id === r.id)
          .map((a): PullLine => {
            const it = r.items.find((i) => i.product_id === a.product_id);
            const mark = markOf.get(`${a.order_id}:${a.location_id}:${a.product_id}`);
            return {
              product_id: a.product_id as string,
              name: it?.name ?? (a.product_id as string),
              part_number: it?.part_number ?? "",
              qty: a.qty as number,
              picked: Math.min(Math.max(0, Number(mark?.picked_qty ?? 0)), a.qty as number),
              picked_name: String(mark?.picked_name ?? ""),
              location_id: a.location_id as string,
              bin: binOf(a.product_id as string, a.location_id as string),
            };
          }),
      ),
      shipped: shipRows
        .filter((x) => x.order_id === r.id)
        .map((x) => ({
          location_id: x.location_id as string,
          carrier: x.carrier as string,
          tracking_number: x.tracking_number as string,
          shipped_at: x.shipped_at as string,
          has_label: typeof x.shippo_transaction_id === "string" && x.shippo_transaction_id !== "",
        })),
      packages: packagesFor(r.id as string),
      checks: checksFor(r.id as string),
    }),
  );
  return { ...base, orders, pull_ready: pullReady };
}

const bad = (message: string, status = 400) => json({ ok: false, message }, status);

/**
 * Everything a label needs, checked: the location is this dealer's, labels
 * are on, the order ships by parcel, this location pulled parts for it and
 * hasn't shipped them yet.
 */
/** Counts waiting for a manager, with the part's name and the count on the shelf now. A worker sees only their own. */
async function waitingCounts(db: SupabaseClient, s: DealerSession, rows: Array<Record<string, unknown>>): Promise<PortalWaiting[]> {
  const mineOnly = s.user.role !== "manager";
  const list = rows.filter((r) => !mineOnly || r.asked_by === s.user.id);
  if (!list.length) return [];
  const ids = [...new Set(list.map((r) => String(r.product_id)))].slice(0, 500);
  const [p, oh] = await Promise.all([
    db.from("fittings_products").select("id, name, part_number").in("id", ids),
    db.from("fittings_onhand").select("product_id, location_id, qty").in("product_id", ids).in("location_id", [...new Set(list.map((r) => String(r.location_id)))]),
  ]);
  const named = new Map(((p.data ?? []) as Array<Record<string, unknown>>).map((r) => [String(r.id), r]));
  const have = onhandMap((oh.error ? [] : (oh.data ?? [])) as Array<{ product_id: unknown; location_id: unknown; qty: unknown }>);
  return list.map((r) => ({
    id: Number(r.id),
    location_id: String(r.location_id),
    product_id: String(r.product_id),
    name: String(named.get(String(r.product_id))?.name ?? r.product_id),
    part_number: String(named.get(String(r.product_id))?.part_number ?? ""),
    from_qty: Number(r.from_qty ?? 0),
    to_qty: Number(r.to_qty ?? 0),
    now: have[String(r.product_id)]?.[String(r.location_id)] ?? 0,
    asked_name: String(r.asked_name ?? ""),
    asked_at: String(r.asked_at ?? ""),
    mine: r.asked_by === s.user.id,
  }));
}

/** Writes one line to the dealer's activity log. Best effort: a missing table never stops the work itself. */
async function logEvent(db: SupabaseClient, s: DealerSession, action: string, extra: { order_id?: string; location_id?: string; detail?: Record<string, unknown> } = {}) {
  await db.from("fittings_dealer_events").insert({
    dealer_id: s.dealer.id,
    user_id: s.user.id,
    user_name: s.user.name || s.user.email,
    role: s.user.role,
    action,
    order_id: extra.order_id ?? null,
    location_id: extra.location_id ?? null,
    detail: extra.detail ?? {},
  });
}

/** True when the dealer asks for a second check and this order hasn't had it at this location. */
async function checkNeeded(db: SupabaseClient, orderId: string, locationId: string): Promise<boolean> {
  const r = await db.rpc("fittings_ship_check_needed", { p_order: orderId, p_location: locationId });
  return !r.error && r.data === true;
}

async function labelSetup(db: SupabaseClient, s: DealerSession, a: Payload) {
  if (!isId(a.order_id) || !isId(a.location_id)) return bad("Pick the order.");
  if (await checkNeeded(db, a.order_id, a.location_id)) return bad(checkProblem("ship check needed"));
  const settings = readLabels(await getConfig<unknown>(db, LABELS_KEY));
  if (!settings.on || !env.shippo || !env.secret) return bad("Buying labels here isn't turned on. Enter the tracking number instead.");
  const [loc, ord, al, sh] = await Promise.all([
    db.from("fittings_locations").select("*").eq("id", a.location_id).maybeSingle(),
    db.from("fittings_orders").select("id, number, status, ship_method, ship_to, email").eq("id", a.order_id).maybeSingle(),
    db.from("fittings_allocations").select("qty").eq("order_id", a.order_id).eq("location_id", a.location_id).limit(1),
    db.from("fittings_shipments").select("location_id").eq("order_id", a.order_id).eq("location_id", a.location_id).limit(1),
  ]);
  if (loc.data?.dealer_id !== s.dealer.id) return bad("That isn't one of your locations.", 403);
  const o = ord.data as { id: string; number: number; status: string; ship_method: string; ship_to: ShipTo | null; email: string | null } | null;
  if (!o || !(al.data ?? []).length) return bad("That order has no parts at this location.", 403);
  if (o.status !== "paid" && o.status !== "shipped") return bad("That order can't ship right now.");
  if (o.ship_method === "pickup" || !o.ship_to) return bad("This order is a pickup, so it doesn't need a label.");
  if (sh.error) return bad("Labels aren't set up yet.");
  if ((sh.data ?? []).length) return bad("This part of the order is already marked shipped.");
  return { settings, order: o, to: o.ship_to, location: normalizeLocation(loc.data as Record<string, unknown>) };
}

async function myLocations(db: SupabaseClient, s: DealerSession): Promise<Array<{ id: string; active: boolean }>> {
  const lo = await db.from("fittings_locations").select("id, active").eq("dealer_id", s.dealer.id).eq("kind", "store");
  return ((lo.data ?? []) as Array<{ id: string; active?: boolean }>).map((l) => ({ id: l.id, active: l.active !== false }));
}

async function loadStock(db: SupabaseClient, s: DealerSession): Promise<PortalStock> {
  const locs = await myLocations(db, s);
  const mine = locs.map((l) => l.id);
  if (!mine.length) return { products: [], onhand: {}, low: [] };
  const since = new Date(Date.now() - 30 * 86400_000).toISOString();
  const [p, oh, mv, st] = await Promise.all([
    db.from("fittings_products").select("id, name, part_number, price_cents").order("sort").limit(5000),
    db.from("fittings_onhand").select("product_id, location_id, qty").in("location_id", mine).limit(50000),
    db.from("fittings_stock_moves").select("product_id, location_id, delta").eq("kind", "sale").in("location_id", mine).gte("created_at", since).limit(50000),
    db.from("fittings_settings").select("low_stock").eq("id", 1).maybeSingle(),
  ]);
  const products = ((p.data ?? []) as Array<Record<string, unknown>>).map((r) => ({
    id: String(r.id),
    name: typeof r.name === "string" ? r.name : "",
    part_number: typeof r.part_number === "string" ? r.part_number : "",
    price_cents: typeof r.price_cents === "number" ? r.price_cents : null,
  }));
  const onhand = onhandMap((oh.error ? [] : (oh.data ?? [])) as Array<{ product_id: unknown; location_id: unknown; qty: unknown }>);
  const sold: Record<string, Record<string, number>> = {};
  for (const m of mv.error ? [] : (mv.data ?? [])) {
    if (!m.location_id) continue;
    const row = (sold[m.product_id as string] ??= {});
    row[m.location_id as string] = (row[m.location_id as string] ?? 0) - (m.delta as number);
  }
  const low = runningLow(products, onhand, sold, locs, Number((st.data as { low_stock?: number } | null)?.low_stock ?? 2));
  const short: Record<string, Record<string, number>> = {};
  for (const o of (await pendingOversells(db, s.dealer.id)).rows) {
    const row = (short[o.product_id] ??= {});
    row[o.location_id] = (row[o.location_id] ?? 0) + (o.sold_qty - o.system_qty);
  }
  return { products, onhand, low, short };
}

/** Running low at this dealer's locations, without loading the whole catalog: only the parts on its shelves or sold there. */
async function loadLow(db: SupabaseClient, s: DealerSession): Promise<LowLine[]> {
  const locs = await myLocations(db, s);
  const mine = locs.map((l) => l.id);
  if (!mine.length) return [];
  const since = new Date(Date.now() - 30 * 86400_000).toISOString();
  const [oh, mv, st] = await Promise.all([
    db.from("fittings_onhand").select("product_id, location_id, qty").in("location_id", mine).limit(50000),
    db.from("fittings_stock_moves").select("product_id, location_id, delta").eq("kind", "sale").in("location_id", mine).gte("created_at", since).limit(50000),
    db.from("fittings_settings").select("low_stock").eq("id", 1).maybeSingle(),
  ]);
  if (oh.error) return [];
  const onhand = onhandMap(oh.data as Array<{ product_id: unknown; location_id: unknown; qty: unknown }>);
  const sold: Record<string, Record<string, number>> = {};
  for (const m of mv.error ? [] : (mv.data ?? [])) {
    if (!m.location_id) continue;
    const row = (sold[m.product_id as string] ??= {});
    row[m.location_id as string] = (row[m.location_id as string] ?? 0) - (m.delta as number);
  }
  const ids = [...new Set([...Object.keys(onhand), ...Object.keys(sold)])];
  const products: Array<{ id: string; name: string; part_number: string }> = [];
  for (let i = 0; i < ids.length; i += 300) {
    const p = await db.from("fittings_products").select("id, name, part_number").in("id", ids.slice(i, i + 300));
    for (const r of (p.error ? [] : (p.data ?? [])) as Array<Record<string, unknown>>) {
      products.push({ id: String(r.id), name: typeof r.name === "string" ? r.name : "", part_number: typeof r.part_number === "string" ? r.part_number : "" });
    }
  }
  return runningLow(products, onhand, sold, locs, Number((st.data as { low_stock?: number } | null)?.low_stock ?? 2));
}

async function run(action: string, a: Payload, db: SupabaseClient, s: DealerSession): Promise<Response | null> {
  // Part finder: the dealer's own bins and sales, and no supplier numbers.
  if (action === "lookup.index") {
    return json({ ok: true, result: { index: await buildIndex(db, { supplier: false, locations: (await myLocations(db, s)).map((l) => l.id) }) } });
  }
  if (action === "lookup.photo") {
    const r = await readPartPhoto(a.image, a.type);
    return "problem" in r ? bad(r.problem) : json({ ok: true, result: r });
  }

  // The dealer's own shelves -------------------------------------------------------------
  if (action === "stock.load") return json({ ok: true, result: { stock: await loadStock(db, s) } });

  // Checking parts off as they are pulled ---------------------------------------------
  if (action === "pull.mark") {
    if (!isId(a.order_id) || !isId(a.location_id)) return bad("Pick the order.");
    const pid = str(a.product_id, 80);
    const qty = typeof a.qty === "number" && Number.isInteger(a.qty) ? a.qty : -1;
    if (!pid || qty < 0) return bad("Pick the part.");
    if (!(await myLocations(db, s)).some((l) => l.id === a.location_id)) return bad("That isn't one of your locations.", 403);
    const al = await db.from("fittings_allocations").select("product_id, qty").eq("order_id", a.order_id).eq("location_id", a.location_id);
    const want = ((al.data ?? []) as Array<{ product_id: string; qty: number }>).find((x) => x.product_id === pid);
    if (!want) return bad("That part isn't on this order here.");
    if (qty > want.qty) return bad(`This order needs ${want.qty} of those.`);
    const who = s.user.name || s.user.email;
    const r = await db
      .from("fittings_pull_marks")
      .upsert({ order_id: a.order_id, location_id: a.location_id, product_id: pid, picked_qty: qty, picked_by: s.user.id, picked_name: who, picked_at: new Date().toISOString() }, { onConflict: "order_id,location_id,product_id" });
    if (r.error) return bad("Check-offs can't be saved yet. Tick the parts on this screen for now.");
    // When this part of the order is fully pulled, put it on the record once.
    const marks = await db.from("fittings_pull_marks").select("product_id, picked_qty").eq("order_id", a.order_id).eq("location_id", a.location_id);
    const got = new Map(((marks.data ?? []) as Array<{ product_id: string; picked_qty: number }>).map((m) => [m.product_id, m.picked_qty]));
    const done = pullProgress(((al.data ?? []) as Array<{ product_id: string; qty: number }>).map((x) => ({ qty: x.qty, picked: got.get(x.product_id) ?? 0 }))).done;
    if (done && qty === want.qty) await logEvent(db, s, "pulled", { order_id: a.order_id, location_id: a.location_id });
    return json({ ok: true, data: await load(db, s), result: { done } });
  }

  // The second check before shipping -------------------------------------------------
  if (action === "check.pack" || action === "check.pass") {
    if (!isId(a.order_id) || !isId(a.location_id)) return bad("Pick the order.");
    const reason = str(a.reason, 300);
    if (action === "check.pass" && a.override === true && reason.length < OVERRIDE_MIN) return bad(checkProblem("give a reason"));
    const r =
      action === "check.pack"
        ? await db.rpc("fittings_ship_check_pack", { p_order: a.order_id, p_location: a.location_id, p_user: s.user.id })
        : await db.rpc("fittings_ship_check_pass", { p_order: a.order_id, p_location: a.location_id, p_user: s.user.id, p_reason: a.override === true ? reason : "" });
    if (r.error) return bad(/does not exist|schema cache|PGRST20/.test(`${r.error.code} ${r.error.message}`) ? "The second check isn't set up yet." : checkProblem(r.error.message));
    return json({ ok: true, data: await load(db, s), result: { how: action === "check.pack" ? "packed" : r.data } });
  }

  // A manager sets the shop's own rules ---------------------------------------------
  if (action === "rules.save") {
    if (s.user.role !== "manager") return bad("Only a manager can change the shop rules.", 403);
    const mode = a.ship_check === "any" || a.ship_check === "manager" ? a.ship_check : a.ship_check === "off" ? "off" : null;
    const hold = typeof a.count_hold_over === "number" && Number.isInteger(a.count_hold_over) ? a.count_hold_over : -1;
    if (!mode) return bad("Pick how orders are checked.");
    if (hold < 0 || hold > 100000) return bad("Enter a whole number, 0 or more.");
    // How long a shared scanner sits idle before it asks who is using it (supabase/add-dealer-pins.sql). Left alone when not sent.
    const change: Record<string, unknown> = { ship_check: mode, count_hold_over: hold };
    if (a.shared_idle_minutes !== undefined) {
      const idle = typeof a.shared_idle_minutes === "number" && Number.isInteger(a.shared_idle_minutes) ? a.shared_idle_minutes : -1;
      if (idle < 0 || idle > MAX_IDLE_MINUTES) return bad(`Enter the idle minutes as a whole number from 0 to ${MAX_IDLE_MINUTES}.`);
      change.shared_idle_minutes = idle;
    }
    const r = await db.from("fittings_dealers").update(change).eq("id", s.dealer.id);
    if (r.error) return bad("The shop rules aren't set up yet.");
    await logEvent(db, s, "rules", { detail: change });
    return json({ ok: true, data: await load(db, s) });
  }

  // A customer brought parts back to the dealer: anyone here starts the return -------------
  if (action === "return.start") {
    if (!isId(a.order_id) || !isId(a.location_id)) return bad("Pick the order.");
    const mine = (await myLocations(db, s)).map((l) => l.id);
    if (!mine.includes(a.location_id)) return bad("That isn't one of your locations.", 403);
    const [ord, al, ret, openNow] = await Promise.all([
      db.from("fittings_orders").select("id, number, status, items:fittings_order_items(product_id, name, part_number)").eq("id", a.order_id).maybeSingle(),
      db.from("fittings_allocations").select("product_id, location_id, qty").eq("order_id", a.order_id),
      db.from("fittings_returns").select("product_id, location_id, qty").eq("order_id", a.order_id),
      db.from("fittings_return_checks").select("id").eq("order_id", a.order_id).eq("location_id", a.location_id).in("status", ["waiting", "checked"]).limit(1),
    ]);
    if (openNow.error) return bad("Returns from the dealer page aren't set up yet.");
    if (ord.error || !ord.data || al.error) return bad("That order could not be found.", 404);
    const o = ord.data as { number: number; status: string; items: Array<{ product_id: string; name: string; part_number: string | null }> };
    if (!["paid", "shipped"].includes(o.status)) return bad("Only a paid or shipped order can have parts come back.");
    if ((openNow.data ?? []).length) return bad("A return on this order is already being checked. Finish that one first.");
    const lines = (Array.isArray(a.lines) ? (a.lines as Payload[]) : []).slice(0, 200).map((l) => ({ product_id: str(l?.product_id, 80), qty: typeof l?.qty === "number" && Number.isInteger(l.qty) ? l.qty : 0 })).filter((l) => l.product_id && l.qty !== 0);
    const item = (id: string) => o.items.find((i) => i.product_id === id);
    // Only what this dealer pulled for the order, less what already came back, can be returned here.
    const problem = askProblem(lines, askable((al.data ?? []) as Array<{ product_id: string; location_id: string; qty: number }>, (ret.error ? [] : (ret.data ?? [])) as Array<{ product_id: string; location_id: string | null; qty: number }>, a.location_id), (id) => item(id)?.name ?? "That part");
    if (problem) return bad(problem.replace(/that dealer's shelf/g, "your shelf"));
    const reason = str(a.reason, 160);
    const r = await db.from("fittings_return_checks").insert({
      order_id: a.order_id,
      dealer_id: s.dealer.id,
      location_id: a.location_id,
      lines: lines.map((l) => ({ product_id: l.product_id, name: item(l.product_id)?.name ?? l.product_id, part_number: item(l.product_id)?.part_number ?? "", qty: l.qty })),
      // Says where the return began, so Backroad Iron knows nobody there asked for it.
      reason: `Brought back to ${s.dealer.name} (started by ${s.user.name || s.user.email})${reason ? `: ${reason}` : ""}`.slice(0, 200),
    });
    if (r.error) return bad(/duplicate|23505/.test(`${r.error.code} ${r.error.message}`) ? "A return on this order is already being checked. Finish that one first." : "The return didn't start. Try again.");
    await logEvent(db, s, "return_started", { order_id: a.order_id, location_id: a.location_id, detail: { parts: lines.reduce((n, l) => n + l.qty, 0) } });
    return json({ ok: true, data: await load(db, s) });
  }

  // A manager checks a return Backroad Iron asked about ------------------------------------
  if (action === "return.decide") {
    const id = typeof a.id === "number" && Number.isInteger(a.id) ? a.id : 0;
    if (!id) return bad("Pick the return.");
    if (s.user.role !== "manager") return bad(returnCheckProblem("manager needed"), 403);
    const result = (Array.isArray(a.result) ? (a.result as Payload[]) : []).slice(0, 200).map((r) => ({ product_id: str(r?.product_id, 80), qty_back: typeof r?.qty_back === "number" && Number.isInteger(r.qty_back) ? r.qty_back : -1, restock: r?.restock === true }));
    const r = await db.rpc("fittings_return_check_decide", { p_id: id, p_user: s.user.id, p_result: result, p_note: str(a.note, 300) });
    if (r.error) return bad(/does not exist|schema cache|PGRST20/.test(`${r.error.code} ${r.error.message}`) ? "Return checks aren't set up yet." : returnCheckProblem(r.error.message));
    return json({ ok: true, data: await load(db, s) });
  }

  // The owner manages the dealership's own logins ------------------------------------------
  if (action.startsWith("team.")) {
    if (!s.user.owner) return bad(OWNERS_ONLY, 403);
    const all = await db.from("fittings_dealer_users").select("*").eq("dealer_id", s.dealer.id).limit(500);
    const rows = (all.error ? [] : (all.data ?? [])) as Array<Record<string, unknown>>;
    if (!ownersReady(rows)) return bad("Managing logins isn't set up yet.");
    const team = readTeam(rows, s.user.id);
    const said = (r: { error: { code?: string; message?: string } | null }) => ownerProblem(r.error) ?? "That didn't save. Try again.";

    if (action === "team.add") {
      const email = str(a.email, 120).toLowerCase();
      if (!okEmail(email)) return bad("Enter the person's email address.");
      const pw = typeof a.password === "string" ? a.password.slice(0, 200) : "";
      const problem = passwordProblem(pw);
      if (problem) return bad(problem);
      const name = str(a.name, 80);
      const role = a.role === "manager" ? "manager" : "worker";
      // An email is one login everywhere, so one already in use (here or at another dealer) is turned down the same way.
      const r = await db.from("fittings_dealer_users").insert({ dealer_id: s.dealer.id, email, name, password_hash: hashPassword(pw), role });
      if (r.error) return bad(said(r));
      await logEvent(db, s, "team_added", { detail: { whose: name || email, role } });
      return json({ ok: true, data: await load(db, s) });
    }

    if (!isId(a.user_id)) return bad("Pick the person.");
    const target = team.find((p) => p.id === a.user_id);
    const whose = target ? target.name || target.email : "";
    let change: TeamChange;
    let update: Record<string, unknown>;
    let event: [string, Record<string, unknown>];
    if (action === "team.password") {
      const pw = typeof a.password === "string" ? a.password.slice(0, 200) : "";
      const problem = passwordProblem(pw);
      if (problem) return bad(problem);
      change = { kind: "password" };
      // A new password signs that person out everywhere and clears any lock.
      update = { password_hash: hashPassword(pw), failed_logins: 0, locked_until: null };
      event = ["team_password", { whose }];
    } else if (action === "team.role") {
      const role = a.role === "manager" ? "manager" : a.role === "worker" ? "worker" : null;
      if (!role) return bad("Pick manager or worker.");
      change = { kind: "role", role };
      update = { role };
      event = ["team_role", { whose, role }];
    } else if (action === "team.owner") {
      change = { kind: "owner", owner: a.owner === true };
      update = { is_owner: a.owner === true };
      event = ["team_owner", { whose, owner: a.owner === true }];
    } else if (action === "team.disable") {
      const disabled = a.disabled !== false;
      change = { kind: "disable", disabled };
      // Turning a login off ends its open sessions for good; turning it back on asks for a fresh sign-in.
      update = disabled ? { disabled, sessions_end_at: new Date().toISOString() } : { disabled, failed_logins: 0, locked_until: null };
      event = [disabled ? "team_off" : "team_on", { whose }];
    } else return bad("Unknown action.");
    const problem = teamProblem(team, a.user_id, change);
    if (problem) return bad(problem, target ? 400 : 404);
    // The dealer filter keeps an owner inside their own dealership whatever id is sent.
    const r = await db.from("fittings_dealer_users").update(update).eq("id", a.user_id).eq("dealer_id", s.dealer.id).select("id");
    if (r.error) return bad(said(r));
    if (!(r.data ?? []).length) return bad("That person isn't on this dealership's list.", 404);
    await logEvent(db, s, event[0], { detail: event[1] });
    return json({ ok: true, data: await load(db, s) });
  }

  // Anyone changes their own password ------------------------------------------------------
  if (action === "password.change") {
    const problem = await dealerChangePassword(db, s, typeof a.current === "string" ? a.current.slice(0, 200) : "", typeof a.next === "string" ? a.next.slice(0, 200) : "");
    if (problem) return bad(problem);
    await logEvent(db, s, "password_changed");
    return json({ ok: true, data: await load(db, s) });
  }

  // PIN switching on a shared scanner ---------------------------------------------------
  if (action === "pin.switch") {
    if (!isId(a.user_id)) return bad("Pick who is using this.");
    const r = await dealerPinSwitch(db, s, a.user_id, typeof a.pin === "string" ? a.pin.slice(0, 16) : "");
    if (!r.ok) {
      if (r.lockedName) await logEvent(db, s, "pin_locked", { detail: { target: r.lockedName } });
      return bad(r.message, r.status);
    }
    const next: DealerSession = { user: r.user, dealer: s.dealer };
    await logEvent(db, next, "switched", { detail: { from: r.from } });
    return json({ ok: true, data: await load(db, next) });
  }
  if (action === "pin.set") {
    const problem = await dealerSetPin(db, s, typeof a.password === "string" ? a.password.slice(0, 200) : "", typeof a.pin === "string" ? a.pin.slice(0, 16) : "");
    if (problem) return bad(problem);
    await logEvent(db, s, "pin_set");
    return json({ ok: true, data: await load(db, s) });
  }
  if (action === "pin.clear") {
    const r = await dealerClearPin(db, s, isId(a.user_id) ? a.user_id : s.user.id);
    if ("problem" in r) return bad(r.problem, r.status);
    await logEvent(db, s, "pin_cleared", { detail: { whose: r.whose } });
    return json({ ok: true, data: await load(db, s) });
  }

  // A manager sets the shop's usual printed code: bar code, QR code or both ------------
  if (action === "labels.style.save") {
    if (s.user.role !== "manager") return bad("Only a manager can change the shop's usual labels. You can still pick a style for this print.", 403);
    try {
      return json({ ok: true, result: { styles: await saveLabelStyles(db, s.dealer.id, a.styles) } });
    } catch {
      return bad("That choice didn't save. Try again.");
    }
  }

  // A manager answers a held count -----------------------------------------------------
  if (action === "count.decide") {
    const id = typeof a.id === "number" && Number.isInteger(a.id) ? a.id : 0;
    if (!id) return bad("Pick the count.");
    if (s.user.role !== "manager") return bad(checkProblem("manager needed"), 403);
    const r = await db.rpc("fittings_count_decide", { p_id: id, p_user: s.user.id, p_approve: a.approve === true });
    if (r.error) return bad(checkProblem(r.error.message));
    return json({ ok: true, data: await load(db, s), result: { how: r.data } });
  }

  // Who did what, for managers ---------------------------------------------------------
  if (action === "events.list") {
    if (s.user.role !== "manager") return bad(checkProblem("manager needed"), 403);
    const r = await db.from("fittings_dealer_events").select("*").eq("dealer_id", s.dealer.id).order("id", { ascending: false }).limit(60);
    if (r.error) return json({ ok: true, result: { events: [] } });
    const rows = (r.data ?? []) as Array<Record<string, unknown>>;
    const orderIds = [...new Set(rows.map((e) => e.order_id).filter((v): v is string => typeof v === "string"))];
    const nums = new Map<string, number>();
    if (orderIds.length) for (const o of (await db.from("fittings_orders").select("id, number").in("id", orderIds)).data ?? []) nums.set(o.id as string, o.number as number);
    const events: PortalEvent[] = rows.map((e) => ({
      id: Number(e.id),
      action: String(e.action),
      user_name: String(e.user_name ?? ""),
      role: String(e.role ?? ""),
      order_number: typeof e.order_id === "string" ? (nums.get(e.order_id) ?? null) : null,
      detail: (e.detail as Record<string, unknown>) ?? {},
      created_at: String(e.created_at ?? ""),
    }));
    return json({ ok: true, result: { events } });
  }

  // Home's quick look: what's running low on this dealer's own shelves.
  if (action === "home") return json({ ok: true, result: { low: await loadLow(db, s) } });

  // A shipment came in: add to the count, in the person's name. Receiving is not a recount, so it
  // goes through for workers too; every receive is on the activity record.
  if (action === "stock.receive") {
    if (!isId(a.location_id)) return bad("Pick the location.");
    if (!(await myLocations(db, s)).some((l) => l.id === a.location_id)) return bad("That isn't one of your locations.", 403);
    const pid = str(a.product_id, 80);
    const qty = typeof a.qty === "number" && Number.isInteger(a.qty) ? a.qty : 0;
    if (!pid || qty < 1 || qty > 100000) return bad("Enter how many came in, 1 or more.");
    const pr = await db.from("fittings_products").select("name").eq("id", pid).maybeSingle();
    if (pr.error || !pr.data) return bad("That part isn't in the catalog. Email Backroad Iron to add it.");
    const who = s.user.name || s.user.email;
    const r = await db.rpc("fittings_adjust_qty", { p_id: pid, p_delta: qty, p_kind: "receive", p_note: `Dealer page, received by ${who}`.slice(0, 200), p_location: a.location_id });
    if (r.error) return bad("That didn't save. Try again.");
    await logEvent(db, s, "received", { location_id: a.location_id, detail: { product_id: pid, name: pr.data.name, qty } });
    return json({ ok: true, result: { stock: await loadStock(db, s) } });
  }

  // Counting bin by bin: the walk, when each bin was last counted, and how often to count --
  if (action === "count.load") {
    const mine = (await myLocations(db, s)).filter((l) => l.active).map((l) => l.id);
    if (!mine.length) return json({ ok: true, result: { bins: [], days: readCountDays(null), tracked: false } });
    const [sp, pr, placed, oh, ev, days] = await Promise.all([
      db.from("fittings_shelf_spots").select("*").limit(20000),
      db.from("fittings_products").select("id, name, part_number").limit(20000),
      loadPlacements(db),
      db.from("fittings_onhand").select("product_id, location_id").in("location_id", mine).limit(50000),
      db.from("fittings_dealer_events").select("created_at, user_name, detail").eq("dealer_id", s.dealer.id).eq("action", "bin_counted").order("id", { ascending: false }).limit(5000),
      getConfig<unknown>(db, countDaysKey(s.dealer.id)).catch(() => null),
    ]);
    if (sp.error || pr.error) return bad("The shelf map could not be loaded. Try again.");
    const bins = countBins(
      (sp.data ?? []) as Array<Spot & { location_id?: string | null }>,
      (pr.data ?? []) as Array<{ id: string; name: string; part_number: string | null }>,
      (oh.error ? [] : (oh.data ?? [])) as Array<{ product_id: string; location_id: string }>,
      mine,
      placed.rows,
    );
    const seen = ev.error ? bins : withLastCounts(bins, (ev.data ?? []) as Array<{ created_at: string; user_name: string; detail: Record<string, unknown> | null }>);
    return json({ ok: true, result: { bins: seen satisfies CountBin[], days: readCountDays(days), tracked: !ev.error } });
  }
  // Put-away: a part is given a bin on this dealer's own shelf map ------------------------
  if (action === "bin.assign") {
    const productId = str(a.product_id, 80);
    if (!productId || !isId(a.bin_id)) return bad("Pick the part and the bin.");
    const mine = (await myLocations(db, s)).filter((l) => l.active).map((l) => l.id);
    const [sp, pr, placed] = await Promise.all([
      db.from("fittings_shelf_spots").select("*").limit(20000),
      db.from("fittings_products").select("id, name, part_number").eq("id", productId).maybeSingle(),
      loadPlacements(db, [productId]),
    ]);
    if (sp.error || pr.error) return bad("The shelf map could not be loaded. Try again.");
    if (!pr.data) return bad("That part could not be found.", 404);
    const spots = (sp.data ?? []) as Array<Spot & { location_id?: string | null }>;
    const shop = (spotId: string) => (spotPath(spots, spotId)[0] as (Spot & { location_id?: string | null }) | undefined)?.location_id ?? null;
    const path = spotPath(spots, a.bin_id);
    if (!path.length || !mine.includes(shop(a.bin_id) ?? "")) return bad("That bin isn't on your shelf map.", 403);
    const p = pr.data as { id: string; name: string; part_number: string | null };
    const here = shop(a.bin_id);
    // Each shop keeps its own bin for a part (supabase/add-part-bins.sql). Until
    // that has run a part has one bin in all, and one at another shop stays there.
    if (!placed.ready && placed.rows.some((r) => !mine.includes(r.location_id ?? ""))) return bad(ELSEWHERE, 409);
    const before = (placed.ready ? placed.rows.find((r) => r.location_id === here) : placed.rows[0])?.spot_id ?? null;
    const bin = spotCode(path);
    const wasPath = before ? spotPath(spots, before) : [];
    const was = wasPath.length ? spotCode(wasPath) : null;
    if (before !== a.bin_id) {
      const r = await putInBin(db, productId, a.bin_id);
      if (!r.ok) return bad(r.message);
      await logEvent(db, s, "put_away", { location_id: here ?? undefined, detail: { product_id: productId, name: p.name, bin, was } });
    }
    return json({ ok: true, result: { name: p.name, part_number: p.part_number ?? "", bin, was } });
  }

  // The counter: sales, payments, customers, tax and reports (lib/pos-server.ts) ---------
  if (action.startsWith("pos.")) return runPos(db, s, action, a, { log: (act, extra) => logEvent(db, s, act, extra), stock: () => loadStock(db, s) });

  // Equipment inventory: the machines this dealer has for sale (lib/equipment-server.ts) --
  if (action.startsWith("equip.")) return runEquipment(db, s, action, a, { log: (act, extra) => logEvent(db, s, act, extra) });

  // Service: work orders for this dealer's shop (lib/service-server.ts) ------------------
  if (action.startsWith("service.")) return runService(db, s, action, a, { log: (act, extra) => logEvent(db, s, act, extra) });

  // The dealer's own shelf map: the aisles, shelves and bins in its shops ----------------
  if (action === "map.load" || action === "map.save" || action === "map.remove") {
    const locs = ((await db.from("fittings_locations").select("id, name, code, active").eq("dealer_id", s.dealer.id).eq("kind", "store")).data ?? []) as Array<{ id: string; name: string; code: string | null; active?: boolean }>;
    const mine = locs.filter((l) => l.active !== false).map((l) => l.id);
    const load = async () => {
      const [sp, placed] = await Promise.all([db.from("fittings_shelf_spots").select("*").limit(20000), loadPlacements(db)]);
      if (sp.error) return null;
      const all = (sp.data ?? []) as MapSpot[];
      const own = mySpots(all, mine);
      const ids = new Set(own.map((x) => x.id));
      const counts: Record<string, number> = {};
      for (const r of placed.rows) if (ids.has(r.spot_id)) counts[r.spot_id] = (counts[r.spot_id] ?? 0) + 1;
      return { all, own, counts };
    };
    const got = await load();
    if (!got) return bad("The shelf map could not be loaded. Try again.");
    const view = (g: NonNullable<Awaited<ReturnType<typeof load>>>) => ({
      spots: g.own.map((x) => ({ id: x.id, parent_id: x.parent_id, level: x.level, code: x.code, label: x.label, sort: x.sort, location_id: x.location_id ?? null })),
      counts: g.counts,
      // A code to offer for each shop that has no shelf map yet.
      starts: Object.fromEntries(locs.filter((l) => mine.includes(l.id) && !g.all.some((x) => !x.parent_id && x.location_id === l.id)).map((l) => [l.id, suggestTopCode(g.all, l.code ?? "", l.name)])),
      can_change: s.user.role === "manager",
    });
    if (action === "map.load") return json({ ok: true, result: view(got) });
    if (s.user.role !== "manager") return bad("Only a manager can change the shelf map.", 403);

    if (action === "map.save") {
      const plan = planSave(got.all, mine, {
        id: isId(a.id) ? a.id : null,
        parent_id: isId(a.parent_id) ? a.parent_id : null,
        location_id: isId(a.location_id) ? a.location_id : null,
        level: str(a.level, 40),
        code: str(a.code, 12),
        label: str(a.label, 80),
        count: typeof a.count === "number" ? a.count : 1,
      });
      if (!plan.ok) return bad(plan.message, plan.status);
      const w = plan.kind === "add" ? await db.from("fittings_shelf_spots").insert(plan.rows) : await db.from("fittings_shelf_spots").update(plan.row).eq("id", plan.id);
      // Two people adding the same code at once: the database keeps one.
      if (w.error) return bad(w.error.code === "23505" ? "That code was just taken. Pick another." : "That didn't save. Try again.", w.error.code === "23505" ? 409 : 400);
      if (plan.kind === "add") await logEvent(db, s, "map_added", { location_id: plan.location_id, detail: { codes: plan.codes.slice(0, 60), level: plan.rows[0].level, n: plan.codes.length } });
      else if (plan.was !== plan.code || got.all.find((x) => x.id === plan.id)?.label !== plan.row.label || got.all.find((x) => x.id === plan.id)?.level !== plan.row.level)
        await logEvent(db, s, "map_changed", { location_id: plan.location_id, detail: { code: plan.code, was: plan.was, level: plan.row.level, label: plan.row.label } });
      const next = await load();
      return json({ ok: true, result: { ...(next ? view(next) : view(got)), codes: plan.kind === "add" ? plan.codes : [plan.code] } });
    }

    // map.remove
    if (!isId(a.id)) return bad("That spot no longer exists.");
    const problem = removeProblem(got.all, mine, a.id, got.counts[a.id] ?? 0);
    if (problem) return bad(problem.message, problem.status);
    const code = spotCode(spotPath(got.all, a.id));
    const line = lineOf(got.all, a.id);
    const loc = (spotPath(got.all, a.id)[0] as MapSpot | undefined)?.location_id ?? undefined;
    const d = await db.from("fittings_shelf_spots").delete().eq("id", a.id);
    if (d.error) return bad(d.error.code === "23503" ? "Something still sits in that spot. Move it first." : "That didn't save. Try again.");
    await logEvent(db, s, "map_removed", { location_id: loc, detail: { code, line } });
    const next = await load();
    return json({ ok: true, result: next ? view(next) : view(got) });
  }

  if (action === "count.days.save") {
    if (s.user.role !== "manager") return bad("Only a manager can change how often bins are counted.", 403);
    const days = typeof a.days === "number" && COUNT_DAY_CHOICES.includes(a.days) ? a.days : 0;
    if (!days) return bad("Pick how often from the list.");
    try {
      await setConfig(db, countDaysKey(s.dealer.id), { days });
    } catch {
      return bad("That didn't save. Try again.");
    }
    return json({ ok: true, result: { days } });
  }

  if (action === "stock.count" || action === "stock.sold") {
    if (!isId(a.location_id)) return bad("Pick the location.");
    if (!(await myLocations(db, s)).some((l) => l.id === a.location_id)) return bad("That isn't one of your locations.", 403);
    const who = s.user.name || s.user.email;

    if (action === "stock.count") {
      const raw = Array.isArray(a.lines) ? (a.lines as Payload[]) : [];
      // A guided count names its bin: the bin goes on the record as counted, even when it was empty.
      const binId = typeof a.bin_id === "string" ? a.bin_id.slice(0, 80) : "";
      let binCode = "";
      if (binId && binId !== looseId(a.location_id)) {
        const sp = isId(binId) ? await db.from("fittings_shelf_spots").select("*").limit(20000) : null;
        const path = sp && !sp.error ? spotPath((sp.data ?? []) as Spot[], binId) : [];
        if (!path.length || (path[0] as Spot & { location_id?: string | null }).location_id !== a.location_id || isLoose(binId)) return bad("That bin isn't on this location's shelf map.", 403);
        binCode = spotCode(path);
      }
      if (!raw.length && !binId) return bad("There's nothing to save.");
      if (raw.length > IMPORT_LIMIT) return bad(`Save up to ${IMPORT_LIMIT} counts at a time.`);
      const lines = raw.map((l) => ({ product_id: str(l?.product_id, 80), qty: typeof l?.qty === "number" && Number.isInteger(l.qty) ? l.qty : -1 }));
      if (lines.some((l) => !l.product_id || l.qty < 0 || l.qty > 100000)) return bad("Every count must be a whole number, 0 or more.");
      // What's on the shelf now, to tell a small correction from a big one and to log the change.
      const ids = [...new Set(lines.map((l) => l.product_id))];
      const have = new Map<string, number>();
      const named = new Map<string, string>();
      for (let i = 0; i < ids.length; i += 300) {
        const chunk = ids.slice(i, i + 300);
        const [oh, pn] = await Promise.all([
          db.from("fittings_onhand").select("product_id, qty").eq("location_id", a.location_id).in("product_id", chunk),
          db.from("fittings_products").select("id, name").in("id", chunk),
        ]);
        for (const r of (oh.data ?? []) as Array<{ product_id: string; qty: number }>) have.set(r.product_id, r.qty);
        for (const r of (pn.data ?? []) as Array<{ id: string; name: string }>) named.set(r.id, r.name);
      }
      if (ids.some((id) => !named.has(id))) return bad("One of those parts isn't in the catalog. Email Backroad Iron to add it.");
      const dealer = s.user.role === "worker" ? await db.from("fittings_dealers").select("*").eq("id", s.dealer.id).maybeSingle() : null;
      const rules = readRules(dealer?.data as Record<string, unknown> | null, true);
      const split = splitCounts(lines, (id) => have.get(id) ?? 0, s.user.role, rules);
      // Counts only: a dealer can't change a price or add a part to the catalog here.
      let changed = 0;
      if (split.apply.length) {
        const r = await db.rpc("fittings_import_counts", {
          p_location: a.location_id,
          p_lines: split.apply.map((l) => ({ product_id: l.product_id, qty: l.qty, price_cents: null })),
          p_note: `Dealer page count by ${who}`.slice(0, 120),
        });
        if (r.error) {
          return bad(/no item/.test(r.error.message) ? "One of those parts isn't in the catalog. Email Backroad Iron to add it." : "The counts didn't save. Try again.");
        }
        changed = Number(r.data ?? 0);
      }
      // Big changes by a worker wait for a manager: one open request per part, the newest count wins.
      for (const h of split.hold) {
        const row = { from_qty: h.from, to_qty: h.to, asked_by: s.user.id, asked_name: who, asked_at: new Date().toISOString() };
        const open = await db.from("fittings_count_requests").select("id").eq("location_id", a.location_id).eq("product_id", h.product_id).eq("status", "pending").maybeSingle();
        const saved = open.data
          ? await db.from("fittings_count_requests").update(row).eq("id", open.data.id as number)
          : await db.from("fittings_count_requests").insert({ ...row, dealer_id: s.dealer.id, location_id: a.location_id, product_id: h.product_id });
        if (saved.error) return bad("A count that needed a manager's OK didn't save. Try again.");
      }
      const moved = split.apply.filter((l) => (have.get(l.product_id) ?? 0) !== l.qty);
      if (moved.length > 20) await logEvent(db, s, "counts", { location_id: a.location_id, detail: { lines: moved.length } });
      else for (const l of moved) await logEvent(db, s, "count", { location_id: a.location_id, detail: { product_id: l.product_id, name: named.get(l.product_id), from: have.get(l.product_id) ?? 0, to: l.qty } });
      for (const h of split.hold.slice(0, 50)) await logEvent(db, s, "count_held", { location_id: a.location_id, detail: { product_id: h.product_id, name: named.get(h.product_id), from: h.from, to: h.to } });
      // What each count did, for the guided count's result screen.
      const outcomes: CountOutcome[] = [
        ...split.apply.map((l) => ({ product_id: l.product_id, name: named.get(l.product_id) ?? l.product_id, from: have.get(l.product_id) ?? 0, to: l.qty, held: false })),
        ...split.hold.map((h) => ({ product_id: h.product_id, name: named.get(h.product_id) ?? h.product_id, from: h.from, to: h.to, held: true })),
      ];
      if (binId) await logEvent(db, s, "bin_counted", { location_id: a.location_id, detail: { bin_id: binId, bin: binCode, parts: lines.length, changed: moved.length, held: split.hold.length } });
      return json({ ok: true, result: { changed, waiting: split.hold.length, hold_over: rules.count_hold_over, outcomes, stock: await loadStock(db, s) } });
    }

    const pid = str(a.product_id, 80);
    const qty = typeof a.qty === "number" && Number.isInteger(a.qty) ? a.qty : 0;
    if (!pid || qty < 1 || qty > 1000) return bad("Enter how many were sold.");
    const pr = await db.from("fittings_products").select("price_cents").eq("id", pid).maybeSingle();
    if (pr.error || !pr.data) return bad("That part isn't in the catalog.");
    const r = await db.rpc("fittings_counter_sale", {
      p_location: a.location_id,
      p_lines: [{ product_id: pid, qty, price_cents: typeof pr.data.price_cents === "number" ? pr.data.price_cents : 0 }],
      p_paid_by: "",
      p_note: "Dealer page",
      p_by: who,
    });
    if (r.error) {
      const m = /only (\d+) of/.exec(r.error.message);
      return bad(m ? `Only ${m[1]} on this shelf. Set the count first if that's wrong.` : "The sale didn't save. Try again.");
    }
    await logEvent(db, s, "sold", { location_id: a.location_id, detail: { product_id: pid, qty } });
    return json({ ok: true, result: { sale_id: r.data, stock: await loadStock(db, s) } });
  }

  if (action === "label.rates") {
    const setup = await labelSetup(db, s, a);
    if (setup instanceof Response) return setup;
    const parcel = parcelFrom((a.parcel ?? {}) as Record<string, unknown>);
    if (typeof parcel === "string") return bad(parcel);
    const shop = (await getConfig<Partial<ShipFrom>>(db, "ship_from")) ?? {};
    const fallback: ShipFrom = { name: "", company: "", street1: "", street2: "", city: "", state: "", zip: "", phone: "", email: "", ...shop };
    const { from, own } = locationShipFrom(setup.location, s.dealer.name, fallback);
    if (!own) return bad("Your location needs a street address before a label can print. Email Backroad Iron to add it.");
    let quote: Awaited<ReturnType<typeof getRates>>;
    try {
      quote = await getRates(from, setup.to, parcel, setup.order.email);
    } catch (e) {
      console.error("dealer label rates failed", setup.order.id, (e as Error).message);
      return bad("Rates could not be loaded. Check the package size and try again.");
    }
    if (!quote.rates.length) return bad(quote.note || "No rates came back for that package. Check the size and weight.");
    const key = quoteKey(env.secret);
    const expires = Date.now() + QUOTE_MINUTES * 60_000;
    const quotes: PortalQuote[] = quote.rates.slice(0, 12).map((r) => {
      const charge = labelCharge(r.amount_cents, setup.settings);
      const token = signQuote(
        { order_id: setup.order.id, location_id: setup.location.id, rate_id: r.id, carrier: r.carrier, service: r.service, cost_cents: r.amount_cents, charge_cents: charge, expires },
        key,
      );
      return { carrier: r.carrier, service: r.service, days: r.days, price_cents: charge, token };
    });
    return json({ ok: true, result: { quotes, from: `${from.street1}, ${from.city} ${from.state}` } });
  }

  if (action === "label.buy") {
    const setup = await labelSetup(db, s, a);
    if (setup instanceof Response) return setup;
    const q = readQuote(str(a.token, 4000), quoteKey(env.secret), setup.order.id, setup.location.id, Date.now());
    if (!q) return bad("That price ran out. Get rates again.");
    const format = (await getConfig<string>(db, "label_format")) === "PDF_4x6" ? "PDF_4x6" : "PDF";
    let label: Awaited<ReturnType<typeof buyLabel>>;
    try {
      label = await buyLabel(q.rate_id, format);
    } catch (e) {
      console.error("dealer label buy failed", setup.order.id, (e as Error).message);
      return bad("The label could not be bought. Get rates and try again, or enter the tracking number yourself.");
    }
    const rec = await db.rpc("fittings_dealer_label", {
      p_order_id: setup.order.id,
      p_location: setup.location.id,
      p_carrier: q.carrier,
      p_service: q.service,
      p_tracking: label.tracking_number,
      p_url: label.tracking_url,
      p_transaction: label.transaction_id,
      p_cost: q.cost_cents,
      p_charge: q.charge_cents,
      p_by: s.user.name || s.user.email,
    });
    const result = { label_url: label.label_url, tracking_number: label.tracking_number, carrier: q.carrier, charge_cents: q.charge_cents };
    if (!rec.error) await logEvent(db, s, "label", { order_id: setup.order.id, location_id: setup.location.id, detail: { carrier: q.carrier, tracking: label.tracking_number, charge_cents: q.charge_cents } });
    if (rec.error) {
      // The label exists and was paid for: hand it over, and say plainly it isn't on the order yet.
      console.error("dealer label bought but not recorded", setup.order.id, setup.location.id, label.transaction_id, rec.error.message);
      return json({
        ok: true,
        data: await load(db, s),
        result: { ...result, warning: `The label was bought, but it wasn't saved to order #${setup.order.number}. Print it now, then email Backroad Iron with the order number.` },
      });
    }
    return json({ ok: true, data: await load(db, s), result });
  }

  if (action === "label.url") {
    if (!isId(a.order_id) || !isId(a.location_id)) return bad("Pick the order.");
    const loc = await db.from("fittings_locations").select("dealer_id").eq("id", a.location_id).maybeSingle();
    if (loc.data?.dealer_id !== s.dealer.id) return bad("That isn't one of your locations.", 403);
    const sh = await db.from("fittings_shipments").select("shippo_transaction_id").eq("order_id", a.order_id).eq("location_id", a.location_id).maybeSingle();
    const tx = sh.error ? null : ((sh.data?.shippo_transaction_id as string | null) ?? null);
    if (!tx) return bad("There's no label saved for this shipment.");
    try {
      return json({ ok: true, result: { label_url: await freshLabelUrl(tx) } });
    } catch (e) {
      console.error("dealer label url failed", (e as Error).message);
      return bad("The label could not be opened. Try again.");
    }
  }
  return null;
}

export async function GET() {
  const db = adminDb();
  const s = await currentDealer(db);
  if (!s) return json({ ok: false, message: "Please sign in." }, 401);
  try {
    return json({ ok: true, data: await load(db, s) });
  } catch (e) {
    console.error("dealer load failed", e);
    return json({ ok: false, message: "Your orders could not be loaded. Try again." }, 500);
  }
}

export async function POST(req: Request) {
  if (!sameOrigin(req)) return json({ ok: false, message: "Please sign in again." }, 401);
  let a: Payload;
  try {
    a = (await req.json()) as Payload;
  } catch {
    return json({ ok: false, message: "That request could not be read." }, 400);
  }
  const db = adminDb();
  const action = str(a.action, 30);

  if (action === "login") {
    const problem = await dealerSignIn(db, str(a.email, 120), typeof a.password === "string" ? a.password.slice(0, 200) : "");
    return problem ? json({ ok: false, message: problem }, 401) : json({ ok: true });
  }
  if (action === "logout") {
    await dealerSignOut();
    return json({ ok: true });
  }

  const s = await currentDealer(db);
  if (!s) return json({ ok: false, message: "Please sign in again." }, 401);

  // Nothing else works until an owner accepts the dealer agreement.
  if (action === "terms.accept") {
    const r = await acceptTerms(db, s, a);
    if (!r.ok) return json({ ok: false, message: r.message }, r.status);
    await logEvent(db, s, "terms_accepted", { detail: { kind: a.kind, version: a.version } });
    return json({ ok: true, result: {} });
  }
  if (await agreementLocked(db, s.dealer.id)) return json({ ok: false, message: LOCKED_MESSAGE, locked: true }, 423);

  if (action === "ship") {
    if (!isId(a.order_id) || !isId(a.location_id)) return json({ ok: false, message: "Pick the order." }, 400);
    const loc = await db.from("fittings_locations").select("dealer_id").eq("id", a.location_id).maybeSingle();
    if (loc.data?.dealer_id !== s.dealer.id) return json({ ok: false, message: "That isn't one of your locations." }, 403);
    const carrier = str(a.carrier, 40);
    const tracking = str(a.tracking_number, 80);
    const pickup = a.pickup === true;
    if (!pickup && !tracking) return json({ ok: false, message: "Enter the tracking number." }, 400);
    if (await checkNeeded(db, a.order_id, a.location_id)) return json({ ok: false, message: checkProblem("ship check needed") }, 400);
    const r = await db.rpc("fittings_ship_from_location", {
      p_order_id: a.order_id,
      p_location: a.location_id,
      p_carrier: pickup ? "Picked up" : carrier,
      p_tracking: pickup ? "" : tracking,
      p_url: "",
      p_by: s.user.name || s.user.email,
    });
    if (r.error) {
      const message = /ship check needed/.test(r.error.message)
        ? checkProblem(r.error.message)
        : /no parts on this order|only a paid/.test(r.error.message)
          ? "That order can't be marked shipped from here."
          : "That didn't save. Try again.";
      return json({ ok: false, message }, 400);
    }
    await logEvent(db, s, "shipped", { order_id: a.order_id, location_id: a.location_id, detail: pickup ? { carrier: "Picked up" } : { carrier, tracking } });
    return json({ ok: true, data: await load(db, s), result: { done: r.data === true } });
  }

  if (action === "statement") {
    if (s.user.role !== "manager") return json({ ok: false, message: "The statement is for managers. Ask your manager." }, 403);
    const month = /^\d{4}-\d{2}$/.test(str(a.month, 7)) ? str(a.month, 7) : monthOf(new Date().toISOString());
    const { from, to } = monthRange(month);
    const q = await db.from("fittings_settlements").select("*").eq("dealer_id", s.dealer.id).gte("created_at", from).lt("created_at", to).order("created_at");
    if (q.error) return json({ ok: false, message: "Statements aren't ready yet." }, 400);
    const ids = [...new Set((q.data ?? []).map((r) => r.order_id as string))];
    const nums: Record<string, number> = {};
    if (ids.length) for (const o of (await db.from("fittings_orders").select("id, number").in("id", ids)).data ?? []) nums[o.id as string] = o.number as number;
    const rows = (q.data ?? []).map((r) => readSettlement(r, nums[r.order_id as string] ?? null)).filter((r) => monthOf(r.created_at) === month);
    return json({ ok: true, result: { month, rows } });
  }

  return (await run(action, a, db, s)) ?? json({ ok: false, message: "Unknown action." }, 400);
}
