// The dealer counter: the rules for ringing up a sale, sales tax, payment
// types, customer accounts, invoice terms and the day's report. Pure, so the
// page, the server and the tests agree. The database repeats the money rules
// (supabase/add-pos.sql); this file is what explains them in plain words.
//
// No tax rate lives here. Each shop's rate is entered with the day it starts
// and read from the database.

export type PayKind = "cash" | "check" | "card" | "other";
export const PAY_KINDS: PayKind[] = ["cash", "check", "card", "other"];
export const PAY_WORDS: Record<PayKind | "account", string> = { cash: "Cash", check: "Check", card: "Card", other: "Other", account: "On account" };

export type ExemptReason = "farm" | "resale" | "other";
export const EXEMPT_REASONS: ExemptReason[] = ["farm", "resale", "other"];
export const EXEMPT_WORDS: Record<ExemptReason, string> = {
  farm: "Farm use, certificate on file",
  resale: "For resale, certificate on file",
  other: "Other reason",
};

// ---- Each dealer's own counter settings -------------------------------------------------
export type PosSettings = {
  /** A new sale starts with sales tax on. */
  tax_default_on: boolean;
  /** The ways to pay this counter offers. */
  pay_kinds: PayKind[];
  /** Customers set up for it may pay later. */
  allow_account: boolean;
  /** Days to pay an invoice, unless the customer has their own. */
  terms_days: number;
  /** Printed at the bottom of every receipt and invoice. */
  invoice_footer: string;
  /** The shop's clock, for the day a sale and a rate fall on. */
  time_zone: string;
  /** Cash can be taken only into an open cash drawer. */
  drawers_required: boolean;
};
export const POS_DEFAULTS: PosSettings = { tax_default_on: true, pay_kinds: ["cash", "check", "card"], allow_account: true, terms_days: 30, invoice_footer: "", time_zone: "America/Chicago", drawers_required: false };
export const TERMS_CHOICES = [0, 7, 10, 15, 30, 45, 60, 90];
export const TERMS_MAX = 365;
export const FOOTER_MAX = 300;
/** Days past due that split the "who owes" list. */
export const AGING_DAYS = [30, 60, 90];

export const posKey = (dealerId: string) => `pos:${dealerId}`;

const okZone = (tz: unknown): tz is string => {
  if (typeof tz !== "string" || !tz) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

export function readSettings(raw: unknown): PosSettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const kinds = Array.isArray(r.pay_kinds) ? PAY_KINDS.filter((k) => (r.pay_kinds as unknown[]).includes(k)) : POS_DEFAULTS.pay_kinds;
  const terms = typeof r.terms_days === "number" && Number.isInteger(r.terms_days) && r.terms_days >= 0 && r.terms_days <= TERMS_MAX ? r.terms_days : POS_DEFAULTS.terms_days;
  return {
    tax_default_on: typeof r.tax_default_on === "boolean" ? r.tax_default_on : POS_DEFAULTS.tax_default_on,
    pay_kinds: kinds.length ? kinds : POS_DEFAULTS.pay_kinds,
    allow_account: typeof r.allow_account === "boolean" ? r.allow_account : POS_DEFAULTS.allow_account,
    terms_days: terms,
    invoice_footer: typeof r.invoice_footer === "string" ? r.invoice_footer.slice(0, FOOTER_MAX) : "",
    time_zone: okZone(r.time_zone) ? r.time_zone : POS_DEFAULTS.time_zone,
    drawers_required: r.drawers_required === true,
  };
}

/** Why these settings can't be saved, or null. */
export function settingsProblem(r: Record<string, unknown>): string | null {
  if (!Array.isArray(r.pay_kinds) || !PAY_KINDS.some((k) => (r.pay_kinds as unknown[]).includes(k))) return "Pick at least one way to pay.";
  if (typeof r.terms_days !== "number" || !Number.isInteger(r.terms_days) || r.terms_days < 0 || r.terms_days > TERMS_MAX) return `Days to pay must be a whole number from 0 to ${TERMS_MAX}.`;
  if (typeof r.invoice_footer === "string" && r.invoice_footer.length > FOOTER_MAX) return `Keep the receipt note to ${FOOTER_MAX} characters.`;
  if (r.time_zone !== undefined && !okZone(r.time_zone)) return "That time zone isn't one we know.";
  return null;
}

