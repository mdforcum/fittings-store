// Named logins for Backroad Iron's own people: who may do what in the back
// office, and what goes on the record. Pure, so the pages, the server and the
// tests agree.
//
// The owner password (ADMIN_PASSWORD) still works and is the only way to
// manage these logins. A named login is a manager or staff:
//   manager: everything except managing the back-office logins.
//   staff:   the day's work (orders, labels, the counter, stock, the catalog,
//            shelf map). Not refunds, statements, settings, dealers or deletes.

export type StaffRole = "owner" | "manager" | "staff";
export type Me = { role: StaffRole; id: string | null; name: string };

export const OWNER: Me = { role: "owner", id: null, name: "Owner" };

export const readStaffRole = (v: unknown): "manager" | "staff" => (v === "manager" ? "manager" : "staff");

export const ROLE_NAME: Record<StaffRole, string> = { owner: "owner", manager: "manager", staff: "staff" };

/** Whole families of actions staff can't use. New actions under these names are closed to staff from the start. */
const STAFF_CLOSED_FAMILIES = ["settings.", "routing.", "statements.", "dealer.", "dealer_user.", "storefront.", "stripe.", "zips.", "location."];
/** Single actions staff can't use: money going back out, and things that can't be undone. */
const STAFF_CLOSED = new Set(["order.return", "core.return", "label.void", "labels.save", "product.delete"]);

/** May this role run this back-office action? */
export function canDo(role: StaffRole, action: string): boolean {
  if (role === "owner") return true;
  // Only the owner password manages the logins themselves; a manager may read the record.
  if (action.startsWith("staff.")) return role === "manager" && action === "staff.activity";
  if (role === "manager") return true;
  return !STAFF_CLOSED.has(action) && !STAFF_CLOSED_FAMILIES.some((f) => action.startsWith(f));
}

export const NOT_ALLOWED = "Your login can't do that. Ask a manager.";

/** Back-office pages staff don't see. The server refuses their actions either way. */
const STAFF_HIDDEN_TABS = new Set(["dealers", "statements", "settings"]);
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
};

export type StaffEvent = { id: number; user_name: string; role: string; action: string; detail: Record<string, unknown>; created_at: string };

/** One line of the back office's record, in plain words. */
export function staffEventText(e: Pick<StaffEvent, "user_name" | "action">): string {
  return `${e.user_name || "Someone"} ${ACTION_WORDS[e.action] ?? `did: ${e.action}`}`;
}

export const STAFF_NOT_SET_UP = "Run supabase/add-staff-logins.sql in the Supabase SQL Editor first.";
