// Service: work orders for a dealer's shop (supabase/add-service.sql). Types,
// checks, sums and plain words shared by the dealer page and the tests.
// Money is whole cents. Hours go to two places (1.25 is an hour and a quarter).
import { NEEDS_ACCOUNT, NO_RATE, WAITING_ON_COUNT, money } from "./pos.ts";

export type OrderStatus = "estimate" | "open" | "waiting" | "done" | "invoiced" | "closed" | "cancelled";
export type OrderKind = "customer" | "shop";
export type LineKind = "labor" | "part" | "other";
export type ApprovalWay = "in_person" | "phone" | "text" | "email" | "signed";

export const STATUSES: OrderStatus[] = ["estimate", "open", "waiting", "done", "invoiced", "closed", "cancelled"];
export const STATUS_WORDS: Record<OrderStatus, string> = {
  estimate: "Estimate",
  open: "Open",
  waiting: "Waiting",
  done: "Done, ready to bill",
  invoiced: "Billed",
  closed: "Closed",
  cancelled: "Cancelled",
};
/** Jobs still in the shop, in the order the list shows them. */
export const ACTIVE: OrderStatus[] = ["done", "open", "waiting", "estimate"];
export const APPROVAL_WAYS: ApprovalWay[] = ["in_person", "phone", "text", "email", "signed"];
export const APPROVAL_WORDS: Record<ApprovalWay, string> = { in_person: "In person", phone: "By phone", text: "By text", email: "By email", signed: "Signed the estimate" };

export const SERVICE_NOT_SET_UP = "Service isn't switched on for this shop yet. Email Backroad Iron and we'll switch it on.";
export const NO_LABOR_RATE = "A manager needs to set the shop's labor rate first, under Service settings.";
export const MANAGERS_ONLY = "That is a manager's call. Ask your manager.";

// ---- Settings --------------------------------------------------------------------------------
export type ServiceSettings = {
  /** What an hour of labor is billed at. 0 until a manager sets it. */
  labor_rate_cents: number;
  /** Always false: Backroad Iron adds no sales tax to labor (a decision of Nov 30, 2026). Kept so older saved settings still read. */
  tax_labor: false;
  /** The shop's own words, printed at the bottom of every estimate and work order. */
  print_note: string;
  /** Clocked time becomes labor rounded to this many minutes, to the nearest: 1, 6 or 15. */
  clock_round_minutes: 1 | 6 | 15;
};
export const SERVICE_DEFAULTS: ServiceSettings = { labor_rate_cents: 0, tax_labor: false, print_note: "", clock_round_minutes: 6 };
/** The most the shop's own words on a printed estimate or work order can run to. */
export const PRINT_NOTE_MAX = 1500;
export const serviceKey = (dealerId: string) => `service:${dealerId}`;
/** The most an hour of labor can be set to: a guard against a slipped decimal. */
export const RATE_MAX_CENTS = 100000;

export function readServiceSettings(raw: unknown): ServiceSettings {
  const r = (typeof raw === "object" && raw ? raw : {}) as Record<string, unknown>;
  const rate = typeof r.labor_rate_cents === "number" && Number.isInteger(r.labor_rate_cents) && r.labor_rate_cents >= 0 && r.labor_rate_cents <= RATE_MAX_CENTS ? r.labor_rate_cents : 0;
  const step = r.clock_round_minutes === 1 || r.clock_round_minutes === 15 ? r.clock_round_minutes : 6;
  return { labor_rate_cents: rate, tax_labor: false, print_note: typeof r.print_note === "string" ? r.print_note.slice(0, PRINT_NOTE_MAX) : "", clock_round_minutes: step };
}

// ---- Rows as the page reads them -------------------------------------------------------------
export type WorkOrder = {
  id: number;
  location_id: string;
  kind: OrderKind;
  customer_id: string | null;
  customer_name: string;
  machine_id: string | null;
  equipment_id: string | null;
  machine_make: string;
  machine_model: string;
  machine_year: number | null;
  machine_serial: string;
  hours_in: number | null;
  complaint: string;
  cause: string;
  correction: string;
  note: string;
  status: OrderStatus;
  waiting_on: string;
  cancel_why: string;
  assigned_to: string | null;
  assigned_name: string;
  promised_on: string | null;
  approved_cents: number | null;
  approved_by: string;
  approved_how: ApprovalWay | "";
  approved_at: string | null;
  approval_taken_by: string;
  sale_id: number | null;
  opened_by: string;
  created_at: string;
  updated_at: string;
  done_at: string | null;
  closed_at: string | null;
  /** What the job's lines come to before tax. Filled in for the list. */
  subtotal_cents: number;
};