export const termsText = (days: number) => (days <= 0 ? "Due when sold" : `Due in ${days} day${days === 1 ? "" : "s"}`);

// ---- Days ---------------------------------------------------------------------------------
/** The calendar day (YYYY-MM-DD) it is at the shop. */
export function dayIn(tz: string, at: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: okZone(tz) ? tz : POS_DEFAULTS.time_zone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(at);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}
export const okDay = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400_000);

// ---- Sales tax ----------------------------------------------------------------------------
export type TaxRate = { location_id: string; rate: number; effective_from: string; source: string; entered_by: string; id: number };

export function readRates(rows: unknown): TaxRate[] {
  return (Array.isArray(rows) ? rows : [])
    .map((r) => r as Record<string, unknown>)
    .filter((r) => typeof r.location_id === "string" && okDay(r.effective_from) && Number.isFinite(Number(r.rate)))
    .map((r) => ({ id: Number(r.id) || 0, location_id: r.location_id as string, rate: Number(r.rate), effective_from: r.effective_from as string, source: typeof r.source === "string" ? r.source : "", entered_by: typeof r.entered_by === "string" ? r.entered_by : "" }));
}

/** The shop's rate on a day: the latest one that had started; a later entry for the same day wins. */
export function rateOn(rates: TaxRate[], locationId: string, day: string): TaxRate | null {
  let best: TaxRate | null = null;
  for (const r of rates) {
    if (r.location_id !== locationId || r.effective_from > day) continue;
    if (!best || r.effective_from > best.effective_from || (r.effective_from === best.effective_from && r.id > best.id)) best = r;
  }
  return best;
}
/** A rate that hasn't started yet, if one is entered. */
export function rateComing(rates: TaxRate[], locationId: string, day: string): TaxRate | null {
  const later = rates.filter((r) => r.location_id === locationId && r.effective_from > day).sort((a, b) => (a.effective_from === b.effective_from ? b.id - a.id : a.effective_from < b.effective_from ? -1 : 1));
  return later[0] ?? null;
}

/** "7.25" (a percent, up to 3 decimals) as 0.0725, or null. */
export function parseRate(text: string): number | null {
  const t = text.trim().replace(/%$/, "").trim();
  if (!/^\d{1,2}(\.\d{1,3})?$/.test(t)) return null;
  return Math.round(Number(t) * 1000) / 100000;
}
/** 0.0725 as "7.25%". */
export function rateText(rate: number): string {
  return `${(Math.round(rate * 100000) / 1000).toFixed(3).replace(/\.?0+$/, "")}%`;
}

export type CartLine = { product_id: string; qty: number; price_cents: number };
export type Totals = { subtotal_cents: number; tax_cents: number; total_cents: number };

/** A sale's totals. Tax is the rate on the whole sale, rounded to the cent. */
export function totals(lines: CartLine[], taxed: boolean, rate: number | null): Totals {
  const subtotal = lines.reduce((n, l) => n + l.qty * l.price_cents, 0);
  // Whole-number math: the rate as hundred-thousandths, half a cent rounds up.
  const tax = taxed && rate ? Math.floor((subtotal * Math.round(rate * 100000) + 50000) / 100000) : 0;
  return { subtotal_cents: subtotal, tax_cents: tax, total_cents: subtotal + tax };
}

/** Labor or another charge on a counter sale: not a part, so nothing comes off a shelf for it. */
export type ChargeLine = { kind: "labor" | "other"; description: string; qty: number; price_cents: number; taxable: boolean; no_charge: boolean };
export const CHARGES_NOT_SET_UP = "Labor and other charges at the counter aren't switched on yet. Ring them on a work order for now, or email Backroad Iron.";

/** What a charge comes to: hours or how many, times the price, to the cent. Nothing when it isn't charged. */
export const chargeAmount = (c: Pick<ChargeLine, "qty" | "price_cents" | "no_charge">) => (c.no_charge ? 0 : Math.round(c.qty * c.price_cents));

/**
 * A sale with parts and charges. Parts always have sales tax figured on them;
 * a charge only when it is marked taxed. Half a cent rounds up, the same as
 * the database does it.
 */
