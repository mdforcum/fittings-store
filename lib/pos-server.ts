// The dealer counter's server side: load, ring up, take a payment, void,
// customers, settings, tax rates and the report. Every action is tied to the
// signed-in dealer: nothing here reads or writes another dealer's records.
//
// Works before supabase/add-pos.sql has run: the counter then says it isn't
// switched on, and nothing else on the dealer page changes.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { DealerSession } from "./dealer-session";
import {
  CHARGES_NOT_SET_UP, CONSENT_FIELDS, CONSENT_WORDING, CONSENT_WORDS, EXEMPT_REASONS, NO_RATE, OVERSELL_NOT_SET_UP, RECORD_FIELDS, PAY_KINDS, POS_NOT_SET_UP, aging, readOversell, type Oversell, type ShelfCount, customerRow, dayIn, okDay, owedOn, parseRate, paymentProblem, posKey, rateOn, readCustomer, readRates, readSale, readSettings, report,
  saleError, saleNumber, saleTotals, settingsProblem, totals, addDays, type ChargeLine, type Customer, type ExemptReason, type PayKind, type Payment, type PosSettings, type Sale, type TaxRate,
} from "./pos";
import { DRAWERS_NOT_SET_UP, MOVE_KINDS, NEEDS_DRAWER, drawerError, readDrawer, type Drawer, type MoveKind } from "./pos-drawers";
import { RECORDS_NOT_SET_UP, contactRow, machineRow, noteProblem, readContact, readMachine, readNote, type CustomerRecord } from "./pos-records";
import { lineFor, readServiceSettings, serviceKey } from "./service";
import { getConfig, json, setConfig } from "./server";

type Payload = Record<string, unknown>;
type Loc = { id: string; name: string; code: string; active: boolean };
export type PosHelpers = {
  /** Writes one line on the dealer's activity record. */
  log: (action: string, extra: { location_id?: string; detail?: Record<string, unknown> }) => Promise<void>;
  /** The dealer's shelf stock, for the page to refresh after a sale. */
  stock: () => Promise<unknown>;
};

const bad = (message: string, status = 400) => json({ ok: false, message }, status);
const str = (v: unknown, max = 200) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const isId = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const missing = (e: { code?: string; message?: string } | null) => !!e && (e.code === "42P01" || e.code === "PGRST205" || e.code === "PGRST202" || /does not exist|schema cache/i.test(e.message ?? ""));

/** How far back the page's own list of sales goes. Open invoices are always loaded, however old. */
const RECENT_DAYS = 45;
const CAP = 5000;

export type PosData = {
  ready: boolean;
  settings: PosSettings;
  today: string;
  locations: Array<{ id: string; name: string; code: string }>;
  rates: TaxRate[];
  customers: Customer[];
  /** Newest first: the last weeks, plus every sale still owed on. */
  sales: Sale[];
  /** Parts sold past their shelf count, waiting for a manager to set the true count. */
  oversells: Oversell[];
  /** True once supabase/add-pos-oversell.sql has run. */
  oversell_ready: boolean;
  /** Cash drawers: every open one, every closed one a manager hasn't checked, and the recent closed ones. Newest first. */
  drawers: Drawer[];
  /** True once supabase/add-pos-drawers.sql has run. */
  drawer_ready: boolean;
  /** Labor and other charges can go on a counter sale (supabase/add-pos-charges.sql), at the shop's labor rate. */
  charges: { ready: boolean; labor_rate_cents: number; tax_labor: boolean };
};

/** This dealer's drawers with the cash in each and its cash moves. */
async function loadDrawers(db: SupabaseClient, dealerId: string, sinceIso: string): Promise<{ ready: boolean; rows: Drawer[] }> {
  const dr = await db.from("fittings_pos_drawers").select("*").eq("dealer_id", dealerId).order("id", { ascending: false }).limit(400);
  if (dr.error) return { ready: false, rows: [] };
  const rows = ((dr.data ?? []) as Payload[]).filter((d) => !d.closed_at || !d.checked_at || String(d.closed_at) >= sinceIso);
  const ids = rows.map((d) => Number(d.id));
  if (!ids.length) return { ready: true, rows: [] };
  const [pr, mr] = await Promise.all([
    db.from("fittings_pos_payments").select("drawer_id, amount_cents").eq("dealer_id", dealerId).eq("kind", "cash").in("drawer_id", ids).limit(50000),
    db.from("fittings_pos_drawer_moves").select("*").in("drawer_id", ids).order("id").limit(20000),
  ]);
  if (pr.error || mr.error) return { ready: false, rows: [] };
  const cash = new Map<number, number>();
  for (const p of (pr.data ?? []) as Array<{ drawer_id: number; amount_cents: number }>) cash.set(Number(p.drawer_id), (cash.get(Number(p.drawer_id)) ?? 0) + p.amount_cents);
  return { ready: true, rows: rows.map((d) => readDrawer(d, cash.get(Number(d.id)) ?? 0, (mr.data ?? []) as Payload[])) };
}

