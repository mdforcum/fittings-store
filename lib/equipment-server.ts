// The server side of a dealer's equipment inventory (supabase/add-equipment.sql).
// Every action is tied to the signed-in dealer: nothing here reads or writes
// another dealer's units.
//
// Anyone signed in can add a unit, fill in what it is, add photos, and put it
// on hold or take it off. A manager sets the price, says where it shows, marks
// it sold, puts it back in stock, and removes it.
//
// Works before the SQL has run: the page then says equipment isn't switched on.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { DealerSession } from "./dealer-session";
import { EQUIPMENT_NOT_SET_UP, equipmentProblem, parsePrice, readUnit, unitName, unitRow, type Unit, type UnitEvent, type UnitInput } from "./equipment";
import { T, json } from "./server";

type Payload = Record<string, unknown>;
export type EquipmentHelpers = {
  /** Writes one line on the dealer's activity record. */
  log: (action: string, extra: { location_id?: string; detail?: Record<string, unknown> }) => Promise<void>;
};

export type EquipmentData = {
  /** True once supabase/add-equipment.sql has run. */
  ready: boolean;
  /** Newest change first. Removed units are included; the page hides them unless asked. */
  units: Unit[];
  /** The dealer's customers, for "who bought it". */
  customers: Array<{ id: string; name: string; company: string }>;
  locations: Array<{ id: string; name: string }>;
};