export function saleTotals(parts: CartLine[], charges: ChargeLine[], taxed: boolean, rate: number | null): Totals & { parts_cents: number; labor_cents: number; other_cents: number; taxable_cents: number } {
  const parts_cents = parts.reduce((n, l) => n + l.qty * l.price_cents, 0);
  const labor_cents = charges.filter((c) => c.kind === "labor").reduce((n, c) => n + chargeAmount(c), 0);
  const other_cents = charges.filter((c) => c.kind === "other").reduce((n, c) => n + chargeAmount(c), 0);
  const subtotal = parts_cents + labor_cents + other_cents;
  const taxable = taxed ? parts_cents + charges.filter((c) => c.taxable).reduce((n, c) => n + chargeAmount(c), 0) : 0;
  const tax = taxed && rate ? Math.floor((taxable * Math.round(rate * 100000) + 50000) / 100000) : 0;
  return { parts_cents, labor_cents, other_cents, taxable_cents: taxable, subtotal_cents: subtotal, tax_cents: tax, total_cents: subtotal + tax };
}

export const money = (cents: number) => `${cents < 0 ? "-" : ""}$${(Math.abs(cents) / 100).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ",")}`;
/** "12.50" or "12" typed at the counter, as cents; null when it isn't money. */
export function parseMoney(text: string): number | null {
  const t = text.trim().replace(/^\$/, "").replace(/,/g, "");
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(t)) return null;
  return Math.round(Number(t) * 100);
}

// ---- Payments -----------------------------------------------------------------------------
export type Payment = { kind: PayKind; amount_cents: number; ref: string };
export type AccountCustomer = { on_account: boolean; credit_limit_cents: number | null; owed_cents: number } | null;

export const NEEDS_ACCOUNT = "To leave a balance, pick a customer who is set up for an account.";

/** Why this sale can't be paid this way, or null. `total` is what the sale comes to. */
export function paymentProblem(payments: Payment[], total: number, settings: PosSettings, customer: AccountCustomer): string | null {
  let paid = 0;
  for (const p of payments) {
    if (!PAY_KINDS.includes(p.kind) || !settings.pay_kinds.includes(p.kind)) return "This counter doesn't take that kind of payment.";
    if (!Number.isInteger(p.amount_cents) || p.amount_cents < 1) return "Enter how much was paid.";
    paid += p.amount_cents;
  }
  if (paid > total) return "That is more than the sale comes to. Give change from cash instead.";
  const left = total - paid;
  if (left === 0) return null;
  if (!settings.allow_account) return `${money(left)} is still due. This counter doesn't sell on account.`;
  if (!customer || !customer.on_account) return NEEDS_ACCOUNT;
  if (customer.credit_limit_cents !== null && customer.owed_cents + left > customer.credit_limit_cents)
    return `That would put this customer ${money(customer.owed_cents + left - customer.credit_limit_cents)} over their ${money(customer.credit_limit_cents)} limit.`;
  return null;
}

/** Change to hand back when cash given is more than what is due in cash. */
export const changeDue = (given: number, due: number) => Math.max(0, given - due);

// ---- Sales and customers as the page reads them -------------------------------------------
/** What a line on a sale is: a part off the shelf, or (on a work order's invoice) labor or another charge. */
export type LineKind = "part" | "labor" | "other";
export type SaleLine = {
  /** Empty for labor and other charges. */
  product_id: string;
  name: string;
  part_number: string;
  /** How many; hours for labor. */
  qty: number;
  price_cents: number;
  kind: LineKind;
  /** What the line comes to. Zero when it wasn't charged. */
  amount_cents: number;
  no_charge: boolean;
  /** Who did the work, on a labor line. */
  tech_name: string;
};
export type Sale = {
  id: number;
  location_id: string;
  customer_id: string | null;
  customer_name: string;
  lines: SaleLine[];
  subtotal_cents: number;
  taxed: boolean;
  tax_rate: number;
  tax_cents: number;
  total_cents: number;
  exempt_reason: ExemptReason | "";
  exempt_note: string;
  terms_days: number;
  due_on: string | null;
  sold_on: string;
  rung_by_name: string;
  note: string;
  voided: boolean;
  voided_by: string;
  void_reason: string;
  created_at: string;
  /** The part of the subtotal sales tax was figured on. Null on a counter sale: all of it. */
  taxable_cents: number | null;
  /** The work order this is the invoice for, if it is one. */
  work_order_id: number | null;
  payments: Array<Payment & { on_account: boolean; taken_by_name: string; created_at: string }>;
};

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : Number(v) || 0);
const txt = (v: unknown) => (typeof v === "string" ? v : "");

