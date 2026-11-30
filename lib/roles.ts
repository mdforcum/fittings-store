// Dealer roles and the rules that hang on them: the second check before an
// order ships, and counts that wait for a manager. Pure, so the page, the
// server and the tests agree. The database enforces the same rules
// (supabase/add-dealer-roles.sql); this file decides what to show and say.

export type Role = "manager" | "worker";
export type ShipCheckMode = "off" | "any" | "manager";

/** A dealer's own rules. `ready` is false until the database change has run. */
export type DealerRules = { ready: boolean; ship_check: ShipCheckMode; count_hold_over: number };
export const NO_RULES: DealerRules = { ready: false, ship_check: "off", count_hold_over: 0 };

/** Who packed an order at a location, and who checked it. */
export type ShipCheck = { packed_by: string | null; packed_name: string; packed_at: string; checked_name: string; checked_at: string | null; override_reason: string };

/** Before roles existed every login could do everything, so a missing role reads as manager. */
export function readRole(v: unknown): Role {
  return v === "worker" ? "worker" : "manager";
}

export function readRules(dealer: Record<string, unknown> | null | undefined, tablesReady: boolean): DealerRules {
  if (!dealer || !("ship_check" in dealer) || !tablesReady) return NO_RULES;
  const mode = dealer.ship_check === "any" || dealer.ship_check === "manager" ? dealer.ship_check : "off";
  const hold = typeof dealer.count_hold_over === "number" && dealer.count_hold_over >= 0 ? Math.floor(dealer.count_hold_over) : 0;
  return { ready: true, ship_check: mode, count_hold_over: hold };
}

export const MODE_LABEL: Record<ShipCheckMode, string> = {
  off: "No second check",
  any: "Any second person checks",
  manager: "A manager checks",
};

export type CheckStep =
  /** No second check: ship as usual. */
  | { state: "none" }
  /** Not packed yet. */
  | { state: "pack" }
  /** Packed, waiting for the check. `why` says why this person can't be the one, when they can't. */
  | { state: "wait"; canCheck: boolean; canOverride: boolean; why: string }
  /** Checked: it can ship. */
  | { state: "done" };

/** Where an order stands at a location, and what the person looking at it may do. */
export function checkStep(mode: ShipCheckMode, check: ShipCheck | null | undefined, me: { id: string; role: Role }): CheckStep {
  if (mode === "off") return { state: "none" };
  if (!check) return { state: "pack" };
  if (check.checked_at) return { state: "done" };
  const mine = check.packed_by === me.id;
  const needsManager = mode === "manager" && me.role !== "manager";
  const why = mine ? "You packed this, so someone else has to check it." : needsManager ? "A manager has to check this." : "";
  return { state: "wait", canCheck: !mine && !needsManager, canOverride: me.role === "manager", why };
}

/** An override reason has to say something. The database asks for the same. */
export const OVERRIDE_MIN = 5;

export type CountLine = { product_id: string; qty: number };
export type HeldCount = { product_id: string; from: number; to: number };

/**
 * Sorts a worker's counts into the ones saved now and the ones that wait for a
 * manager: a count waits when it moves the number by more than the dealer's
 * set amount. A manager's counts never wait.
 */
export function splitCounts(lines: CountLine[], now: (productId: string) => number, role: Role, rules: DealerRules): { apply: CountLine[]; hold: HeldCount[] } {
  if (role === "manager" || !rules.ready) return { apply: lines, hold: [] };
  const apply: CountLine[] = [];
  const hold: HeldCount[] = [];
  for (const l of lines) {
    const from = now(l.product_id);
    if (Math.abs(l.qty - from) > rules.count_hold_over) hold.push({ product_id: l.product_id, from, to: l.qty });
    else apply.push(l);
  }
  return { apply, hold };
}

/** The database's refusals, in plain words. */
export function checkProblem(message: string): string {
  if (/ship check needed/.test(message)) return "This order needs a second check before it ships.";
  if (/same person/.test(message)) return "You packed this, so someone else has to check it. A manager can override with a reason.";
  if (/manager needed/.test(message)) return "A manager has to do this.";
  if (/only a manager can override/.test(message)) return "Only a manager can override the second check.";
  if (/give a reason/.test(message)) return "Say why in a few words.";
  if (/not packed yet/.test(message)) return "Mark it packed first.";
  if (/already checked/.test(message)) return "This order was already checked.";
  if (/already decided/.test(message)) return "Someone already answered that one.";
  if (/not one of this dealer/.test(message)) return "That isn't one of your locations.";
  return "That didn't save. Try again.";
}

