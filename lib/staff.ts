// Named logins for Backroad Iron's own people: who may do what in the back
// office, and what goes on the record. Pure, so the pages, the server and the
// tests agree.
//
// The owner password (ADMIN_PASSWORD) still works and is the only way to
// manage these logins. A named login is a manager or staff:
//   manager: everything except managing the back-office logins.
//   staff:   the day's work (orders, labels, the counter, receiving and moving
//            stock, the catalog, shelf map). Not prices or costs, not setting or
//            correcting a count, not refunds, statements, settings, dealers or
//            deletes.

export type StaffRole = "owner" | "manager" | "staff";
export type Me = { role: StaffRole; id: string | null; name: string };

export const OWNER: Me = { role: "owner", id: null, name: "Owner" };

export const readStaffRole = (v: unknown): "manager" | "staff" => (v === "manager" ? "manager" : "staff");

export const ROLE_NAME: Record<StaffRole, string> = { owner: "owner", manager: "manager", staff: "staff" };

/** Whole families of actions staff can't use. New actions under these names are closed to staff from the start. */
const STAFF_CLOSED_FAMILIES = ["settings.", "routing.", "statements.", "dealer.", "dealer_user.", "storefront.", "stripe.", "zips.", "location.", "price.", "margin.", "cost.", "import."];
/** Single actions staff can't use: money going back out, and things that can't be undone. */
const STAFF_CLOSED = new Set(["order.return", "core.return", "label.void", "labels.save", "product.delete", "qty.count"]);

export const NOT_ALLOWED = "Your login can't do that. Ask a manager.";
export const PRICE_NEEDS_MANAGER = "Only a manager can change a price, cost or margin.";
export const COUNT_NEEDS_MANAGER = "Only a manager can set or correct a count. You can still receive a shipment and move stock.";

/**
 * Why this role can't run this back-office action, in plain words; null when
 * it can. The payload matters for stock: staff may add a shipment or a
 * returned part, but any other change to a count is a manager's.
 */
export function whyNot(role: StaffRole, action: string, payload: Record<string, unknown> = {}): string | null {
  if (role === "owner") return null;
  // Only the owner password manages the logins themselves; a manager may read the record.
  if (action.startsWith("staff.")) return role === "manager" && action === "staff.activity" ? null : NOT_ALLOWED;
  // The dealer agreement and staff notice are the business's own words: the owner writes and publishes them.
  if (action.startsWith("terms.")) return "Only the owner writes and publishes agreements.";
  if (role === "manager") return null;
  // Staff send a count; a manager answers it.
  if (action === "count.decide") return "Only a manager can approve a count.";
  if (/^(price|margin|cost)\./.test(action)) return PRICE_NEEDS_MANAGER;
  // The survey page can set a part's count too.
  if (action === "qty.count" || action.startsWith("import.") || action === "survey:part.set_qty") return COUNT_NEEDS_MANAGER;
  if (action === "qty.adjust") {
    const adds = (payload.kind === "receive" || payload.kind === "return") && typeof payload.delta === "number" && payload.delta > 0;
    return adds ? null : COUNT_NEEDS_MANAGER;
  }
  // Adding or editing a part is fine; giving it a count along the way is not.
  if (action === "product.create" || action === "product.update") {
    const f = (payload.fields && typeof payload.fields === "object" ? payload.fields : {}) as Record<string, unknown>;
    const count = action === "product.create" ? Number(f.qty ?? 0) !== 0 : "qty" in f;
    if (count) return COUNT_NEEDS_MANAGER;
    if ("price_cents" in f || "cost_cents" in f) return PRICE_NEEDS_MANAGER;
    return null;
  }
  return STAFF_CLOSED.has(action) || STAFF_CLOSED_FAMILIES.some((f) => action.startsWith(f)) ? NOT_ALLOWED : null;
}

/** May this role run this back-office action? */
export function canDo(role: StaffRole, action: string, payload: Record<string, unknown> = {}): boolean {
  return whyNot(role, action, payload) === null;
}

/** Back-office pages staff don't see. The server refuses their actions either way. */
const STAFF_HIDDEN_TABS = new Set(["dealers", "statements", "settings", "terms"]);
export function canSee(role: StaffRole, tab: string): boolean {
  return role !== "staff" || !STAFF_HIDDEN_TABS.has(tab);
}

/** Actions that only read: they don't go on the record. */
export function isRead(action: string): boolean {
  return /\.(list|load|rates|url|history|index|checks|activity)$/.test(action) || action === "lookup.photo";
}