/** One line of a sale as stored. A counter sale's lines are all parts, with no kind or amount written down. */
export function readLine(l: Record<string, unknown>): SaleLine {
  const kind: LineKind = l.kind === "labor" || l.kind === "other" ? l.kind : "part";
  const qty = num(l.qty);
  const price = num(l.price_cents);
  return {
    product_id: txt(l.product_id),
    name: txt(l.name),
    part_number: txt(l.part_number),
    qty,
    price_cents: price,
    kind,
    amount_cents: l.amount_cents == null ? Math.round(qty * price) : num(l.amount_cents),
    no_charge: l.no_charge === true,
    tech_name: txt(l.tech_name),
  };
}

/** The sale's subtotal split by what the lines are. */
export function lineTotals(lines: SaleLine[]): Record<LineKind, number> {
  const out: Record<LineKind, number> = { part: 0, labor: 0, other: 0 };
  for (const l of lines) out[l.kind] += l.amount_cents;
  return out;
}

export function readSale(row: Record<string, unknown>, payments: Array<Record<string, unknown>>): Sale {
  return {
    id: num(row.id),
    location_id: txt(row.location_id),
    customer_id: typeof row.customer_id === "string" ? row.customer_id : null,
    customer_name: txt(row.customer_name),
    lines: (Array.isArray(row.lines) ? (row.lines as Array<Record<string, unknown>>) : []).map(readLine),
    subtotal_cents: num(row.subtotal_cents),
    taxed: row.taxed === true,
    tax_rate: num(row.tax_rate),
    tax_cents: num(row.tax_cents),
    total_cents: num(row.total_cents),
    exempt_reason: EXEMPT_REASONS.includes(row.exempt_reason as ExemptReason) ? (row.exempt_reason as ExemptReason) : "",
    exempt_note: txt(row.exempt_note),
    terms_days: num(row.terms_days),
    due_on: okDay(row.due_on) ? row.due_on : null,
    sold_on: okDay(row.sold_on) ? row.sold_on : txt(row.created_at).slice(0, 10),
    rung_by_name: txt(row.rung_by_name),
    note: txt(row.note),
    voided: !!row.voided_at,
    voided_by: txt(row.voided_by),
    void_reason: txt(row.void_reason),
    created_at: txt(row.created_at),
    taxable_cents: row.taxable_cents == null ? null : num(row.taxable_cents),
    work_order_id: row.work_order_id == null ? null : num(row.work_order_id),
    payments: payments
      .filter((p) => num(p.sale_id) === num(row.id))
      .map((p) => ({ kind: (PAY_KINDS.includes(p.kind as PayKind) ? p.kind : "other") as PayKind, amount_cents: num(p.amount_cents), ref: txt(p.ref), on_account: p.on_account === true, taken_by_name: txt(p.taken_by_name), created_at: txt(p.created_at) })),
  };
}

export const paidOn = (s: Sale) => s.payments.reduce((n, p) => n + p.amount_cents, 0);
/** What is still owed on a sale. A voided sale owes nothing. */
export const owedOn = (s: Sale) => (s.voided ? 0 : Math.max(0, s.total_cents - paidOn(s)));
/** "MCD-000123": the number printed on a receipt or invoice. */
export const saleNumber = (locationCode: string, id: number) => `${locationCode ? `${locationCode}-` : ""}${String(id).padStart(6, "0")}`;

export type Customer = {
  id: string;
  name: string;
  company: string;
  phone: string;
  email: string;
  address: string;
  on_account: boolean;
  terms_days: number | null;
  credit_limit_cents: number | null;
  tax_exempt: boolean;
  exempt_reason: ExemptReason | "";
  exempt_note: string;
  exempt_on_file: string | null;
  note: string;
  active: boolean;
  /** What they owe now, across every open invoice. */
  owed_cents: number;
  street: string;
  city: string;
  state: string;
  zip: string;
  /** How the customer agreed to hear about offers. Nothing is assumed. */
  ok_mail: boolean;
  ok_email: boolean;
  ok_text: boolean;
  /** They agreed that this dealer may share their details with Backroad Iron, and to hear from Backroad Iron. Nobody else gets them. */
  ok_backroad: boolean;
  consent_on: string | null;
  consent_by: string;
  consent_how: string;
};