const CAP = 3000;
const MANAGERS_ONLY = "That is a manager's call. Ask your manager.";
const bad = (message: string, status = 400) => json({ ok: false, message }, status);
const str = (v: unknown, max = 200) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const isId = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const isDay = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T12:00:00Z`));
const missing = (e: { code?: string; message?: string } | null) => !!e && (e.code === "42P01" || e.code === "PGRST205" || e.code === "PGRST202" || /does not exist|schema cache/i.test(e.message ?? ""));

export async function loadEquipment(db: SupabaseClient, dealerId: string): Promise<EquipmentData> {
  const [ur, cr, lr] = await Promise.all([
    db.from("fittings_equipment").select("*").eq("dealer_id", dealerId).order("updated_at", { ascending: false }).limit(CAP),
    db.from("fittings_pos_customers").select("id, name, company").eq("dealer_id", dealerId).order("name").limit(CAP),
    db.from("fittings_locations").select("id, name, active, sort").eq("dealer_id", dealerId).eq("kind", "store").order("sort").limit(200),
  ]);
  const locations = ((lr.data ?? []) as Array<{ id: string; name: string; active: boolean }>).filter((l) => l.active).map((l) => ({ id: l.id, name: l.name }));
  if (ur.error) return { ready: false, units: [], customers: [], locations };
  return {
    ready: true,
    units: ((ur.data ?? []) as Payload[]).map(readUnit),
    // Before the counter is switched on a dealer has no customer list; equipment still works.
    customers: cr.error ? [] : ((cr.data ?? []) as Array<{ id: string; name: string; company: string | null }>).map((c) => ({ id: c.id, name: c.name, company: c.company ?? "" })),
    locations,
  };
}

/** How many units a dealer has on the lot (in stock or on hold). 0 before the SQL has run. */
export async function unitsOnLot(db: SupabaseClient, dealerId: string): Promise<number> {
  const r = await db.from("fittings_equipment").select("id").eq("dealer_id", dealerId).in("status", ["in_stock", "on_hold"]).limit(CAP);
  return r.error ? 0 : (r.data ?? []).length;
}

export async function runEquipment(db: SupabaseClient, s: DealerSession, action: string, a: Payload, h: EquipmentHelpers): Promise<Response> {
  const manager = s.user.role === "manager";
  const by = s.user.name || s.user.email;
  const mine = (id: string) => db.from("fittings_equipment").select("*").eq("dealer_id", s.dealer.id).eq("id", id).maybeSingle();
  const done = async (extra: Record<string, unknown> = {}) => json({ ok: true, result: { equipment: await loadEquipment(db, s.dealer.id), ...extra } });
  const refused = (e: { code?: string; message?: string } | null, fallback: string) => {
    if (missing(e)) return bad(EQUIPMENT_NOT_SET_UP, 409);
    return bad(equipmentProblem(e?.message ?? "", e?.code) ?? fallback, e?.code === "23505" ? 409 : 400);
  };

  if (action === "equip.load") return done();

  if (action === "equip.save") {
    const id = a.id == null || a.id === "" ? null : a.id;
    if (id !== null && !isId(id)) return bad("Pick the unit again.");
    const input = (typeof a.unit === "object" && a.unit ? a.unit : {}) as UnitInput;
    const built = unitRow(input, manager);
    if ("problem" in built) return bad(built.problem);
    const row = built.row;
    if (row.location_id !== null && !isId(row.location_id)) return bad("Pick the lot from the list.");

    if (id === null) {
      const r = await db.from("fittings_equipment").insert({ ...row, dealer_id: s.dealer.id, changed_by: by }).select("*").single();
      if (r.error || !r.data) return refused(r.error, "That unit didn't save. Try again.");
      const u = readUnit(r.data as Payload);
      await h.log("equip_added", { location_id: u.location_id ?? undefined, detail: { unit_id: u.id, unit: unitName(u), stock_number: u.stock_number, price_cents: u.price_cents } });
      return done({ id: u.id });
    }

    const before = await mine(id);
    if (before.error) return refused(before.error, "That unit could not be opened. Try again.");
    if (!before.data) return bad("That unit isn't on your list any more.", 404);
    const was = readUnit(before.data as Payload);
    const r = await db.from("fittings_equipment").update({ ...row, changed_by: by }).eq("dealer_id", s.dealer.id).eq("id", id).select("*").single();
    if (r.error || !r.data) return refused(r.error, "That change didn't save. Try again.");
    const u = readUnit(r.data as Payload);
    if (u.price_cents !== was.price_cents) await h.log("equip_price", { detail: { unit_id: u.id, unit: unitName(u), was: was.price_cents, now: u.price_cents } });
    if (u.show_dealer_site !== was.show_dealer_site || u.show_backroad !== was.show_backroad) await h.log("equip_shown", { detail: { unit_id: u.id, unit: unitName(u), dealer_site: u.show_dealer_site, backroad: u.show_backroad } });
    await h.log("equip_changed", { detail: { unit_id: u.id, unit: unitName(u) } });
    return done({ id: u.id });
  }

  // Everything below acts on one unit of this dealer's.
  if (!isId(a.id)) return bad("Pick the unit again.");
  const found = await mine(a.id);
  if (found.error) return refused(found.error, "That unit could not be opened. Try again.");
  if (!found.data) return bad("That unit isn't on your list any more.", 404);
  const unit = readUnit(found.data as Payload);
  const name = unitName(unit);
  const change = async (set: Record<string, unknown>) => {
    const r = await db.from("fittings_equipment").update({ ...set, changed_by: by }).eq("dealer_id", s.dealer.id).eq("id", unit.id);
    return r.error;
  };

  if (action === "equip.history") {
    const r = await db.from("fittings_equipment_events").select("id, kind, detail, by_name, created_at").eq("dealer_id", s.dealer.id).eq("equipment_id", unit.id).order("id", { ascending: false }).limit(200);
    if (r.error) return refused(r.error, "The history could not be loaded. Try again.");
    return json({ ok: true, result: { events: (r.data ?? []) as UnitEvent[] } });
  }

  if (action === "equip.hold") {
    if (unit.status !== "in_stock" && unit.status !== "on_hold") return bad("Only a unit that is in stock can go on hold.", 409);
    const heldFor = str(a.held_for, 120);
    if (!heldFor) return bad("Say who it is held for, so the next person knows.");
    const e = await change({ status: "on_hold", held_for: heldFor });
    if (e) return refused(e, "That didn't save. Try again.");
    await h.log("equip_hold", { detail: { unit_id: unit.id, unit: name, held_for: heldFor } });
    return done({ id: unit.id });
  }

  if (action === "equip.release") {
    if (unit.status !== "on_hold") return bad("This unit isn't on hold.", 409);
    const e = await change({ status: "in_stock" });
    if (e) return refused(e, "That didn't save. Try again.");
    await h.log("equip_release", { detail: { unit_id: unit.id, unit: name } });
    return done({ id: unit.id });
  }

  if (action === "equip.photo.remove" || action === "equip.photo.first") {
    const path = str(a.path, 300);
    if (!unit.photos.includes(path)) return bad("That photo is already gone.", 404);
    const rest = unit.photos.filter((p) => p !== path);
    const e = await change({ photos: action === "equip.photo.first" ? [path, ...rest] : rest });
    if (e) return refused(e, "That didn't save. Try again.");
    if (action === "equip.photo.remove") await db.storage.from(T.bucket).remove([path]);
    return done({ id: unit.id });
  }

  // The rest is a manager's call.
  if (!manager) return bad(MANAGERS_ONLY, 403);

  if (action === "equip.show") {
    if (typeof a.show_dealer_site !== "boolean" || typeof a.show_backroad !== "boolean") return bad("Pick where it shows.");
    const e = await change({ show_dealer_site: a.show_dealer_site, show_backroad: a.show_backroad });
    if (e) return refused(e, "That didn't save. Try again.");
    await h.log("equip_shown", { detail: { unit_id: unit.id, unit: name, dealer_site: a.show_dealer_site, backroad: a.show_backroad } });
    return done({ id: unit.id });
  }

  if (action === "equip.sell") {
    const customerId = a.customer_id == null || a.customer_id === "" ? null : a.customer_id;
    if (customerId !== null && !isId(customerId)) return bad("Pick the customer from the list.");
    if (!isDay(a.sold_on)) return bad("Pick the day it sold.");
    const price = parsePrice(a.price);
    if (Number.isNaN(price)) return bad("Type what it sold for in dollars, like 39000, or leave it blank.");
    const r = await db.rpc("fittings_equipment_sell", { p_dealer: s.dealer.id, p_id: unit.id, p_customer: customerId, p_price_cents: price, p_on: a.sold_on, p_by: by });
    if (r.error) return refused(r.error, "That didn't save. Try again.");
    const fresh = await loadEquipment(db, s.dealer.id);
    const buyer = fresh.customers.find((c) => c.id === customerId);
    await h.log("equip_sold", { detail: { unit_id: unit.id, unit: name, price_cents: price, customer: buyer ? buyer.name : "", sold_on: a.sold_on } });
    return json({ ok: true, result: { equipment: fresh, id: unit.id } });
  }

  if (action === "equip.unsell") {
    const r = await db.rpc("fittings_equipment_unsell", { p_dealer: s.dealer.id, p_id: unit.id, p_by: by });
    if (r.error) return refused(r.error, "That didn't save. Try again.");
    await h.log("equip_unsold", { detail: { unit_id: unit.id, unit: name } });
    return done({ id: unit.id });
  }

  if (action === "equip.remove") {
    if (unit.status === "sold") return bad("This unit is sold. If the sale fell through, put it back in stock first.", 409);
    if (unit.status === "removed") return bad("This unit is already removed.", 409);
    const why = str(a.why, 200);
    if (!why) return bad("Say why it is being removed, like traded away or entered twice.");
    const e = await change({ status: "removed", removed_why: why });
    if (e) return refused(e, "That didn't save. Try again.");
    await h.log("equip_removed", { detail: { unit_id: unit.id, unit: name, why } });
    return done({ id: unit.id });
  }

  if (action === "equip.restore") {
    if (unit.status !== "removed") return bad("This unit isn't removed.", 409);
    const e = await change({ status: "in_stock" });
    if (e) return refused(e, "That didn't save. Try again.");
    await h.log("equip_restored", { detail: { unit_id: unit.id, unit: name } });
    return done({ id: unit.id });
  }

  return bad("That action isn't known.", 400);
}