const KEEP = ["order_id", "product_id", "location_id", "dealer_id", "user_id", "to_location_id", "from_location_id", "id", "qty", "status", "role"];

/**
 * What goes on the record beside an action: which order, part, place or
 * person it touched. Never a password, an email, a price list or free text.
 */
export function auditDetail(payload: Record<string, unknown>): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  for (const k of KEEP) {
    const v = payload[k];
    if (typeof v === "string" && v.length > 0 && v.length <= 80) out[k] = v;
    else if (typeof v === "number" && Number.isFinite(v)) out[k] = v;
    else if (typeof v === "boolean") out[k] = v;
  }
  if (Array.isArray(payload.lines)) out.lines = payload.lines.length;
  return out;
}

/** What an action is, in plain words, for the record. */
const ACTION_WORDS: Record<string, string> = {
  "order.update": "updated an order",
  "order.return": "recorded a return or refund",
  "core.return": "credited a core",
  "label.buy": "bought a shipping label",
  "label.void": "voided a shipping label",
  "counter.sale": "rang up a counter sale",
  "qty.adjust": "changed a count",
  "qty.count": "set a count",
  "qty.transfer": "moved stock between locations",
  "qty.transfer_many": "moved stock between locations",
  "import.apply": "loaded a count spreadsheet",
  "product.create": "added a part",
  "product.update": "edited a part",
  "product.delete": "deleted a part",
  "price.set": "changed a price",
  "price.bulk": "changed prices in bulk",
  "margin.set": "changed a margin",
  "cost.set": "changed a cost",
  "photo.delete": "deleted a photo",
  "photo.first": "set a part's main photo",
  "quote.update": "answered a quote request",
  "upc.link": "linked a barcode to a part",
  "return.ask": "asked a dealer to check a return",
  "return.check.close": "closed a dealer's return check",
  "settings.save": "changed the store settings",
  "routing.save": "changed the routing settings",
  "labels.save": "changed the dealer label settings",
  "labels.style.save": "changed the usual label style",
  "storefront.save": "changed a dealer storefront",
  "dealer.save": "saved a dealer",
  "location.save": "saved a location",
  "dealer_user.save": "added a dealer login or reset its password",
  "dealer_user.role": "changed a dealer login's role",
  "dealer_user.disable": "turned a dealer login on or off",
  "dealer_user.owner": "made or removed a dealer's owner",
  "statements.pay": "marked a statement paid",
  "statements.fees": "changed statement fees",
  "alerts.send": "sent the waiting alerts",
  "alerts.retry": "retried a failed alert",
  "lowstock.send": "sent a low-stock alert",
  "zips.load": "loaded the ZIP code table",
  "staff.save": "added a back-office login or reset its password",
  "staff.role": "changed a back-office login's role",
  "staff.disable": "turned a back-office login on or off",
  "sign_in": "signed in",
  "me.password": "changed their own password",
  "count.ask": "sent a count to a manager",
  "count.decide": "answered a count sent by staff",
};

export type StaffEvent = { id: number; user_name: string; role: string; action: string; detail: Record<string, unknown>; created_at: string };

/** Changes made on the other back-office pages are recorded as "<page>:<action>". */
const AREA_WORDS: Record<string, string> = {
  catalog: "edited the catalog",
  spots: "changed the shelf map",
  spacemap: "changed a space map",
  survey: "worked on the shelf survey",
  supplier: "worked on supplier photos",
  capture: "captured a part photo",
  hose: "updated a hose request",
};

/** One line of the back office's record, in plain words. */
export function staffEventText(e: Pick<StaffEvent, "user_name" | "action">): string {
  const who = e.user_name || "Someone";
  const at = e.action.indexOf(":");
  if (at > 0 && AREA_WORDS[e.action.slice(0, at)]) return `${who} ${AREA_WORDS[e.action.slice(0, at)]} (${e.action.slice(at + 1)})`;
  return `${who} ${ACTION_WORDS[e.action] ?? `did: ${e.action}`}`;
}

/** A count staff sent for a manager to approve. */
export type StaffCount = { id: number; product_id: string; name: string; part_number: string; location_id: string | null; place: string; from_qty: number; to_qty: number; note: string; asked_name: string; asked_at: string };

export const STAFF_COUNTS_NOT_SET_UP = "Run supabase/add-staff-counts.sql in the Supabase SQL Editor first.";
export const STAFF_NOT_SET_UP = "Run supabase/add-staff-logins.sql in the Supabase SQL Editor first.";