/** Saved once supabase/add-pos-customer-records.sql has run; left out before then. */
export const RECORD_FIELDS = ["street", "city", "state", "zip", "ok_mail", "ok_email", "ok_text", "ok_backroad", "consent_on", "consent_by", "consent_how"] as const;
export const CONSENT_FIELDS = ["ok_mail", "ok_email", "ok_text", "ok_backroad"] as const;
/**
 * The words the person at the counter is shown for each box. They are saved
 * with every change, so the record says what was agreed to in the words used
 * at the time. A lawyer should settle the final wording before it is relied on.
 */
export const CONSENT_WORDS: Record<(typeof CONSENT_FIELDS)[number], string> = {
  ok_mail: "By mail",
  ok_email: "By email",
  ok_text: "By text",
  ok_backroad: "They agreed that we may share their details with Backroad Iron, and that Backroad Iron may contact them the same ways. Their details go to nobody else.",
};
export const CONSENT_WORDING = "counter-2026-11";

/** A customer's mailing address on one line: the street, city, state and ZIP, or the older single-line address. */
export function addressLine(c: Pick<Customer, "street" | "city" | "state" | "zip" | "address">): string {
  const cityLine = [c.city, [c.state, c.zip].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  return [c.street, cityLine].filter(Boolean).join(", ") || c.address;
}

export function readCustomer(r: Record<string, unknown>, owed: number): Customer {
  return {
    id: txt(r.id),
    name: txt(r.name),
    company: txt(r.company),
    phone: txt(r.phone),
    email: txt(r.email),
    address: txt(r.address),
    on_account: r.on_account === true,
    terms_days: typeof r.terms_days === "number" ? r.terms_days : null,
    credit_limit_cents: typeof r.credit_limit_cents === "number" ? r.credit_limit_cents : null,
    tax_exempt: r.tax_exempt === true,
    exempt_reason: EXEMPT_REASONS.includes(r.exempt_reason as ExemptReason) ? (r.exempt_reason as ExemptReason) : "",
    exempt_note: txt(r.exempt_note),
    exempt_on_file: okDay(r.exempt_on_file) ? r.exempt_on_file : null,
    note: txt(r.note),
    active: r.active !== false,
    owed_cents: owed,
    street: txt(r.street),
    city: txt(r.city),
    state: txt(r.state),
    zip: txt(r.zip),
    ok_mail: r.ok_mail === true,
    ok_email: r.ok_email === true,
    ok_text: r.ok_text === true,
    ok_backroad: r.ok_backroad === true,
    consent_on: okDay(r.consent_on) ? r.consent_on : null,
    consent_by: txt(r.consent_by),
    consent_how: txt(r.consent_how),
  };
}

/** The fields only a manager may set on a customer: money terms and tax status. */
export const MANAGER_FIELDS = ["on_account", "terms_days", "credit_limit_cents", "tax_exempt", "exempt_reason", "exempt_note", "exempt_on_file", "active"] as const;

export type CustomerInput = Partial<Omit<Customer, "id" | "owed_cents">> & { name: string };
/** The row to save for a customer, or why it can't be saved. A worker's save leaves the manager's fields alone. */
export function customerRow(input: Record<string, unknown>, manager: boolean): { ok: true; row: Record<string, unknown> } | { ok: false; message: string } {
  const clip = (v: unknown, n: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, n) : "");
  const name = clip(input.name, 120);
  if (!name) return { ok: false, message: "Enter the customer's name." };
  const email = clip(input.email, 160);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, message: "That email doesn't look right." };
  const row: Record<string, unknown> = { name, company: clip(input.company, 120), phone: clip(input.phone, 40), email, address: clip(input.address, 240), note: clip(input.note, 300) };
  // The mailing address and what the customer agreed to hear about: anyone at the counter records these.
  if (input.street !== undefined || input.city !== undefined || input.state !== undefined || input.zip !== undefined) {
    const state = clip(input.state, 20).toUpperCase();
    if (state && !/^[A-Z]{2}$/.test(state)) return { ok: false, message: "Enter the state as two letters, like IL." };
    const zip = clip(input.zip, 10);
    if (zip && !/^\d{5}(-\d{4})?$/.test(zip)) return { ok: false, message: "Enter the ZIP as 5 digits, or 9 with a dash." };
    Object.assign(row, { street: clip(input.street, 160), city: clip(input.city, 80), state, zip });
  }
  if (CONSENT_FIELDS.some((f) => input[f] !== undefined)) {
    const asked = Object.fromEntries(CONSENT_FIELDS.map((f) => [f, input[f] === true]));
    if (asked.ok_backroad && !asked.ok_mail && !asked.ok_email && !asked.ok_text) return { ok: false, message: "Tick how they agreed to be contacted: mail, email or text." };
    if (asked.ok_email && !email) return { ok: false, message: "Add their email, or untick email." };
    if (asked.ok_text && !clip(input.phone, 40)) return { ok: false, message: "Add their phone, or untick text." };
    Object.assign(row, asked, { consent_how: clip(input.consent_how, 200) });
  }
  if (!manager) {
    if (MANAGER_FIELDS.some((f) => input[f] !== undefined)) return { ok: false, message: "Only a manager can change a customer's account or tax setup." };
    return { ok: true, row };
  }
  if (input.terms_days !== undefined && input.terms_days !== null && (typeof input.terms_days !== "number" || !Number.isInteger(input.terms_days) || input.terms_days < 0 || input.terms_days > TERMS_MAX))
    return { ok: false, message: `Days to pay must be a whole number from 0 to ${TERMS_MAX}.` };
  if (input.credit_limit_cents !== undefined && input.credit_limit_cents !== null && (typeof input.credit_limit_cents !== "number" || !Number.isInteger(input.credit_limit_cents) || input.credit_limit_cents < 0))
    return { ok: false, message: "The limit must be a dollar amount, or blank for no limit." };
  const exempt = input.tax_exempt === true;
  const reason = EXEMPT_REASONS.includes(input.exempt_reason as ExemptReason) ? (input.exempt_reason as ExemptReason) : "";
  if (exempt && !reason) return { ok: false, message: "Pick why this customer's sales have no sales tax." };
  if (exempt && reason === "other" && !clip(input.exempt_note, 200)) return { ok: false, message: "Say why in a few words." };
  if (input.exempt_on_file !== undefined && input.exempt_on_file !== null && input.exempt_on_file !== "" && !okDay(input.exempt_on_file)) return { ok: false, message: "Enter the certificate date as a day." };
  return {
    ok: true,
    row: {
      ...row,
      on_account: input.on_account === true,
      terms_days: typeof input.terms_days === "number" ? input.terms_days : null,
      credit_limit_cents: typeof input.credit_limit_cents === "number" ? input.credit_limit_cents : null,
      tax_exempt: exempt,
      exempt_reason: exempt ? reason : "",
      exempt_note: exempt ? clip(input.exempt_note, 200) : "",
      exempt_on_file: exempt && okDay(input.exempt_on_file) ? input.exempt_on_file : null,
      active: input.active !== false,
    },
  };
}