export type ServiceLine = {
  id: number;
  order_id: number;
  kind: LineKind;
  description: string;
  product_id: string | null;
  part_number: string;
  qty: number;
  price_cents: number;
  amount_cents: number;
  taxable: boolean;
  no_charge: boolean;
  pulled: boolean;
  tech_name: string;
  added_by: string;
  created_at: string;
  removed: boolean;
  removed_by: string;
};

export type OrderEvent = { id: number; kind: string; detail: Record<string, unknown>; by_name: string; created_at: string };

type Row = Record<string, unknown>;
const txt = (v: unknown) => (typeof v === "string" ? v : "");
const num = (v: unknown) => (v == null || v === "" || !Number.isFinite(Number(v)) ? 0 : Number(v));
const numOrNull = (v: unknown) => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const okDay = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T12:00:00Z`));

export function readOrder(r: Row, subtotal = 0): WorkOrder {
  return {
    id: num(r.id),
    location_id: txt(r.location_id),
    kind: r.kind === "shop" ? "shop" : "customer",
    customer_id: txt(r.customer_id) || null,
    customer_name: txt(r.customer_name),
    machine_id: txt(r.machine_id) || null,
    equipment_id: txt(r.equipment_id) || null,
    machine_make: txt(r.machine_make),
    machine_model: txt(r.machine_model),
    machine_year: numOrNull(r.machine_year),
    machine_serial: txt(r.machine_serial),
    hours_in: numOrNull(r.hours_in),
    complaint: txt(r.complaint),
    cause: txt(r.cause),
    correction: txt(r.correction),
    note: txt(r.note),
    status: STATUSES.includes(r.status as OrderStatus) ? (r.status as OrderStatus) : "open",
    waiting_on: txt(r.waiting_on),
    cancel_why: txt(r.cancel_why),
    assigned_to: txt(r.assigned_to) || null,
    assigned_name: txt(r.assigned_name),
    promised_on: okDay(r.promised_on) ? r.promised_on : null,
    approved_cents: numOrNull(r.approved_cents),
    approved_by: txt(r.approved_by),
    approved_how: APPROVAL_WAYS.includes(r.approved_how as ApprovalWay) ? (r.approved_how as ApprovalWay) : "",
    approved_at: txt(r.approved_at) || null,
    approval_taken_by: txt(r.approval_taken_by),
    sale_id: numOrNull(r.sale_id),
    opened_by: txt(r.opened_by),
    created_at: txt(r.created_at),
    updated_at: txt(r.updated_at),
    done_at: txt(r.done_at) || null,
    closed_at: txt(r.closed_at) || null,
    subtotal_cents: subtotal,
  };
}

export function readServiceLine(r: Row): ServiceLine {
  return {
    id: num(r.id),
    order_id: num(r.order_id),
    kind: r.kind === "labor" || r.kind === "other" ? r.kind : "part",
    description: txt(r.description),
    product_id: txt(r.product_id) || null,
    part_number: txt(r.part_number),
    qty: num(r.qty),
    price_cents: num(r.price_cents),
    amount_cents: num(r.amount_cents),
    taxable: r.taxable === true,
    no_charge: r.no_charge === true,
    pulled: r.pulled === true,
    tech_name: txt(r.tech_name),
    added_by: txt(r.added_by),
    created_at: txt(r.created_at),
    removed: !!r.removed_at,
    removed_by: txt(r.removed_by),
  };
}

// ---- Words and sums --------------------------------------------------------------------------
/** "MCD-W00012": the shop's code, a W for work order, and the number. */
export function workOrderNumber(code: string, id: number): string {
  return `${code ? `${code}-` : ""}W${String(id).padStart(5, "0")}`;
}

/** "1989 Case IH 7120", with whatever is known; "" when nothing is. */
export function machineName(o: Pick<WorkOrder, "machine_year" | "machine_make" | "machine_model">): string {
  return [o.machine_year ? String(o.machine_year) : "", o.machine_make, o.machine_model].filter(Boolean).join(" ");
}

export type OrderTotals = { labor_cents: number; parts_cents: number; other_cents: number; subtotal_cents: number; taxable_cents: number; tax_cents: number; total_cents: number };

/**
 * What a job comes to. Lines that were removed don't count. Sales tax is
 * figured on the taxable lines only, and a half cent rounds up, the same as
 * the database does it when the job is billed.
 */
export function orderTotals(lines: ServiceLine[], taxed: boolean, rate: number | null): OrderTotals {
  const live = lines.filter((l) => !l.removed);
  const sum = (k: LineKind) => live.filter((l) => l.kind === k).reduce((n, l) => n + l.amount_cents, 0);
  const labor = sum("labor");
  const parts = sum("part");
  const other = sum("other");
  const subtotal = labor + parts + other;
  const taxable = taxed ? live.filter((l) => l.taxable).reduce((n, l) => n + l.amount_cents, 0) : 0;
  const tax = taxed && rate ? Math.round((taxable * Math.round(rate * 100000)) / 100000) : 0;
  return { labor_cents: labor, parts_cents: parts, other_cents: other, subtotal_cents: subtotal, taxable_cents: taxable, tax_cents: tax, total_cents: subtotal + tax };
}

/** A job on paper, for the customer: what it comes to so far, and how the sales tax line reads. */
export type PaperTotals = OrderTotals & {
  /** "Sales tax, estimated (7.25% on $16.00)", or why there is none on the paper. */
  tax_line: string;
  /** "Estimated total" on an estimate, "Total so far" on a job. */
  total_line: string;
};

/**
 * What a printed estimate or work order shows. Nothing is billed from this
 * paper, so the sales tax is only ever an estimate: it is figured the way the
 * bill will be when the shop bills with tax and has a rate, and left off (and
 * said to be left off) otherwise. A customer on file as no sales tax gets none.
 */
export function paperTotals(lines: ServiceLine[], estimate: boolean, tax: { on: boolean; rate: number | null; exempt: boolean }): PaperTotals {
  const taxed = tax.on && !tax.exempt && tax.rate !== null && tax.rate > 0;
  const t = orderTotals(lines, taxed, tax.rate);
  const pct = tax.rate !== null ? `${(Math.round(tax.rate * 100000) / 1000).toString()}%` : "";
  const tax_line = tax.exempt
    ? "No sales tax: on file for this customer"
    : taxed
      ? `Sales tax, estimated (${pct}${t.taxable_cents !== t.subtotal_cents ? ` on ${money(t.taxable_cents)}` : ""})`
      : "Sales tax is not on this paper. It is figured when the job is billed";
  return { ...t, tax_line, total_line: estimate ? (taxed || tax.exempt ? "Estimated total" : "Estimated total, before sales tax") : taxed || tax.exempt ? "Total so far" : "Total so far, before sales tax" };
}

/** True when the job has run past what the customer said yes to. */
export function overApproved(o: Pick<WorkOrder, "approved_cents">, total: number): boolean {
  return o.approved_cents !== null && total > o.approved_cents;
}

/** Days past the promised day, for a job still in the shop. 0 when it isn't late. */
export function daysLate(o: Pick<WorkOrder, "promised_on" | "status">, today: string): number {
  if (!o.promised_on || !["estimate", "open", "waiting"].includes(o.status) || o.promised_on >= today) return 0;
  return Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${o.promised_on}T12:00:00Z`)) / 86400000);
}