/** One line of the activity log, in plain words. */
export function eventText(e: { action: string; user_name: string; detail?: Record<string, unknown> | null; order_number?: number | null }): string {
  const who = e.user_name || "Someone";
  const d = e.detail ?? {};
  const order = e.order_number ? ` order #${e.order_number}` : " an order";
  const part = typeof d.name === "string" && d.name ? d.name : typeof d.product_id === "string" ? d.product_id : "a part";
  switch (e.action) {
    case "pulled":
      return `${who} pulled the parts for${order}`;
    case "packed":
      return `${who} packed${order}`;
    case "checked":
      return `${who} checked${order}${d.packed_by ? `, packed by ${String(d.packed_by)}` : ""}`;
    case "override":
      return `${who} overrode the second check on${order}: ${String(d.reason ?? "")}`;
    case "shipped":
      return `${who} shipped${order}${d.tracking ? ` (${String(d.carrier ?? "")} ${String(d.tracking)})`.replace("( ", "(") : ""}`;
    case "label":
      return `${who} bought a label for${order}`;
    case "count":
      return `${who} counted ${part}: ${String(d.from ?? "?")} to ${String(d.to ?? "?")}`;
    case "counts":
      return `${who} saved ${String(d.lines ?? "several")} counts`;
    case "count_held":
      return `${who} counted ${part}: ${String(d.from ?? "?")} to ${String(d.to ?? "?")}, waiting for a manager`;
    case "count_approved":
      return `${who} approved ${String(d.asked_by ?? "a worker")}'s count of ${part}: ${String(d.from ?? "?")} to ${String(d.to ?? "?")}`;
    case "count_declined":
      return `${who} turned down ${String(d.asked_by ?? "a worker")}'s count of ${part}: ${String(d.from ?? "?")} to ${String(d.to ?? "?")}`;
    case "received":
      return `${who} received ${String(d.qty ?? "some")} of ${part}`;
    case "sold":
      return `${who} sold ${String(d.qty ?? 1)} of ${part} at the counter`;
    case "rules":
      return `${who} changed the shop rules`;
    case "bin_counted": {
      const n = Number(d.parts ?? 0);
      const where = d.bin ? `bin ${String(d.bin)}` : "the parts with no bin";
      const extra = `${Number(d.changed ?? 0) ? `, ${Number(d.changed)} changed` : ""}${Number(d.held ?? 0) ? `, ${Number(d.held)} waiting for a manager` : ""}`;
      return `${who} counted ${where}: ${n ? `${n} part${n === 1 ? "" : "s"}${extra}` : "empty"}`;
    }
    case "return_started":
      return `${who} started a return on${order}: ${Number(d.parts ?? 0)} part${Number(d.parts ?? 0) === 1 ? "" : "s"} brought back`;
    case "return_checked":
      return `${who} checked a return on${order}: ${String(d.back ?? 0)} of ${String(d.asked ?? "?")} came back`;
    case "pos_sale": {
      const total = typeof d.total_cents === "number" ? ` for $${(d.total_cents / 100).toFixed(2)}` : "";
      const owed = typeof d.owed_cents === "number" && d.owed_cents > 0 ? `, $${(d.owed_cents / 100).toFixed(2)} on account` : "";
      const tax = d.taxed === false ? ", no sales tax" : "";
      return `${who} rang up counter sale ${String(d.number ?? "")}${d.customer ? ` to ${String(d.customer)}` : ""}${total}${owed}${tax}`;
    }
    case "pos_oversell":
      return `${who} sold ${String(d.sold_qty ?? "")} of ${String(d.name ?? "a part")} past the shelf count on sale ${String(d.number ?? "")}: the count said ${String(d.system_qty ?? "")}, ${who} counted ${String(d.counted_qty ?? "")} on the shelf. A manager needs to set the true count`;
    case "pos_oversell_settled":
      return `${who} set the count of ${String(d.name ?? "a part")} to ${String(d.qty ?? "")} after it was sold past the shelf count${d.sold_by ? ` by ${String(d.sold_by)}` : ""}${d.note ? `: ${String(d.note)}` : ""}`;
    case "pos_drawer_open":
      return `${who} opened a cash drawer with $${(Number(d.start_cents ?? 0) / 100).toFixed(2)}`;
    case "pos_drawer_move":
      return `${who} ${d.kind === "paid_in" ? "put" : d.kind === "drop" ? "moved" : "paid"} $${(Number(d.amount_cents ?? 0) / 100).toFixed(2)} ${d.kind === "paid_in" ? "into the cash drawer" : d.kind === "drop" ? "from the cash drawer to the safe" : "out of the cash drawer"}: ${String(d.reason ?? "")}`;
    case "pos_drawer_close": {
      const off = Number(d.over_short_cents ?? 0);
      return `${who} closed ${d.opened_by && d.opened_by !== who ? `${String(d.opened_by)}'s` : "a"} cash drawer: counted $${(Number(d.counted_cents ?? 0) / 100).toFixed(2)}, ${off === 0 ? "even" : off > 0 ? `over by $${(off / 100).toFixed(2)}` : `short by $${(-off / 100).toFixed(2)}`}${d.note ? ` (${String(d.note)})` : ""}`;
    }
    case "pos_drawer_check":
      return `${who} checked ${d.opened_by ? `${String(d.opened_by)}'s` : "a"} closed cash drawer${d.note ? `: ${String(d.note)}` : ""}`;
    case "pos_contact":
      return `${who} ${d.new ? "added" : "changed"} ${String(d.what ?? "a contact")} on ${String(d.customer ?? "a customer")}'s account${d.can_charge ? " (may charge to the account)" : ""}`;
    case "pos_machine":
      return `${who} ${d.new ? "added" : "changed"} ${String(d.customer ?? "a customer")}'s machine: ${String(d.what ?? "")}`;
    case "pos_customer_note":
      return `${who} added a note on ${String(d.customer ?? "a customer")}`;
    case "pos_payment":
      return `${who} took $${(Number(d.amount_cents ?? 0) / 100).toFixed(2)} on account from ${String(d.customer || "a customer")}`;
    case "pos_void":
      return `${who} voided counter sale ${String(d.number ?? "")}: ${String(d.reason ?? "")}`;
    case "pos_customer":
      return `${who} ${d.new ? "added" : "changed"} customer ${String(d.customer ?? "")}`;
    case "pos_settings":
      return `${who} changed the counter's settings`;
    case "service_opened":
      return `${who} ${d.estimate ? "wrote up an estimate" : "opened work order"} ${String(d.number ?? "")}${d.shop_job ? " on a shop unit" : d.customer ? ` for ${String(d.customer)}` : ""}${d.machine ? `: ${String(d.machine)}` : ""}`;
    case "service_status": {
      const now: Record<string, string> = { open: "opened", waiting: "marked waiting", done: "marked done", closed: "closed", cancelled: "cancelled" };
      return `${who} ${now[String(d.now)] ?? "changed"} work order ${String(d.number ?? "")}${d.why ? `: ${String(d.why)}` : ""}`;
    }
    case "service_approved":
      return `${who} wrote down the customer's OK on work order ${String(d.number ?? "")}: ${String(d.by ?? "")}${d.cents != null ? `, up to $${(Number(d.cents) / 100).toFixed(2)}` : ""}`;
    case "service_invoiced":
      return `${who} billed work order ${String(d.number ?? "")}${d.customer ? ` to ${String(d.customer)}` : ""} for $${(Number(d.total_cents ?? 0) / 100).toFixed(2)} (invoice ${String(d.invoice ?? "")})`;
    case "terms_accepted":
      return d.kind === "dealer_agreement" ? `${who} accepted version ${String(d.version ?? "")} of the terms of service for the dealership` : `${who} read version ${String(d.version ?? "")} of the staff notice`;
    case "service_clock_on":
      return `${who} clocked on a work order`;
    case "service_clock_off":
      return d.by_manager ? `${who} clocked ${String(d.for ?? "someone")} off a work order` : `${who} clocked off a work order`;
    case "service_clock_fixed":
      return `${who} changed ${String(d.for ?? "someone")}'s clocked time: ${String(d.why ?? "")}`;
    case "service_clock_billed":
      return `${who} added clocked time to a work order as labor`;
    case "service_settings":
      if (d.note_only) return `${who} changed the words printed on estimates and work orders`;
      return `${who} set the shop's labor rate to $${(Number(d.labor_rate_cents ?? 0) / 100).toFixed(2)} an hour${d.tax_labor ? ", with sales tax on labor" : ""}`;
    case "service_listing": {
      const where = d.on_backroad && d.on_dealer_site ? "on Backroad Iron and on your own website" : d.on_backroad ? "on Backroad Iron" : d.on_dealer_site ? "on your own website" : "";
      // While requests through the site are off, the switches only list the shop on the Service page.
      if (!d.requests) return where ? `${who} listed ${String(d.shop ?? "the shop")} on the Service page ${where}` : `${who} took ${String(d.shop ?? "the shop")} off the Service page`;
      return where ? `${who} set ${String(d.shop ?? "the shop")} to take service requests ${where}` : `${who} switched off service requests for ${String(d.shop ?? "the shop")}`;
    }
    case "service_request_started":
      return `${who} wrote up service request ${String(d.request ?? "")} from ${String(d.name ?? "a customer")} as an estimate${d.machine ? `: ${String(d.machine)}` : ""}`;
    case "service_request_passed":
      return `${who} passed on service request ${String(d.request ?? "")} from ${String(d.name ?? "a customer")}: ${String(d.why ?? "")}`;
    case "equip_added":
      return `${who} added a unit to equipment: ${String(d.unit ?? "")}${d.stock_number ? ` (${String(d.stock_number)})` : ""}`;
    case "equip_changed":
      return `${who} changed the details of ${String(d.unit ?? "a unit")}`;
    case "equip_price": {
      const p = (v: unknown) => (v == null ? "call for price" : `$${(Number(v) / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })}`);
      return `${who} changed the asking price of ${String(d.unit ?? "a unit")} from ${p(d.was)} to ${p(d.now)}`;
    }
    case "equip_shown": {
      const where = d.dealer_site && d.backroad ? "it now shows on your site and on Backroad Iron" : d.dealer_site ? "it now shows on your site only" : d.backroad ? "it now shows on Backroad Iron only" : "it is no longer shown to the public";
      return `${who} changed where ${String(d.unit ?? "a unit")} shows: ${where}`;
    }
    case "equip_hold":
      return `${who} put ${String(d.unit ?? "a unit")} on hold for ${String(d.held_for ?? "a customer")}`;
    case "equip_release":
      return `${who} took ${String(d.unit ?? "a unit")} off hold`;
    case "equip_sold":
      return `${who} marked ${String(d.unit ?? "a unit")} sold${d.customer ? ` to ${String(d.customer)}` : ""}${d.price_cents != null ? ` for $${(Number(d.price_cents) / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })}` : ""}`;
    case "equip_unsold":
      return `${who} put ${String(d.unit ?? "a unit")} back in stock: the sale did not go through`;
    case "equip_removed":
      return `${who} removed ${String(d.unit ?? "a unit")} from equipment: ${String(d.why ?? "")}`;
    case "equip_restored":
      return `${who} put ${String(d.unit ?? "a unit")} back in stock`;
    case "pos_rate":
      return `${who} set the sales tax rate to ${(Math.round(Number(d.rate ?? 0) * 100000) / 1000).toString()}% from ${String(d.effective_from ?? "")}`;
    case "map_added": {
      const codes = Array.isArray(d.codes) ? (d.codes as unknown[]).map(String) : [];
      const n = Number(d.n ?? codes.length) || codes.length;
      return n > 1 ? `${who} added ${n} spots to the shelf map: ${codes[0] ?? "?"} to ${codes[codes.length - 1] ?? "?"}` : `${who} added ${codes[0] ?? "a spot"} to the shelf map`;
    }
    case "map_changed":
      return `${who} changed ${String(d.was ?? "a spot")} on the shelf map${d.code && d.code !== d.was ? `: it is now ${String(d.code)}` : ""}`;
    case "map_removed":
      return `${who} removed ${String(d.code ?? "a spot")} from the shelf map`;
    case "put_away":
      return `${who} put ${String(d.name ?? "a part")} in bin ${String(d.bin ?? "?")}${d.was && d.was !== d.bin ? ` (it was in ${String(d.was)})` : ""}`;
    case "password_changed":
      return `${who} changed their own password`;
    case "team_added":
      return `${who} added a login for ${String(d.whose ?? "someone")} (${String(d.role ?? "worker")})`;
    case "team_password":
      return `${who} set a new password for ${String(d.whose ?? "someone")}`;
    case "team_role":
      return `${who} made ${String(d.whose ?? "someone")} a ${String(d.role ?? "worker")}`;
    case "team_owner":
      return d.owner ? `${who} made ${String(d.whose ?? "someone")} an owner` : `${who} removed owner from ${String(d.whose ?? "someone")}`;
    case "team_off":
      return `${who} turned ${String(d.whose ?? "someone")}'s login off`;
    case "team_on":
      return `${who} turned ${String(d.whose ?? "someone")}'s login back on`;
    case "switched":
      return d.from && d.from !== who ? `${who} took over from ${String(d.from)} with a PIN` : `${who} carried on with a PIN`;
    case "pin_set":
      return `${who} set a PIN`;
    case "pin_cleared":
      return d.whose && d.whose !== who ? `${who} cleared ${String(d.whose)}'s PIN` : `${who} removed their PIN`;
    case "pin_locked":
      return `${String(d.target ?? "Someone")}'s PIN was locked after too many wrong tries, while ${who} was signed in`;
    default:
      return `${who}: ${e.action}`;
  }
}