// ---- Who owes, and the day's report -------------------------------------------------------
export type Aging = { customer_id: string; name: string; owed_cents: number; not_due_cents: number; /** One total per AGING_DAYS step, then everything older. */ late_cents: number[]; oldest_due: string | null };

/** What each customer owes as of `today`, split by how late it is. Most owed first. */
export function aging(sales: Sale[], today: string, steps: number[] = AGING_DAYS): Aging[] {
  const by = new Map<string, Aging>();
  for (const s of sales) {
    const owed = owedOn(s);
    if (!owed || !s.customer_id) continue;
    const a = by.get(s.customer_id) ?? { customer_id: s.customer_id, name: s.customer_name, owed_cents: 0, not_due_cents: 0, late_cents: steps.map(() => 0).concat(0), oldest_due: null };
    a.owed_cents += owed;
    const late = s.due_on ? daysBetween(s.due_on, today) : 0;
    if (late <= 0) a.not_due_cents += owed;
    else {
      const i = steps.findIndex((d) => late <= d);
      a.late_cents[i === -1 ? steps.length : i] += owed;
    }
    if (s.due_on && (!a.oldest_due || s.due_on < a.oldest_due)) a.oldest_due = s.due_on;
    by.set(s.customer_id, a);
  }
  return [...by.values()].sort((a, b) => b.owed_cents - a.owed_cents || a.name.localeCompare(b.name));
}
/** "1 to 30 days late", "31 to 60 days late", ..., "Over 90 days late". */
export function agingLabels(steps: number[] = AGING_DAYS): string[] {
  return [...steps.map((d, i) => `${i === 0 ? 1 : steps[i - 1] + 1} to ${d} days late`), `Over ${steps[steps.length - 1]} days late`];
}