/** Where a job can go next from where it stands. Billing has its own step. */
export function nextStatuses(o: Pick<WorkOrder, "status" | "kind">, manager: boolean): OrderStatus[] {
  switch (o.status) {
    case "estimate":
      return ["open", ...(manager ? (["cancelled"] as OrderStatus[]) : [])];
    case "open":
      return ["waiting", "done", ...(manager ? (["cancelled"] as OrderStatus[]) : [])];
    case "waiting":
      return ["open", "done", ...(manager ? (["cancelled"] as OrderStatus[]) : [])];
    case "done":
      return ["open", ...(o.kind === "shop" ? (["closed"] as OrderStatus[]) : []), ...(manager ? (["cancelled"] as OrderStatus[]) : [])];
    case "closed":
    case "cancelled":
      return manager ? ["open"] : [];
    default:
      return [];
  }
}

// ---- What was typed --------------------------------------------------------------------------
/** Hours typed by a tech: "2", "1.5", "0.25". NaN when it isn't hours we take. */
export function parseHours(v: unknown): number {
  const t = String(v ?? "").trim();
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(t)) return Number.NaN;
  const h = Number(t);
  return h > 0 && h <= 999 ? h : Number.NaN;
}

const cents = (v: unknown): number => {
  const t = String(v ?? "").trim().replace(/^\$/, "").replace(/,/g, "");
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(t)) return Number.NaN;
  return Math.round(Number(t) * 100);
};
const clip = (v: unknown, max: number) => String(v ?? "").trim().replace(/\s+/g, " ").slice(0, max);
const para = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);

export type OrderInput = { complaint?: unknown; cause?: unknown; correction?: unknown; note?: unknown; promised_on?: unknown; hours_in?: unknown };