/** How many closed drawers are waiting for a manager's check (for the Home tile). */
export async function drawersToCheck(db: SupabaseClient, dealerId: string): Promise<number> {
  const r = await db.from("fittings_pos_drawers").select("id").eq("dealer_id", dealerId).not("closed_at", "is", null).is("checked_at", null).limit(500);
  return r.error ? 0 : (r.data ?? []).length;
}

/** Parts sold past their shelf count at this dealer's shops and not yet settled, oldest first. */
export async function pendingOversells(db: SupabaseClient, dealerId: string): Promise<{ ready: boolean; rows: Oversell[] }> {
  const r = await db.from("fittings_pos_oversells").select("*").eq("dealer_id", dealerId).is("settled_at", null).order("id").limit(2000);
  if (r.error) return { ready: false, rows: [] };
  const rows = (r.data ?? []) as Payload[];
  const ids = [...new Set(rows.map((x) => String(x.product_id)))];
  const pr = ids.length ? await db.from("fittings_products").select("id, name, part_number").in("id", ids) : { data: [] };
  const named = new Map(((pr.data ?? []) as Array<{ id: string; name: string; part_number: string | null }>).map((p) => [p.id, p]));
  return { ready: true, rows: rows.map((x) => readOversell(x, named.get(String(x.product_id)))) };
}

async function myShops(db: SupabaseClient, s: DealerSession): Promise<Loc[]> {
  const lo = await db.from("fittings_locations").select("id, name, code, active").eq("dealer_id", s.dealer.id).eq("kind", "store");
  return ((lo.data ?? []) as Array<{ id: string; name: string; code: string | null; active?: boolean }>).map((l) => ({ id: l.id, name: l.name, code: l.code ?? "", active: l.active !== false })).filter((l) => l.active);
}

/** This dealer's sales with their payments: the recent ones and every one a customer is on. */
async function loadSales(db: SupabaseClient, dealerId: string, sinceDay: string | null): Promise<{ sales: Sale[]; error: boolean; missing: boolean }> {
  const all = () => db.from("fittings_pos_sales").select("*").eq("dealer_id", dealerId).order("id", { ascending: false }).limit(CAP);
  // With a start day: the recent sales, plus every sale a customer is on (it may still be owed).
  const [sr, cr] = await Promise.all([sinceDay ? all().gte("sold_on", sinceDay) : all(), sinceDay ? all().not("customer_id", "is", null) : Promise.resolve({ data: [], error: null })]);
  const err = sr.error ?? cr.error;
  if (err) return { sales: [], error: true, missing: missing(err) };
  const seen = new Set<number>();
  const rows = [...((sr.data ?? []) as Payload[]), ...((cr.data ?? []) as Payload[])].filter((r) => !seen.has(Number(r.id)) && seen.add(Number(r.id))).sort((x, y) => Number(y.id) - Number(x.id));
  const ids = rows.map((r) => Number(r.id));
  const pays: Payload[] = [];
  for (let i = 0; i < ids.length; i += 300) {
    const pr = await db.from("fittings_pos_payments").select("*").eq("dealer_id", dealerId).in("sale_id", ids.slice(i, i + 300)).order("id").limit(50000);
    if (pr.error) return { sales: [], error: true, missing: missing(pr.error) };
    pays.push(...((pr.data ?? []) as Payload[]));
  }
  return { sales: rows.map((r) => readSale(r, pays)), error: false, missing: false };
}

async function loadPos(db: SupabaseClient, s: DealerSession): Promise<PosData> {
  const settings = readSettings(await getConfig(db, posKey(s.dealer.id)));
  const today = dayIn(settings.time_zone, new Date());
  const shops = await myShops(db, s);
  const [svcRaw, chargesOn] = await Promise.all([getConfig(db, serviceKey(s.dealer.id)), db.rpc("fittings_pos_charges_ready")]);
  const svc = readServiceSettings(svcRaw);
  const charges = { ready: !chargesOn.error && chargesOn.data === true, labor_rate_cents: svc.labor_rate_cents, tax_labor: svc.tax_labor };
  const off: PosData = { ready: false, settings, today, locations: shops, rates: [], customers: [], sales: [], oversells: [], oversell_ready: false, drawers: [], drawer_ready: false, charges };
  const [over, drawers, got, cu, tr] = await Promise.all([
    pendingOversells(db, s.dealer.id),
    loadDrawers(db, s.dealer.id, new Date(Date.now() - RECENT_DAYS * 86400_000).toISOString()),
    loadSales(db, s.dealer.id, addDays(today, -RECENT_DAYS)),
    db.from("fittings_pos_customers").select("*").eq("dealer_id", s.dealer.id).order("name").limit(CAP),
    shops.length ? db.from("fittings_tax_rates").select("*").in("location_id", shops.map((l) => l.id)).order("id").limit(CAP) : Promise.resolve({ data: [], error: null }),
  ]);
  if (got.error || cu.error || tr.error) return off;
  const owed = new Map<string, number>();
  for (const x of got.sales) if (x.customer_id) owed.set(x.customer_id, (owed.get(x.customer_id) ?? 0) + owedOn(x));
  return {
    ready: true,
    settings,
    today,
    locations: shops,
    rates: readRates(tr.data),
    customers: ((cu.data ?? []) as Payload[]).map((c) => readCustomer(c, owed.get(String(c.id)) ?? 0)),
    // The page lists recent sales and open invoices; old paid ones stay in the report.
    sales: got.sales.filter((x) => x.sold_on >= addDays(today, -RECENT_DAYS) || owedOn(x) > 0),
    oversells: over.rows,
    oversell_ready: over.ready,
    drawers: drawers.rows,
    drawer_ready: drawers.ready,
    charges,
  };
}