export type Report = {
  from: string;
  to: string;
  sales: number;
  subtotal_cents: number;
  /** What sales tax was figured on, before tax. */
  taxed_sales_cents: number;
  /** On sales with tax: the lines tax was not figured on (labor and other charges on work orders). */
  untaxed_lines_cents: number;
  tax_cents: number;
  /** Sales with no tax, before tax, by reason. */
  untaxed: Record<ExemptReason, { sales: number; cents: number }>;
  total_cents: number;
  /** Put on customers' accounts at the time of the sale. */
  charged_cents: number;
  /** Money taken at a sale, by kind. Money handed back on a void counts against it. */
  taken: Record<PayKind, number>;
  /** Money taken later against invoices, by kind. */
  on_account: Record<PayKind, number>;
  voids: Array<{ id: number; total_cents: number; by: string; reason: string }>;
};

const zeroKinds = (): Record<PayKind, number> => ({ cash: 0, check: 0, card: 0, other: 0 });

/**
 * The counter's numbers for a run of days. Sales count on the day they were
 * rung; money counts on the day it was taken, at the shop's clock.
 */
export function report(sales: Sale[], from: string, to: string, tz: string): Report {
  const r: Report = { from, to, sales: 0, subtotal_cents: 0, taxed_sales_cents: 0, untaxed_lines_cents: 0, tax_cents: 0, untaxed: { farm: { sales: 0, cents: 0 }, resale: { sales: 0, cents: 0 }, other: { sales: 0, cents: 0 } }, total_cents: 0, charged_cents: 0, taken: zeroKinds(), on_account: zeroKinds(), voids: [] };
  const inRange = (day: string) => day >= from && day <= to;
  for (const s of sales) {
    if (inRange(s.sold_on)) {
      if (s.voided) r.voids.push({ id: s.id, total_cents: s.total_cents, by: s.voided_by, reason: s.void_reason });
      else {
        r.sales += 1;
        r.subtotal_cents += s.subtotal_cents;
        r.tax_cents += s.tax_cents;
        r.total_cents += s.total_cents;
        if (s.taxed) {
          const taxable = s.taxable_cents ?? s.subtotal_cents;
          r.taxed_sales_cents += taxable;
          r.untaxed_lines_cents += s.subtotal_cents - taxable;
        }
        else if (s.exempt_reason) {
          r.untaxed[s.exempt_reason].sales += 1;
          r.untaxed[s.exempt_reason].cents += s.subtotal_cents;
        }
        r.charged_cents += s.total_cents - s.payments.filter((p) => !p.on_account).reduce((n, p) => n + p.amount_cents, 0);
      }
    }
    for (const p of s.payments) {
      if (!inRange(dayIn(tz, new Date(p.created_at)))) continue;
      (p.on_account ? r.on_account : r.taken)[p.kind] += p.amount_cents;
    }
  }
  return r;
}

// ---- Selling past the shelf count ------------------------------------------------------------
// The count is sometimes wrong and the part is in the customer's hand. The
// seller counts the shelf before the sale (counting the ones being sold), the
// sale goes through, the page shows the count below zero, and the part can't
// be sold again at that shop until a manager sets the true count.
export type Oversell = {
  id: number;
  location_id: string;
  product_id: string;
  name: string;
  part_number: string;
  sale_id: number;
  /** What the count said before the sale. */
  system_qty: number;
  sold_qty: number;
  /** What the seller counted on the shelf before the sale, counting the ones sold. */
  counted_qty: number;
  sold_by_name: string;
  created_at: string;
};