/** The job's own words and dates, checked. */
export function orderRow(input: OrderInput): { row: Record<string, unknown> } | { problem: string } {
  const complaint = para(input.complaint, 2000);
  if (!complaint) return { problem: "Write what is wrong, in the customer's words." };
  const promised = String(input.promised_on ?? "").trim();
  if (promised && !okDay(promised)) return { problem: "Pick the promised day from the calendar." };
  const hoursText = String(input.hours_in ?? "").trim().replace(/,/g, "");
  if (hoursText && !/^\d{1,7}(\.\d)?$/.test(hoursText)) return { problem: "Type the hours on the meter as a number, like 6120, or leave it blank." };
  return { row: { complaint, cause: para(input.cause, 2000), correction: para(input.correction, 2000), note: para(input.note, 2000), promised_on: promised || null, hours_in: hoursText ? Number(hoursText) : null } };
}

export type LineInput = { kind?: unknown; description?: unknown; product_id?: unknown; qty?: unknown; price?: unknown; taxable?: unknown; no_charge?: unknown; pull?: unknown; tech_id?: unknown; tech_name?: unknown };

/**
 * A line ready for the database, or what is wrong with it.
 * A worker's labor goes on at the shop's rate and a part at its list price;
 * only a manager changes a rate or a price, or marks a line as not charged.
 */
export function lineFor(
  input: LineInput,
  who: { manager: boolean },
  settings: ServiceSettings,
  part: { id: string; price_cents: number | null } | null,
): { line: Record<string, unknown> } | { problem: string } {
  const kind = input.kind;
  const free = who.manager && input.no_charge === true;
  if (kind === "labor") {
    const description = clip(input.description, 300);
    if (!description) return { problem: "Say what the work was." };
    const hours = parseHours(input.qty);
    if (Number.isNaN(hours)) return { problem: "Type the hours as a number, like 1.5." };
    let rate = settings.labor_rate_cents;
    if (who.manager && String(input.price ?? "").trim()) {
      rate = cents(input.price);
      if (Number.isNaN(rate) || rate > RATE_MAX_CENTS) return { problem: "Type the rate for an hour in dollars, like 95." };
    }
    if (!rate && !free) return { problem: NO_LABOR_RATE };
    return { line: { kind, description, qty: hours, price_cents: rate, taxable: false, no_charge: free, tech_id: typeof input.tech_id === "string" ? input.tech_id : "", tech_name: clip(input.tech_name, 80) } };
  }
  if (kind === "part") {
    if (!part) return { problem: "Pick the part from the list." };
    const qty = Number(String(input.qty ?? "").trim());
    if (!Number.isInteger(qty) || qty < 1 || qty > 9999) return { problem: "Type how many, as a whole number." };
    let price = part.price_cents;
    if (who.manager && String(input.price ?? "").trim()) {
      price = cents(input.price);
      if (Number.isNaN(price)) return { problem: "Type the price of one in dollars, like 12.50." };
    }
    if (price == null) return { problem: "That part has no price yet. A manager can type one." };
    return { line: { kind, product_id: part.id, qty, price_cents: price, no_charge: free, pull: input.pull !== false } };
  }
  if (kind === "other") {
    const description = clip(input.description, 300);
    if (!description) return { problem: "Say what the charge is for." };
    const qtyText = String(input.qty ?? "").trim() || "1";
    const qty = Number(qtyText);
    if (!/^\d{1,4}(\.\d{1,2})?$/.test(qtyText) || qty <= 0) return { problem: "Type how many, like 1." };
    const price = cents(input.price);
    if (Number.isNaN(price)) return { problem: "Type the price in dollars, like 25." };
    return { line: { kind, description, qty, price_cents: price, taxable: input.taxable === true, no_charge: free } };
  }
  return { problem: "Pick what kind of line it is." };
}