export async function runPos(db: SupabaseClient, s: DealerSession, action: string, a: Payload, h: PosHelpers): Promise<Response> {
  const manager = s.user.role === "manager";
  const who = s.user.name || s.user.email;
  const fresh = async () => ({ pos: await loadPos(db, s) });

  if (action === "pos.load") {
    const pos = await loadPos(db, s);
    return json({ ok: true, result: { pos, stock: pos.ready ? await h.stock() : null } });
  }

  // Everything below writes, or reads money: the tables must be there.
  const probe = await db.from("fittings_pos_sales").select("id").limit(1);
  if (probe.error) return bad(missing(probe.error) ? POS_NOT_SET_UP : "The counter could not be loaded. Try again.", missing(probe.error) ? 503 : 500);
  const settings = readSettings(await getConfig(db, posKey(s.dealer.id)));
  const today = dayIn(settings.time_zone, new Date());
  const shops = await myShops(db, s);

  if (action === "pos.sale") {
    const shop = shops.find((l) => l.id === a.location_id);
    if (!shop) return bad("That isn't one of your shops.", 403);
    const raw = Array.isArray(a.lines) ? (a.lines as Payload[]) : [];
    const rawCharges = Array.isArray(a.charges) ? (a.charges as Payload[]) : [];
    if (!raw.length && !rawCharges.length) return bad("Add at least one part.");
    if (raw.length + rawCharges.length > 100) return bad("Ring up to 100 lines on one sale.");
    // Labor and other charges follow the same rules as on a work order: labor at the shop's rate,
    // and only a manager changes a rate or marks one as not charged.
    const charges: ChargeLine[] = [];
    if (rawCharges.length) {
      const svc = readServiceSettings(await getConfig(db, serviceKey(s.dealer.id)));
      for (const c of rawCharges) {
        const built = lineFor({ kind: c?.kind === "labor" ? "labor" : c?.kind === "other" ? "other" : "", description: c?.description, qty: c?.qty, price: c?.price, taxable: c?.taxable, no_charge: c?.no_charge, tech_name: who }, { manager }, svc, null);
        if ("problem" in built) return bad(built.problem.replace("under Service settings", "under Service, Service settings"));
        const l = built.line as { kind: "labor" | "other"; description: string; qty: number; price_cents: number; taxable: boolean; no_charge: boolean };
        charges.push({ kind: l.kind, description: l.description, qty: l.qty, price_cents: l.price_cents, taxable: l.taxable, no_charge: l.no_charge });
      }
    }
    const ids = [...new Set(raw.map((l) => str(l?.product_id, 80)))];
    const pr = ids.length ? await db.from("fittings_products").select("id, name, price_cents").in("id", ids) : { data: [], error: null };
    if (pr.error) return bad("The catalog could not be read. Try again.");
    const priced = new Map(((pr.data ?? []) as Array<{ id: string; name: string; price_cents: number | null }>).map((p) => [p.id, p]));
    const lines: Array<{ product_id: string; qty: number; price_cents: number }> = [];
    const changed: Array<{ name: string; from: number; to: number }> = [];
    for (const l of raw) {
      const p = priced.get(str(l?.product_id, 80));
      if (!p) return bad("One of those parts isn't in the catalog. Email Backroad Iron to add it.");
      const qty = typeof l.qty === "number" && Number.isInteger(l.qty) ? l.qty : 0;
      if (qty < 1 || qty > 10000) return bad(`Enter how many of ${p.name}.`);
      const list = typeof p.price_cents === "number" ? p.price_cents : null;
      const asked = typeof l.price_cents === "number" && Number.isInteger(l.price_cents) && l.price_cents >= 0 ? l.price_cents : null;
      // The price is the catalog's. Only a manager can ring a different one.
      if (asked !== null && asked !== list) {
        if (!manager) return bad("Only a manager can change a price.", 403);
        changed.push({ name: p.name, from: list ?? 0, to: asked });
      }
      const price = asked ?? list;
      if (price === null) return bad(`${p.name} has no price yet. A manager can ring it with a price.`);
      lines.push({ product_id: p.id, qty, price_cents: price });
    }
    let customer: Customer | null = null;
    if (a.customer_id) {
      if (!isId(a.customer_id)) return bad("That customer isn't on your list any more.");
      const cr = await db.from("fittings_pos_customers").select("*").eq("id", a.customer_id).eq("dealer_id", s.dealer.id).maybeSingle();
      if (cr.error || !cr.data || cr.data.active === false) return bad("That customer isn't on your list any more.");
      const ow = await db.rpc("fittings_pos_owed", { p_customer: a.customer_id });
      customer = readCustomer(cr.data as Payload, typeof ow.data === "number" ? ow.data : 0);
    }
    const taxed = a.taxed === true;
    const reason = EXEMPT_REASONS.includes(a.exempt_reason as ExemptReason) ? (a.exempt_reason as ExemptReason) : "";
    const exemptNote = str(a.exempt_note, 200);
    if (!taxed && !reason) return bad("Pick why there is no sales tax on this sale.");
    if (!taxed && reason === "other" && !exemptNote) return bad("Say why there is no sales tax in a few words.");
    let rate: number | null = null;
    if (taxed) {
      const tr = await db.from("fittings_tax_rates").select("*").eq("location_id", shop.id).limit(CAP);
      rate = rateOn(readRates(tr.data), shop.id, today)?.rate ?? null;
      if (rate === null) return bad(NO_RATE, 409);
    }
    const sum = charges.length ? saleTotals(lines, charges, taxed, rate) : totals(lines, taxed, rate);
    const payments: Payment[] = (Array.isArray(a.payments) ? (a.payments as Payload[]) : []).map((p) => ({ kind: p?.kind as PayKind, amount_cents: typeof p?.amount_cents === "number" ? p.amount_cents : 0, ref: str(p?.ref, 60) }));
    const problem = paymentProblem(payments, sum.total_cents, settings, customer);
    if (problem) return bad(problem);
    if (settings.drawers_required && payments.some((p) => p.kind === "cash")) {
      const d = await db.rpc("fittings_pos_drawer_for", { p_location: shop.id, p_user: s.user.id });
      if (d.error || d.data === null) return bad(NEEDS_DRAWER, 409);
    }
    // The page showed a total; if the price list or rate moved under it, say so instead of charging a surprise.
    if (typeof a.expect_total_cents === "number" && a.expect_total_cents !== sum.total_cents) return bad("A price or the tax rate changed while you were ringing this up. Check the total and try again.", 409);

    // The seller's own shelf counts, for parts being sold past their count. Sent
    // only when there are some, so the sale works before add-pos-oversell.sql has run.
    const counts: ShelfCount[] = (Array.isArray(a.oversold) ? (a.oversold as Payload[]) : [])
      .map((o) => ({ product_id: str(o?.product_id, 80), counted: typeof o?.counted === "number" && Number.isInteger(o.counted) ? o.counted : -1 }))
      .filter((o) => o.counted >= 0 && lines.some((l) => l.product_id === o.product_id));
    const r = await db.rpc("fittings_pos_sale", {
      p_dealer: s.dealer.id, p_location: shop.id, p_lines: lines, p_customer: customer?.id ?? null, p_taxed: taxed, p_exempt_reason: reason, p_exempt_note: exemptNote,
      p_payments: payments, p_terms_default: settings.terms_days, p_day: today, p_by: s.user.id, p_by_name: who, p_note: str(a.note, 200),
      ...(counts.length || charges.length ? { p_oversold: counts } : {}),
      ...(charges.length ? { p_charges: charges.map((c) => ({ ...c, tech_name: c.kind === "labor" ? who : "" })) } : {}),
    });
    if (r.error) return bad(missing(r.error) ? (charges.length ? CHARGES_NOT_SET_UP : counts.length ? OVERSELL_NOT_SET_UP : saleError(r.error.message)) : saleError(r.error.message), 409);
    const out = r.data as { id: number; total_cents: number; tax_cents: number; paid_cents: number; owed_cents: number; oversold?: Array<{ product_id: string; system_qty: number; sold_qty: number; counted_qty: number }> };
    // Each part sold past its count is its own line on the record, for the manager.
    for (const o of out.oversold ?? [])
      await h.log("pos_oversell", { location_id: shop.id, detail: { sale_id: out.id, number: saleNumber(shop.code, out.id), product_id: o.product_id, name: priced.get(o.product_id)?.name ?? o.product_id, system_qty: o.system_qty, sold_qty: o.sold_qty, counted_qty: o.counted_qty } });
    await h.log("pos_sale", { location_id: shop.id, detail: { sale_id: out.id, number: saleNumber(shop.code, out.id), total_cents: out.total_cents, tax_cents: out.tax_cents, owed_cents: out.owed_cents, taxed, exempt_reason: reason, customer: customer?.name ?? "", price_changes: changed.slice(0, 20), ...(charges.length ? { charges: charges.map((c) => ({ kind: c.kind, what: c.description, qty: c.qty, price_cents: c.price_cents, no_charge: c.no_charge })).slice(0, 20) } : {}) } });
    return json({ ok: true, result: { sale_id: out.id, ...(await fresh()), stock: await h.stock() } });
  }

  if (action === "pos.pay") {
    if (!isId(a.customer_id)) return bad("Pick the customer.");
    const kind = a.kind as PayKind;
    if (!PAY_KINDS.includes(kind) || !settings.pay_kinds.includes(kind)) return bad("This counter doesn't take that kind of payment.");
    const amount = typeof a.amount_cents === "number" && Number.isInteger(a.amount_cents) ? a.amount_cents : 0;
    if (amount < 1) return bad("Enter how much was paid.");
    if (settings.drawers_required && kind === "cash") {
      // Cash on account goes in the drawer at the invoice's shop: the person needs one open somewhere they work.
      const found = await Promise.all(shops.map((l) => db.rpc("fittings_pos_drawer_for", { p_location: l.id, p_user: s.user.id })));
      if (!found.some((d) => !d.error && d.data !== null)) return bad(NEEDS_DRAWER, 409);
    }
    const r = await db.rpc("fittings_pos_pay", { p_dealer: s.dealer.id, p_customer: a.customer_id, p_kind: kind, p_amount: amount, p_ref: str(a.ref, 60), p_by: s.user.id, p_by_name: who });
    if (r.error) return bad(saleError(r.error.message), 409);
    const cr = await db.from("fittings_pos_customers").select("name").eq("id", a.customer_id).maybeSingle();
    await h.log("pos_payment", { detail: { customer: (cr.data as { name?: string } | null)?.name ?? "", kind, amount_cents: amount, invoices: Array.isArray(r.data) ? r.data.length : 0 } });
    return json({ ok: true, result: { applied: r.data, ...(await fresh()) } });
  }

  if (action === "pos.void") {
    if (!manager) return bad("Only a manager can void a sale.", 403);
    const id = typeof a.sale_id === "number" && Number.isInteger(a.sale_id) ? a.sale_id : 0;
    const reason = str(a.reason, 200);
    if (reason.length < 3) return bad("Say why this sale is being voided.");
    const sr = await db.from("fittings_pos_sales").select("id, location_id, total_cents").eq("id", id).eq("dealer_id", s.dealer.id).maybeSingle();
    if (sr.error || !sr.data) return bad("That sale isn't one of yours.", 404);
    const sold = sr.data as { location_id: string; total_cents: number };
    const r = await db.rpc("fittings_pos_void", { p_dealer: s.dealer.id, p_sale: id, p_reason: reason, p_by: s.user.id, p_by_name: who });
    if (r.error) return bad(saleError(r.error.message), 409);
    const shop = shops.find((l) => l.id === sold.location_id);
    await h.log("pos_void", { location_id: sold.location_id, detail: { sale_id: id, number: saleNumber(shop?.code ?? "", id), total_cents: sold.total_cents, reason } });
    return json({ ok: true, result: { ...(await fresh()), stock: await h.stock() } });
  }

  // ---- A customer's fuller record: people, machines, notes, and what they have bought ----
  if (action === "pos.customer.get" || action === "pos.contact.save" || action === "pos.machine.save" || action === "pos.note.add") {
    if (!isId(a.customer_id)) return bad("That customer isn't on your list any more.");
    const cid = a.customer_id;
    const own = await db.from("fittings_pos_customers").select("id, name").eq("id", cid).eq("dealer_id", s.dealer.id).maybeSingle();
    if (own.error || !own.data) return bad("That customer isn't on your list any more.", 404);
    const name = (own.data as { name: string }).name;
    const record = async (): Promise<CustomerRecord> => {
      const [co, ma, no, sa] = await Promise.all([
        db.from("fittings_pos_contacts").select("*").eq("customer_id", cid).eq("dealer_id", s.dealer.id).order("name").limit(200),
        db.from("fittings_pos_customer_machines").select("*").eq("customer_id", cid).eq("dealer_id", s.dealer.id).order("created_at").limit(500),
        db.from("fittings_pos_customer_notes").select("*").eq("customer_id", cid).eq("dealer_id", s.dealer.id).order("id", { ascending: false }).limit(50),
        db.from("fittings_pos_sales").select("id, location_id, sold_on, total_cents, voided_at").eq("customer_id", cid).eq("dealer_id", s.dealer.id).order("id", { ascending: false }).limit(CAP),
      ]);
      const sold = ((sa.data ?? []) as Array<{ id: number; location_id: string; sold_on: string; total_cents: number; voided_at: string | null }>);
      const live = sold.filter((x) => !x.voided_at);
      const recent = sold.slice(0, 20);
      const paid = new Map<number, number>();
      if (recent.length) {
        const pr = await db.from("fittings_pos_payments").select("sale_id, amount_cents").eq("dealer_id", s.dealer.id).in("sale_id", recent.map((x) => x.id)).limit(5000);
        for (const p of (pr.data ?? []) as Array<{ sale_id: number; amount_cents: number }>) paid.set(Number(p.sale_id), (paid.get(Number(p.sale_id)) ?? 0) + p.amount_cents);
      }
      return {
        ready: !co.error && !ma.error && !no.error,
        contacts: ((co.data ?? []) as Payload[]).map(readContact),
        machines: ((ma.data ?? []) as Payload[]).map(readMachine),
        notes: ((no.data ?? []) as Payload[]).map(readNote),
        history: {
          sales: live.length,
          total_cents: live.reduce((n, x) => n + x.total_cents, 0),
          first: live.length ? live[live.length - 1].sold_on : null,
          last: live.length ? live[0].sold_on : null,
          recent: recent.map((x) => ({ id: Number(x.id), location_id: x.location_id, sold_on: x.sold_on, total_cents: x.total_cents, voided: !!x.voided_at, owed_cents: x.voided_at ? 0 : Math.max(0, x.total_cents - (paid.get(Number(x.id)) ?? 0)) })),
        },
      };
    };
    if (action === "pos.customer.get") return json({ ok: true, result: { record: await record() } });

    const table = action === "pos.contact.save" ? "fittings_pos_contacts" : action === "pos.machine.save" ? "fittings_pos_customer_machines" : "fittings_pos_customer_notes";
    const there = await db.from(table).select("id").limit(1);
    if (there.error) return bad(RECORDS_NOT_SET_UP, 503);
    if (action === "pos.note.add") {
      const problem = noteProblem(a.body);
      if (problem) return bad(problem);
      const w = await db.from(table).insert({ dealer_id: s.dealer.id, customer_id: cid, body: str(a.body, 1000), by_name: who });
      if (w.error) return bad("That didn't save. Try again.");
      await h.log("pos_customer_note", { detail: { customer: name } });
      return json({ ok: true, result: { record: await record() } });
    }
    const made = action === "pos.contact.save" ? contactRow((a.contact ?? {}) as Payload, manager) : machineRow((a.machine ?? {}) as Payload, today);
    if (!made.ok) return bad(made.message, /Only a manager/.test(made.message) ? 403 : 400);
    const label = action === "pos.contact.save" ? String(made.row.name) : [made.row.year, made.row.make, made.row.model].filter(Boolean).join(" ");
    if (a.id) {
      if (!isId(a.id)) return bad("That isn't on this customer any more.");
      const w = await db.from(table).update({ ...made.row, updated_at: new Date().toISOString() }).eq("id", a.id).eq("customer_id", cid).eq("dealer_id", s.dealer.id).select("id");
      if (w.error) return bad("That didn't save. Try again.");
      if (!w.data?.length) return bad("That isn't on this customer any more.", 404);
    } else {
      const w = await db.from(table).insert({ ...made.row, dealer_id: s.dealer.id, customer_id: cid });
      if (w.error) return bad("That didn't save. Try again.");
    }
    await h.log(action === "pos.contact.save" ? "pos_contact" : "pos_machine", { detail: { customer: name, what: label, new: !a.id, can_charge: made.row.can_charge === true ? true : undefined } });
    return json({ ok: true, result: { record: await record() } });
  }

  if (action.startsWith("pos.drawer.")) {
    const there = await db.from("fittings_pos_drawers").select("id").limit(1);
    if (there.error) return bad(DRAWERS_NOT_SET_UP, 503);
    const id = typeof a.drawer_id === "number" && Number.isInteger(a.drawer_id) ? a.drawer_id : 0;
    const cents = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 100_000_000 ? v : -1);
    // A drawer is its opener's to work: someone else's takes a manager.
    const mine = async () => {
      const r = await db.from("fittings_pos_drawers").select("id, location_id, opened_by, label, opened_by_name").eq("id", id).eq("dealer_id", s.dealer.id).maybeSingle();
      return r.error || !r.data ? null : (r.data as { id: number; location_id: string; opened_by: string | null; label: string; opened_by_name: string });
    };

    if (action === "pos.drawer.open") {
      const shop = shops.find((l) => l.id === a.location_id);
      if (!shop) return bad("That isn't one of your shops.", 403);
      const start = cents(a.start_cents);
      if (start < 0) return bad("Count the cash you are starting with and enter it.");
      const r = await db.rpc("fittings_pos_drawer_open", { p_dealer: s.dealer.id, p_location: shop.id, p_label: str(a.label, 60), p_start: start, p_by: s.user.id, p_by_name: who });
      if (r.error) return bad(drawerError(r.error.message), 409);
      await h.log("pos_drawer_open", { location_id: shop.id, detail: { drawer_id: r.data, start_cents: start, label: str(a.label, 60) } });
      return json({ ok: true, result: await fresh() });
    }
    const d = await mine();
    if (!d) return bad("That drawer isn't one of yours.", 404);
    if (action === "pos.drawer.check") {
      if (!manager) return bad("Only a manager can check a closed drawer.", 403);
      const r = await db.rpc("fittings_pos_drawer_check", { p_dealer: s.dealer.id, p_drawer: id, p_note: str(a.note, 200), p_by_name: who });
      if (r.error) return bad(drawerError(r.error.message), 409);
      await h.log("pos_drawer_check", { location_id: d.location_id, detail: { drawer_id: id, opened_by: d.opened_by_name, note: str(a.note, 200) } });
      return json({ ok: true, result: await fresh() });
    }
    if (d.opened_by !== s.user.id && !manager) return bad("That is someone else's drawer. Ask them or a manager.", 403);
    if (action === "pos.drawer.move") {
      const kind = a.kind as MoveKind;
      if (!MOVE_KINDS.includes(kind)) return bad("Pick what the cash is doing.");
      const amount = cents(a.amount_cents);
      if (amount < 1) return bad("Enter the amount in dollars and cents.");
      const reason = str(a.reason, 200);
      if (reason.length < 3) return bad("Say what the cash is for.");
      const r = await db.rpc("fittings_pos_drawer_move", { p_dealer: s.dealer.id, p_drawer: id, p_kind: kind, p_amount: amount, p_reason: reason, p_by_name: who });
      if (r.error) return bad(drawerError(r.error.message), 409);
      await h.log("pos_drawer_move", { location_id: d.location_id, detail: { drawer_id: id, kind, amount_cents: amount, reason } });
      return json({ ok: true, result: await fresh() });
    }
    if (action === "pos.drawer.close") {
      const counted = cents(a.counted_cents);
      if (counted < 0) return bad("Count the cash in the drawer and enter it.");
      const r = await db.rpc("fittings_pos_drawer_close", { p_dealer: s.dealer.id, p_drawer: id, p_counted: counted, p_note: str(a.note, 200), p_by_name: who });
      if (r.error) return bad(drawerError(r.error.message), 409);
      const out = r.data as { expected_cents: number; counted_cents: number; over_short_cents: number };
      await h.log("pos_drawer_close", { location_id: d.location_id, detail: { drawer_id: id, ...out, note: str(a.note, 200), opened_by: d.opened_by_name } });
      return json({ ok: true, result: { closed: out, ...(await fresh()) } });
    }
    return bad("Unknown action.");
  }

  if (action === "pos.oversell.settle") {
    if (!manager) return bad("Only a manager can set the count for a part sold past its shelf count.", 403);
    const id = typeof a.id === "number" && Number.isInteger(a.id) ? a.id : 0;
    const qty = typeof a.qty === "number" && Number.isInteger(a.qty) ? a.qty : -1;
    if (qty < 0 || qty > 1_000_000) return bad("Enter the true count as a whole number, zero or more.");
    const or = await db.from("fittings_pos_oversells").select("*").eq("id", id).eq("dealer_id", s.dealer.id).maybeSingle();
    if (or.error || !or.data) return bad("That isn't one of yours.", 404);
    const was = readOversell(or.data as Payload);
    const r = await db.rpc("fittings_pos_oversell_settle", { p_dealer: s.dealer.id, p_id: id, p_qty: qty, p_note: str(a.note, 200), p_by_name: who });
    if (r.error) return bad(saleError(r.error.message), 409);
    const pr = await db.from("fittings_products").select("name").eq("id", was.product_id).maybeSingle();
    await h.log("pos_oversell_settled", { location_id: was.location_id, detail: { product_id: was.product_id, name: (pr.data as { name?: string } | null)?.name ?? was.product_id, qty, system_qty: was.system_qty, sold_qty: was.sold_qty, counted_qty: was.counted_qty, sold_by: was.sold_by_name, note: str(a.note, 200) } });
    return json({ ok: true, result: { ...(await fresh()), stock: await h.stock() } });
  }

  if (action === "pos.customer.save") {
    const made = customerRow((a.customer ?? {}) as Payload, manager);
    if (!made.ok) return bad(made.message, /Only a manager/.test(made.message) ? 403 : 400);
    // What the customer agreed to is kept with the day and who recorded it, whenever it changes.
    if (CONSENT_FIELDS.some((f) => f in made.row)) {
      const before = a.id && isId(a.id) ? ((await db.from("fittings_pos_customers").select("*").eq("id", a.id).eq("dealer_id", s.dealer.id).maybeSingle()).data as Payload | null) : null;
      if (CONSENT_FIELDS.some((f) => (before?.[f] === true) !== (made.row[f] === true))) Object.assign(made.row, { consent_on: today, consent_by: who });
    }
    // Every yes and every taking back is written down, in the words shown at the counter.
    const logConsent = async (customerId: string) => {
      if (made.row.consent_on !== today || made.row.consent_by !== who) return;
      const said = CONSENT_FIELDS.filter((f) => made.row[f] === true).map((f) => CONSENT_WORDS[f]).join(" | ");
      await db.from("fittings_pos_consent_log").insert({ dealer_id: s.dealer.id, customer_id: customerId, ok_mail: made.row.ok_mail === true, ok_email: made.row.ok_email === true, ok_text: made.row.ok_text === true, ok_backroad: made.row.ok_backroad === true, how: String(made.row.consent_how ?? ""), wording: `${CONSENT_WORDING}: ${said || "nothing agreed"}`.slice(0, 1000), by_name: who });
    };
    // Before supabase/add-pos-customer-records.sql has run, the address and consent columns aren't there: save the rest.
    const lean = Object.fromEntries(Object.entries(made.row).filter(([k]) => !(RECORD_FIELDS as readonly string[]).includes(k)));
    const noColumn = (e: { code?: string; message?: string } | null) => !!e && (e.code === "PGRST204" || e.code === "42703" || /column .* does not exist|Could not find the .* column/i.test(e.message ?? ""));
    if (a.id) {
      if (!isId(a.id)) return bad("That customer isn't on your list any more.");
      const save = (row: Payload) => db.from("fittings_pos_customers").update({ ...row, updated_at: new Date().toISOString() }).eq("id", a.id as string).eq("dealer_id", s.dealer.id).select("id");
      let w = await save(made.row);
      if (noColumn(w.error)) w = await save(lean);
      if (w.error) return bad("That didn't save. Try again.");
      if (!w.data?.length) return bad("That customer isn't on your list any more.", 404);
      await logConsent(a.id as string);
      await h.log("pos_customer", { detail: { customer: made.row.name, new: false, account: manager ? made.row.on_account === true : undefined, no_tax: manager ? made.row.tax_exempt === true : undefined } });
      return json({ ok: true, result: { customer_id: a.id, ...(await fresh()) } });
    }
    let w = await db.from("fittings_pos_customers").insert({ ...made.row, dealer_id: s.dealer.id }).select("id").maybeSingle();
    if (noColumn(w.error)) w = await db.from("fittings_pos_customers").insert({ ...lean, dealer_id: s.dealer.id }).select("id").maybeSingle();
    if (w.error || !w.data) return bad("That didn't save. Try again.");
    await logConsent((w.data as { id: string }).id);
    await h.log("pos_customer", { detail: { customer: made.row.name, new: true, account: manager ? made.row.on_account === true : undefined, no_tax: manager ? made.row.tax_exempt === true : undefined } });
    return json({ ok: true, result: { customer_id: (w.data as { id: string }).id, ...(await fresh()) } });
  }

  if (action === "pos.settings.save") {
    if (!manager) return bad("Only a manager can change the counter's settings.", 403);
    const input = (a.settings ?? {}) as Payload;
    const problem = settingsProblem(input);
    if (problem) return bad(problem);
    const next = readSettings({ ...settings, ...input });
    await setConfig(db, posKey(s.dealer.id), next);
    await h.log("pos_settings", { detail: { tax_default_on: next.tax_default_on, pay_kinds: next.pay_kinds, allow_account: next.allow_account, terms_days: next.terms_days, drawers_required: next.drawers_required } });
    return json({ ok: true, result: await fresh() });
  }

  if (action === "pos.rate.save") {
    if (!manager) return bad("Only a manager can set the sales tax rate.", 403);
    const shop = shops.find((l) => l.id === a.location_id);
    if (!shop) return bad("That isn't one of your shops.", 403);
    const rate = parseRate(str(a.rate_percent, 12));
    if (rate === null) return bad("Enter the rate as a percent, like 7.25.");
    if (!okDay(a.effective_from)) return bad("Pick the day the rate starts.");
    const source = str(a.source, 200);
    if (source.length < 3) return bad("Say where the rate came from, like the state's rate finder and the date you looked.");
    const w = await db.from("fittings_tax_rates").insert({ location_id: shop.id, rate, effective_from: a.effective_from, source, entered_by: who });
    if (w.error) return bad("That didn't save. Try again.");
    await h.log("pos_rate", { location_id: shop.id, detail: { rate, effective_from: a.effective_from, source } });
    return json({ ok: true, result: await fresh() });
  }

  if (action === "pos.report") {
    if (!okDay(a.from) || !okDay(a.to) || a.from > a.to) return bad("Pick the days to report on.");
    if (a.to > addDays(a.from, 366)) return bad("Report on up to a year at a time.");
    // Every sale: money taken in these days can belong to an older invoice.
    const got = await loadSales(db, s.dealer.id, null);
    if (got.error) return bad("The report could not be loaded. Try again.");
    return json({ ok: true, result: { report: report(got.sales, a.from, a.to, settings.time_zone), owing: aging(got.sales, today), today } });
  }

  return bad("Unknown action.");
}