export function readOversell(r: Record<string, unknown>, product?: { name: string; part_number: string | null }): Oversell {
  return { id: num(r.id), location_id: txt(r.location_id), product_id: txt(r.product_id), name: product?.name ?? txt(r.product_id), part_number: product?.part_number ?? "", sale_id: num(r.sale_id), system_qty: num(r.system_qty), sold_qty: num(r.sold_qty), counted_qty: num(r.counted_qty), sold_by_name: txt(r.sold_by_name), created_at: txt(r.created_at) };
}

/** How far below zero the page shows a part at a shop: what was sold beyond the count, not yet settled. */
export function shortAt(oversells: Oversell[], productId: string, locationId: string): number {
  return oversells.filter((o) => o.product_id === productId && o.location_id === locationId).reduce((n, o) => n + (o.sold_qty - o.system_qty), 0);
}
/** By the seller's count, what should be on the shelf now. A manager checks this and sets the true count. */
export const leftBySellersCount = (o: Oversell) => Math.max(0, o.counted_qty - o.sold_qty);

export type ShelfCount = { product_id: string; counted: number };
export const WAITING_ON_COUNT = "was sold past its shelf count and is waiting for a manager to set the true count. It can't be sold again until then.";

/**
 * What stops these lines from selling, shelf-wise, or null. `have` is the
 * count on the shelf; `counts` are the seller's own shelf counts for parts
 * being sold past theirs.
 */
export function shelfProblem(lines: Array<{ product_id: string; name: string; qty: number; have: number; waiting: boolean }>, counts: ShelfCount[]): string | null {
  for (const l of lines) {
    if (l.waiting) return `${l.name} ${WAITING_ON_COUNT}`;
    if (l.qty <= l.have) continue;
    const c = counts.find((x) => x.product_id === l.product_id);
    if (!c || !Number.isInteger(c.counted) || c.counted < 0) return `The count says ${l.have} of ${l.name}. Count the shelf and enter what is really there.`;
    if (c.counted < l.qty) return `You are selling ${l.qty} of ${l.name} but counted ${c.counted}. Count the shelf again, counting the ones you are selling.`;
  }
  return null;
}

export const OVERSELL_NOT_SET_UP = "Selling past the shelf count isn't switched on yet. Set the count first, or email Backroad Iron.";

// ---- The database's refusals, in plain words ------------------------------------------------
export const POS_NOT_SET_UP = "The counter isn't switched on yet. Email Backroad Iron to finish setting it up.";
export const NO_RATE = "This shop has no sales tax rate yet. A manager sets it under Counter settings.";

export function saleError(message: string): string {
  const short = /only (\d+) of (\S+) on this shelf/.exec(message);
  if (short) return `Only ${short[1]} of ${short[2]} on this shelf. Set the count first if that's wrong.`;
  if (/count pending for/.test(message)) return `One of those parts ${WAITING_ON_COUNT}`;
  if (/count too low for/.test(message)) return "The shelf count you entered is lower than the number you are selling. Count again, counting the ones you are selling.";
  if (/no such oversell|already settled/.test(message)) return "That count has already been set.";
  if (/bad count/.test(message)) return "Enter the true count as a whole number, zero or more.";
  if (/no tax rate/.test(message)) return NO_RATE;
  if (/say why no tax/.test(message)) return "Pick why there is no sales tax on this sale.";
  if (/pick a customer for the account|no account/.test(message)) return NEEDS_ACCOUNT;
  if (/over limit/.test(message)) return "That would put this customer over their account limit.";
  if (/paid too much/.test(message)) return "That is more than the sale comes to. Give change from cash instead.";
  if (/more than owed/.test(message)) return "That is more than this customer owes.";
  if (/no such customer/.test(message)) return "That customer isn't on your list any more.";
  if (/no such part/.test(message)) return "One of those parts isn't in the catalog. Email Backroad Iron to add it.";
  if (/not your shop/.test(message)) return "That isn't one of your shops.";
  if (/already void/.test(message)) return "That sale is already void.";
  if (/say why/.test(message)) return "Say why this sale is being voided.";
  if (/no such sale/.test(message)) return "That sale isn't one of yours.";
  return "That didn't save. Try again.";
}