/** Plain words for the database's refusals. */
export function serviceProblem(message: string): string {
  const short = /only (\d+) of (\S+) on this shelf/.exec(message);
  if (short) return `Only ${short[1]} of that part on the shelf. Add it as waiting on parts, or set the count first if that's wrong.`;
  if (/count pending for/.test(message)) return `That part ${WAITING_ON_COUNT}`;
  if (/parts not pulled/.test(message)) return "Some parts on this job haven't been pulled from the shelf yet. Pull them or take them off the job, then bill it.";
  if (/put the parts back first/.test(message)) return "This job still has parts pulled for it. Take them off the job first, so they go back on the shelf.";
  if (/nothing to bill/.test(message)) return "There is nothing on this job to bill yet. Add the labor and parts first.";
  if (/cannot be billed/.test(message)) return "This job can't be billed from where it stands. Open it first.";
  if (/shop job is not billed/.test(message)) return "A job on your own unit isn't billed. Close it instead.";
  if (/kept as it was billed/.test(message)) return "This job is billed, so it is kept as it was. To change it, a manager voids the invoice first.";
  if (/work order is closed/.test(message)) return "This job is closed. A manager can open it again.";
  if (/open the work order first/.test(message)) return "Open the job before pulling parts for it.";
  if (/already pulled/.test(message)) return "That part is already pulled.";
  if (/no such line/.test(message)) return "That line is already gone.";
  if (/no such work order/.test(message)) return "That work order isn't one of yours.";
  if (/not on this customer/.test(message)) return "That machine isn't on this customer's record. Pick it again.";
  if (/not your customer|no such customer/.test(message)) return "That customer isn't on your list any more.";
  if (/not on your team/.test(message)) return "That person isn't on your team any more.";
  if (/not your shop/.test(message)) return "That isn't one of your shops.";
  if (/not your unit/.test(message)) return "That unit isn't in your equipment any more.";
  if (/no tax rate/.test(message)) return NO_RATE;
  if (/say why no tax/.test(message)) return "Pick why there is no sales tax on this job.";
  if (/no account/.test(message)) return NEEDS_ACCOUNT.replace("pick a customer who is", "this customer has to be");
  if (/over limit/.test(message)) return "That would put this customer over their account limit.";
  if (/paid too much/.test(message)) return "That is more than the job comes to.";
  if (/no such part/.test(message)) return "That part isn't in the catalog. Email Backroad Iron to add it, or add it as another charge.";
  if (/say what the line is/.test(message)) return "Say what the line is for.";
  if (/bad amount/.test(message)) return "Check the hours or the count on that line.";
  return "That didn't save. Try again.";
}

/** One line of a job's history, in plain words. */
export function eventLine(e: OrderEvent): string {
  const who = e.by_name || "Someone";
  const d = e.detail ?? {};
  const what = String(d.what ?? "a line");
  switch (e.kind) {
    case "opened":
      return d.status === "estimate" ? `${who} wrote it up as an estimate` : `${who} opened the job`;
    case "status":
      if (d.now === "waiting") return `${who} marked it waiting${d.waiting_on ? `: ${String(d.waiting_on)}` : ""}`;
      if (d.now === "cancelled") return `${who} cancelled it${d.cancel_why ? `: ${String(d.cancel_why)}` : ""}`;
      if (d.now === "done") return `${who} marked the work done`;
      if (d.now === "closed") return `${who} closed the job`;
      if (d.now === "open" && d.was === "estimate") return `${who} opened the job from the estimate`;
      if (d.now === "open" && d.was === "waiting") return `${who} took it off waiting`;
      return `${who} opened the job again`;
    case "assigned":
      return d.now ? `${who} gave the job to ${String(d.now)}` : `${who} took the job off ${String(d.was || "its tech")}`;
    case "approved":
      return `${who} wrote down the customer's OK: ${String(d.by ?? "")}${d.how ? `, ${APPROVAL_WORDS[d.how as ApprovalWay]?.toLowerCase() ?? ""}` : ""}${d.cents != null ? `, up to ${money(Number(d.cents))}` : ""}`;
    case "line_added":
      return `${who} added ${d.kind === "labor" ? `${String(d.qty)} hr of labor: ${what}` : d.kind === "part" ? `${String(d.qty)} of ${what}${d.pulled ? ", pulled from the shelf" : ", not pulled yet"}` : what}${d.no_charge ? " (no charge)" : ""}`;
    case "line_removed":
      return `${who} took off ${d.kind === "labor" ? `labor: ${what}` : what}${d.put_back ? " and put the part back on the shelf" : ""}`;
    case "pulled":
      return `${who} pulled ${String(d.qty)} of ${what} from the shelf`;
    case "invoiced":
      return `${who} billed the job`;
    case "reopened":
      return `${who} voided the invoice. The job is open to fix and bill again`;
    case "changed": {
      const words: Record<string, string> = { complaint: "what's wrong", cause: "what was found", correction: "what was done", note: "shop note", promised_on: "promised day", hours_in: "hours", machine: "machine", waiting_on: "what it is waiting on" };
      const fields = (Array.isArray(d.fields) ? (d.fields as unknown[]) : []).map((f) => words[String(f)] ?? String(f));
      return `${who} changed the ${fields.length > 1 ? `${fields.slice(0, -1).join(", ")} and ${fields[fields.length - 1]}` : (fields[0] ?? "details")}`;
    }
    default:
      return `${who} changed it`;
  }
}
