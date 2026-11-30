// The server side of a dealer's service work orders (supabase/add-service.sql).
// Every action is tied to the signed-in dealer: nothing here reads or writes
// another dealer's jobs.
//
// Anyone signed in can write up a job, add labor, parts and other charges,
// move it along, write down the customer's OK, and bill it. A manager sets the
// labor rate, changes a rate or a price on a line, marks a line as not
// charged, cancels a job, opens a closed one again, and (on the Counter tab)
// voids an invoice.
//
// Works before the SQL has run: the page then says service isn't switched on.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { DealerSession } from "./dealer-session";
import { EXEMPT_REASONS, NO_RATE, dayIn, readLine, paymentProblem, posKey, rateOn, readCustomer, readRates, readSettings, saleNumber, type ExemptReason, type PayKind, type Payment } from "./pos";
import { NEEDS_DRAWER } from "./pos-drawers";
import {
  APPROVAL_WAYS, MANAGERS_ONLY, NO_LABOR_RATE, PRINT_NOTE_MAX, RATE_MAX_CENTS, SERVICE_NOT_SET_UP, lineFor, machineName, nextStatuses, orderRow, orderTotals, readOrder, readServiceLine, readServiceSettings, serviceKey, serviceProblem, workOrderNumber,
  type ApprovalWay, type LineInput, type OrderEvent, type OrderStatus, type ServiceLine, type ServiceSettings, type WorkOrder,
} from "./service";
import { serviceReport } from "./service-report";
import { CLOCK_NOT_SET_UP, ROUND_STEPS, clockProblem, readStretch, zonedToIso, type ClockStretch, type RoundStep } from "./service-clock";
import { NO_REQUESTS, loadRequests, runServiceRequests, type RequestsData } from "./service-requests-server";
import { getConfig, json, setConfig } from "./server";

type Payload = Record<string, unknown>;
export type ServiceHelpers = {
  /** Writes one line on the dealer's activity record. */
  log: (action: string, extra: { location_id?: string; detail?: Record<string, unknown> }) => Promise<void>;
};

export type ServiceMachine = { id: string; make: string; model: string; year: number | null; serial: string; nickname: string };
export type ServiceData = {
  /** True once supabase/add-service.sql has run. */
  ready: boolean;
  settings: ServiceSettings;
  today: string;
  /** From the counter's settings: a bill starts with sales tax on, the ways to pay, and whether accounts are offered. */
  tax_default_on: boolean;
  pay_kinds: PayKind[];
  allow_account: boolean;
  /** The dealer's shops, each with today's sales tax rate if one is set, and its address and phone for the top of a printed job. */
  locations: Array<{ id: string; name: string; code: string; rate: number | null; street: string; town: string; phone: string }>;
  team: Array<{ id: string; name: string }>;
  customers: Array<{ id: string; name: string; company: string; on_account: boolean }>;
  /** Every job still in the shop, and the ones finished in the last weeks. Newest first. */
  orders: WorkOrder[];
  /** Requests for service from the public, and each shop's switches for taking them (supabase/add-service-requests.sql). */
  requests: RequestsData;
  /** The time clock (supabase/add-service-clock.sql): who is on the clock now, and the server's time at load. */
  clock: { ready: boolean; now: string; time_zone: string; running: ClockStretch[] };
};
/** The customer as a printed estimate or work order names them. */
export type PaperCustomer = { name: string; company: string; phone: string; email: string; address: string; tax_exempt: boolean };
export type OrderDetail = { order: WorkOrder; lines: ServiceLine[]; events: OrderEvent[]; machines: ServiceMachine[]; customer: PaperCustomer | null; clock: ClockStretch[] };

const CAP = 5000;
/** How far back finished jobs stay on the page's list. */
const RECENT_DAYS = 60;
const bad = (message: string, status = 400) => json({ ok: false, message }, status);
const str = (v: unknown, max = 200) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const isId = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const isNumber = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v > 0;
const missing = (e: { code?: string; message?: string } | null) => !!e && (e.code === "42P01" || e.code === "PGRST205" || e.code === "PGRST202" || /does not exist|schema cache/i.test(e.message ?? ""));

export async function loadService(db: SupabaseClient, s: DealerSession): Promise<ServiceData> {
  const dealerId = s.dealer.id;
  const [or, lr, cr, tr, sr, raw, posRaw] = await Promise.all([
    db.from("fittings_service_orders").select("*").eq("dealer_id", dealerId).order("id", { ascending: false }).limit(CAP),
    db.from("fittings_locations").select("*").eq("dealer_id", dealerId).eq("kind", "store").order("sort").limit(200),
    db.from("fittings_pos_customers").select("id, name, company, on_account, active").eq("dealer_id", dealerId).order("name").limit(CAP),
    db.from("fittings_dealer_users").select("id, name, email, disabled").eq("dealer_id", dealerId).order("name").limit(500),
    db.from("fittings_service_lines").select("order_id, amount_cents, removed_at").eq("dealer_id", dealerId).is("removed_at", null).limit(50000),
    getConfig(db, serviceKey(dealerId)),
    getConfig(db, posKey(dealerId)),
  ]);
  const pos = readSettings(posRaw);
  const today = dayIn(pos.time_zone, new Date());
  const shops = ((lr.data ?? []) as Array<{ id: string; name: string; code: string | null; active?: boolean; street1?: string | null; city?: string | null; state?: string | null; zip?: string | null; phone?: string | null }>).filter((l) => l.active !== false);
  const townOf = (l: (typeof shops)[number]) => [[l.city, l.state].filter(Boolean).join(", "), l.zip].filter(Boolean).join(" ");
  const rr = shops.length ? await db.from("fittings_tax_rates").select("*").in("location_id", shops.map((l) => l.id)).limit(CAP) : { data: [] };
  const rates = readRates(rr.data);
  const base = {
    settings: readServiceSettings(raw),
    today,
    tax_default_on: pos.tax_default_on,
    pay_kinds: pos.pay_kinds,
    allow_account: pos.allow_account,
    locations: shops.map((l) => ({ id: l.id, name: l.name, code: l.code ?? "", rate: rateOn(rates, l.id, today)?.rate ?? null, street: l.street1 ?? "", town: townOf(l), phone: l.phone ?? "" })),
    team: ((tr.data ?? []) as Array<{ id: string; name: string | null; email: string; disabled?: boolean }>).filter((u) => !u.disabled).map((u) => ({ id: u.id, name: u.name || u.email })),
    customers: cr.error ? [] : ((cr.data ?? []) as Array<{ id: string; name: string; company: string | null; on_account: boolean; active?: boolean }>).filter((c) => c.active !== false).map((c) => ({ id: c.id, name: c.name, company: c.company ?? "", on_account: c.on_account === true })),
  };
  const now = new Date().toISOString();
  const cl = await db.from("fittings_service_clock").select("*").eq("dealer_id", dealerId).is("stopped_at", null).order("started_at").limit(500);
  const clock = { ready: !cl.error, now, time_zone: pos.time_zone, running: cl.error ? [] : ((cl.data ?? []) as Payload[]).map(readStretch) };
  if (or.error || sr.error) return { ready: false, ...base, orders: [], requests: NO_REQUESTS, clock };
  const sums = new Map<number, number>();
  for (const l of (sr.data ?? []) as Array<{ order_id: number; amount_cents: number }>) sums.set(Number(l.order_id), (sums.get(Number(l.order_id)) ?? 0) + l.amount_cents);
  const since = new Date(Date.now() - RECENT_DAYS * 86400000).toISOString();
  const orders = ((or.data ?? []) as Payload[])
    .map((r) => readOrder(r, sums.get(Number(r.id)) ?? 0))
    .filter((o) => !o.closed_at || o.closed_at >= since);
  return { ready: true, ...base, orders, requests: await loadRequests(db, dealerId, shops.map((l) => l.id)), clock };
}

/** How many jobs are finished and waiting to be billed (for the Home tile). 0 before the SQL has run. */
export async function jobsToBill(db: SupabaseClient, dealerId: string): Promise<number> {
  const r = await db.from("fittings_service_orders").select("id").eq("dealer_id", dealerId).eq("status", "done").eq("kind", "customer").limit(500);
  return r.error ? 0 : (r.data ?? []).length;
}

async function detail(db: SupabaseClient, dealerId: string, id: number): Promise<OrderDetail | null> {
  const [or, lr, er] = await Promise.all([
    db.from("fittings_service_orders").select("*").eq("dealer_id", dealerId).eq("id", id).maybeSingle(),
    db.from("fittings_service_lines").select("*").eq("dealer_id", dealerId).eq("order_id", id).order("id").limit(2000),
    db.from("fittings_service_events").select("id, kind, detail, by_name, created_at").eq("dealer_id", dealerId).eq("order_id", id).order("id", { ascending: false }).limit(300),
  ]);
  if (or.error || !or.data) return null;
  const lines = ((lr.data ?? []) as Payload[]).map(readServiceLine);
  const order = readOrder(or.data as Payload, lines.filter((l) => !l.removed).reduce((n, l) => n + l.amount_cents, 0));
  let machines: ServiceMachine[] = [];
  let customer: PaperCustomer | null = null;
  if (order.customer_id) {
    const cr = await db.from("fittings_pos_customers").select("*").eq("dealer_id", dealerId).eq("id", order.customer_id).maybeSingle();
    if (!cr.error && cr.data) {
      const c = cr.data as Record<string, unknown>;
      const t = (v: unknown) => (typeof v === "string" ? v.trim() : "");
      const lines = [t(c.street), [[t(c.city), t(c.state)].filter(Boolean).join(", "), t(c.zip)].filter(Boolean).join(" ")].filter(Boolean);
      customer = { name: t(c.name) || order.customer_name, company: t(c.company), phone: t(c.phone), email: t(c.email), address: lines.length ? lines.join(", ") : t(c.address), tax_exempt: c.tax_exempt === true };
    }
  }
  if (order.customer_id) {
    const mr = await db.from("fittings_pos_customer_machines").select("id, make, model, year, serial, nickname, active").eq("dealer_id", dealerId).eq("customer_id", order.customer_id).limit(500);
    machines = ((mr.data ?? []) as Array<ServiceMachine & { active?: boolean }>).filter((m) => m.active !== false).map((m) => ({ id: m.id, make: m.make ?? "", model: m.model ?? "", year: m.year ?? null, serial: m.serial ?? "", nickname: m.nickname ?? "" }));
  }
  const cr = await db.from("fittings_service_clock").select("*").eq("dealer_id", dealerId).eq("order_id", id).order("started_at").limit(2000);
  return { order, lines, events: (er.data ?? []) as OrderEvent[], machines, customer, clock: cr.error ? [] : ((cr.data ?? []) as Payload[]).map(readStretch) };
}

export async function runService(db: SupabaseClient, s: DealerSession, action: string, a: Payload, h: ServiceHelpers): Promise<Response> {
  const manager = s.user.role === "manager";
  const who = s.user.name || s.user.email;
  const dealerId = s.dealer.id;

  if (action === "service.load") return json({ ok: true, result: { service: await loadService(db, s) } });

  // Everything below needs the tables.
  const probe = await db.from("fittings_service_orders").select("id").limit(1);
  if (probe.error) return bad(missing(probe.error) ? SERVICE_NOT_SET_UP : "Service could not be loaded. Try again.", missing(probe.error) ? 503 : 500);
  const data = await loadService(db, s);
  const fresh = async (id?: number) => ({ service: await loadService(db, s), ...(id ? { detail: await detail(db, dealerId, id), id } : {}) });
  const refused = (e: { message?: string } | null) => bad(serviceProblem(e?.message ?? ""), 409);

  if (action.startsWith("service.request.") || action.startsWith("service.shops.")) {
    return runServiceRequests(db, s, action, a, { log: h.log, locations: data.locations, open: (payload) => runService(db, s, "service.open", payload, h), fresh });
  }

  if (action === "service.settings.save") {
    if (!manager) return bad(MANAGERS_ONLY, 403);
    const t = String(a.labor_rate ?? "").trim().replace(/^\$/, "").replace(/,/g, "");
    if (!/^\d{1,4}(\.\d{1,2})?$/.test(t)) return bad("Type what an hour of labor is billed at, in dollars, like 95.");
    const rate = Math.round(Number(t) * 100);
    if (rate > RATE_MAX_CENTS) return bad("That labor rate looks too high. Check the number.");
    // The printed words are left as they are unless this save names them.
    const printNote = typeof a.print_note === "string" ? a.print_note.replace(/\r\n/g, "\n").trim().slice(0, PRINT_NOTE_MAX) : data.settings.print_note;
    const step = a.clock_round_minutes === undefined ? data.settings.clock_round_minutes : ROUND_STEPS.includes(Number(a.clock_round_minutes) as RoundStep) ? (Number(a.clock_round_minutes) as RoundStep) : null;
    if (step === null) return bad("Pick how clocked time is rounded.");
    const value: ServiceSettings = { labor_rate_cents: rate, tax_labor: a.tax_labor === true, print_note: printNote, clock_round_minutes: step };
    await setConfig(db, serviceKey(dealerId), value);
    const noteOnly = printNote !== data.settings.print_note && rate === data.settings.labor_rate_cents && value.tax_labor === data.settings.tax_labor;
    await h.log("service_settings", { detail: { labor_rate_cents: rate, tax_labor: value.tax_labor, ...(noteOnly ? { note_only: true } : {}), ...(step !== data.settings.clock_round_minutes ? { clock_round_minutes: step } : {}) } });
    return json({ ok: true, result: await fresh() });
  }

  if (action === "service.report") {
    if (!manager) return bad(MANAGERS_ONLY, 403);
    const okDay = (v: unknown) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T12:00:00Z`));
    const from = okDay(a.from) ? (a.from as string) : `${data.today.slice(0, 8)}01`;
    const to = okDay(a.to) ? (a.to as string) : data.today;
    if (from > to) return bad("The first day has to come before the last.");
    if (Date.parse(to) - Date.parse(from) > 400 * 86400000) return bad("Pick a stretch of a year or less.");
    const sr = await db.from("fittings_pos_sales").select("id, sold_on, voided_at, work_order_id, lines, tax_cents, total_cents, subtotal_cents").eq("dealer_id", dealerId).not("work_order_id", "is", null).gte("sold_on", from).lte("sold_on", to).limit(5000);
    if (sr.error) return bad("The report could not be loaded. Try again.", 500);
    const sales = ((sr.data ?? []) as Payload[]).map((x) => ({
      id: Number(x.id), sold_on: String(x.sold_on ?? ""), voided: !!x.voided_at, work_order_id: x.work_order_id == null ? null : Number(x.work_order_id),
      lines: (Array.isArray(x.lines) ? (x.lines as Payload[]) : []).map(readLine), tax_cents: Number(x.tax_cents ?? 0), total_cents: Number(x.total_cents ?? 0), subtotal_cents: Number(x.subtotal_cents ?? 0),
    }));
    const ids = [...new Set(sales.map((x) => x.work_order_id).filter((x): x is number => x !== null))];
    const jr = ids.length ? await db.from("fittings_service_orders").select("id, created_at, done_at, approved_cents").eq("dealer_id", dealerId).in("id", ids).limit(5000) : { data: [] };
    const jobs = ((jr.data ?? []) as Payload[]).map((j) => ({ id: Number(j.id), created_at: String(j.created_at ?? ""), done_at: (j.done_at as string | null) ?? null, approved_cents: j.approved_cents == null ? null : Number(j.approved_cents) }));
    return json({ ok: true, result: { report: serviceReport(sales, jobs, from, to) } });
  }

  if (action === "service.history") {
    if (!isId(a.customer_id)) return bad("Pick the customer.");
    const r = await db.from("fittings_service_orders").select("*").eq("dealer_id", dealerId).eq("customer_id", a.customer_id).order("id", { ascending: false }).limit(300);
    if (r.error) return bad("The repair history could not be loaded. Try again.", 500);
    const ids = ((r.data ?? []) as Payload[]).map((o) => Number(o.id));
    const lr = ids.length ? await db.from("fittings_service_lines").select("order_id, amount_cents").eq("dealer_id", dealerId).in("order_id", ids).is("removed_at", null).limit(50000) : { data: [] };
    const sums = new Map<number, number>();
    for (const l of (lr.data ?? []) as Array<{ order_id: number; amount_cents: number }>) sums.set(Number(l.order_id), (sums.get(Number(l.order_id)) ?? 0) + l.amount_cents);
    return json({ ok: true, result: { jobs: ((r.data ?? []) as Payload[]).map((o) => readOrder(o, sums.get(Number(o.id)) ?? 0)), locations: data.locations } });
  }

  if (action === "service.open") {
    const shop = data.locations.find((l) => l.id === a.location_id) ?? (data.locations.length === 1 ? data.locations[0] : null);
    if (!shop) return bad("Pick which shop the job is at.");
    const kind = a.kind === "shop" ? "shop" : "customer";
    const built = orderRow({ complaint: a.complaint, promised_on: a.promised_on, hours_in: a.hours_in, note: a.note });
    if ("problem" in built) return bad(built.problem);
    const row: Payload = { ...built.row, dealer_id: dealerId, location_id: shop.id, kind, status: a.start === "estimate" ? "estimate" : "open", opened_by: who, changed_by: who };

    if (kind === "customer") {
      const customer = data.customers.find((c) => c.id === a.customer_id);
      if (!customer) return bad("Pick the customer. Add new customers on the Counter tab.");
      row.customer_id = customer.id;
      row.customer_name = customer.name;
      const typed = (typeof a.machine === "object" && a.machine ? a.machine : {}) as Payload;
      if (isId(a.machine_id)) {
        const mr = await db.from("fittings_pos_customer_machines").select("*").eq("dealer_id", dealerId).eq("customer_id", customer.id).eq("id", a.machine_id).maybeSingle();
        if (mr.error || !mr.data) return bad("That machine isn't on this customer's record. Pick it again.");
        Object.assign(row, { machine_id: mr.data.id, machine_make: mr.data.make ?? "", machine_model: mr.data.model ?? "", machine_year: mr.data.year ?? null, machine_serial: mr.data.serial ?? "" });
      } else if (str(typed.model, 120)) {
        const year = String(typed.year ?? "").trim();
        if (year && (!/^\d{4}$/.test(year) || Number(year) < 1900 || Number(year) > 2100)) return bad("Type the machine's year as four numbers, like 1989, or leave it blank.");
        const machine = { make: str(typed.make, 80), model: str(typed.model, 120), year: year ? Number(year) : null, serial: str(typed.serial, 60).toUpperCase() };
        Object.assign(row, { machine_make: machine.make, machine_model: machine.model, machine_year: machine.year, machine_serial: machine.serial });
        // A machine typed here goes on the customer's record, so the next job can pick it.
        // One already there (same make and model, and no serial number that says otherwise) is used as it is.
        const same = (x: unknown, y: string) => String(x ?? "").trim().toLowerCase() === y.trim().toLowerCase();
        const have = await db.from("fittings_pos_customer_machines").select("id, make, model, serial, active").eq("dealer_id", dealerId).eq("customer_id", customer.id).limit(500);
        const known = ((have.data ?? []) as Array<{ id: string; make: string | null; model: string; serial: string | null; active?: boolean }>).find((m) => m.active !== false && same(m.model, machine.model) && same(m.make, machine.make) && (!machine.serial || !m.serial || same(m.serial, machine.serial)));
        if (known) row.machine_id = known.id;
        else {
          const made = await db.from("fittings_pos_customer_machines").insert({ dealer_id: dealerId, customer_id: customer.id, ...machine }).select("id").single();
          if (!made.error && made.data) row.machine_id = made.data.id;
        }
      }
    } else if (isId(a.equipment_id)) {
      const er = await db.from("fittings_equipment").select("id, make, model, year, serial").eq("dealer_id", dealerId).eq("id", a.equipment_id).maybeSingle();
      if (er.error || !er.data) return bad("That unit isn't in your equipment any more.");
      Object.assign(row, { equipment_id: er.data.id, machine_make: er.data.make ?? "", machine_model: er.data.model ?? "", machine_year: er.data.year ?? null, machine_serial: er.data.serial ?? "" });
    } else {
      const typed = (typeof a.machine === "object" && a.machine ? a.machine : {}) as Payload;
      Object.assign(row, { machine_make: str(typed.make, 80), machine_model: str(typed.model, 120), machine_serial: str(typed.serial, 60).toUpperCase() });
    }

    if (a.assigned_to) {
      const tech = data.team.find((t) => t.id === a.assigned_to);
      if (!tech) return bad("That person isn't on your team any more.");
      row.assigned_to = tech.id;
      row.assigned_name = tech.name;
    }
    const r = await db.from("fittings_service_orders").insert(row).select("*").single();
    if (r.error || !r.data) return missing(r.error) ? bad(SERVICE_NOT_SET_UP, 503) : refused(r.error);
    const o = readOrder(r.data as Payload);
    // The hours on the meter keep the customer's record current.
    if (o.machine_id && o.hours_in !== null) await db.from("fittings_pos_customer_machines").update({ hours: o.hours_in, hours_on: data.today }).eq("dealer_id", dealerId).eq("id", o.machine_id);
    await h.log("service_opened", { location_id: shop.id, detail: { order_id: o.id, number: workOrderNumber(shop.code, o.id), customer: o.customer_name, machine: machineName(o), estimate: o.status === "estimate", shop_job: o.kind === "shop" } });
    return json({ ok: true, result: await fresh(o.id) });
  }

  // ---- The time clock. Every punch is the database's own time.
  if (action.startsWith("service.clock.")) {
    if (!data.clock.ready) return bad(CLOCK_NOT_SET_UP, 503);
    const mine = data.clock.running.find((c) => c.user_id === s.user.id) ?? null;
    if (action === "service.clock.off") {
      // Off your own job; a manager can also clock someone off who forgot.
      const target = typeof a.user_id === "string" && a.user_id !== s.user.id ? a.user_id : s.user.id;
      if (target !== s.user.id && !manager) return bad(MANAGERS_ONLY, 403);
      const running = data.clock.running.find((c) => c.user_id === target);
      if (!running) return bad(target === s.user.id ? "You aren't on the clock." : "They aren't on the clock.", 409);
      const r = await db.rpc("fittings_service_clock_off", { p_dealer: dealerId, p_user: target, p_note: str(a.note, 300), p_by_name: who });
      if (r.error) return bad(clockProblem(r.error.message), 409);
      await h.log("service_clock_off", { detail: { order_id: running.order_id, for: running.user_name, by_manager: target !== s.user.id } });
      return json({ ok: true, result: await fresh(isNumber(a.id) ? a.id : running.order_id) });
    }
    if (!isNumber(a.id)) return bad("Pick the work order again.");
    const d = await detail(db, dealerId, a.id);
    if (!d) return bad("That work order isn't one of yours.", 404);
    if (action === "service.clock.on") {
      if (mine && mine.order_id === d.order.id) return bad("You're already on the clock on this job.", 409);
      if (mine && a.switch !== true) return bad("You're on the clock on another job. Clock off it first.", 409);
      // Checked before anything moves, so a refused switch doesn't leave the person clocked off.
      if (!["open", "waiting", "done"].includes(d.order.status)) return bad("Open the job before clocking on it.", 409);
      if (mine) {
        const off = await db.rpc("fittings_service_clock_off", { p_dealer: dealerId, p_user: s.user.id, p_note: "", p_by_name: who });
        if (off.error) return bad(clockProblem(off.error.message), 409);
        await h.log("service_clock_off", { detail: { order_id: mine.order_id, for: who } });
      }
      const r = await db.rpc("fittings_service_clock_on", { p_dealer: dealerId, p_order: d.order.id, p_user: s.user.id, p_user_name: who });
      if (r.error) return bad(clockProblem(r.error.message), 409);
      await h.log("service_clock_on", { location_id: d.order.location_id, detail: { order_id: d.order.id } });
      return json({ ok: true, result: await fresh(d.order.id) });
    }
    if (action === "service.clock.fix") {
      if (!manager) return bad(MANAGERS_ONLY, 403);
      const stretch = d.clock.find((c) => c.id === a.clock_id);
      if (!stretch) return bad("That time isn't on this job.", 404);
      const started = zonedToIso(String(a.started ?? ""), data.clock.time_zone);
      const stopped = zonedToIso(String(a.stopped ?? ""), data.clock.time_zone);
      if (!started || !stopped) return bad("Pick the day and time it started and stopped.");
      const why = str(a.why, 200);
      if (why.length < 3) return bad("Say why the time is being changed.");
      const r = await db.rpc("fittings_service_clock_fix", { p_dealer: dealerId, p_clock: stretch.id, p_started: started, p_stopped: stopped, p_why: why, p_by_name: who });
      if (r.error) return bad(clockProblem(r.error.message), 409);
      await h.log("service_clock_fixed", { location_id: d.order.location_id, detail: { order_id: d.order.id, for: stretch.user_name, why } });
      return json({ ok: true, result: await fresh(d.order.id) });
    }
    if (action === "service.clock.bill") {
      if (!data.settings.labor_rate_cents) return bad(NO_LABOR_RATE, 409);
      const r = await db.rpc("fittings_service_clock_bill", { p_dealer: dealerId, p_order: d.order.id, p_rate: data.settings.labor_rate_cents, p_taxable: data.settings.tax_labor, p_round_minutes: data.settings.clock_round_minutes, p_by_name: who });
      if (r.error) return bad(clockProblem(r.error.message), 409);
      if (!r.data) return bad("There is no clocked time to add. Time still running is added once it is clocked off.", 409);
      await h.log("service_clock_billed", { location_id: d.order.location_id, detail: { order_id: d.order.id, lines: r.data } });
      return json({ ok: true, result: await fresh(d.order.id) });
    }
    return bad("That action isn't known.", 400);
  }

  // Line actions name a line; everything else names the job.
  let orderId = isNumber(a.id) ? a.id : 0;
  if (action === "service.line.remove" || action === "service.line.pull") {
    if (!isNumber(a.line_id)) return bad("Pick the line again.");
    const lr = await db.from("fittings_service_lines").select("order_id").eq("dealer_id", dealerId).eq("id", a.line_id).maybeSingle();
    if (lr.error || !lr.data) return bad("That line is already gone.", 404);
    orderId = Number(lr.data.order_id);
  }
  if (!orderId) return bad("Pick the work order again.");
  const d = await detail(db, dealerId, orderId);
  if (!d) return bad("That work order isn't one of yours.", 404);
  const { order, lines } = d;
  const shop = data.locations.find((l) => l.id === order.location_id) ?? { id: order.location_id, name: "", code: "", rate: null };
  const number = workOrderNumber(shop.code, order.id);
  const update = async (set: Payload) => (await db.from("fittings_service_orders").update({ ...set, changed_by: who }).eq("dealer_id", dealerId).eq("id", order.id)).error;

  if (action === "service.get") return json({ ok: true, result: { detail: d, id: order.id } });

  if (action === "service.save") {
    const built = orderRow({ complaint: a.complaint, cause: a.cause, correction: a.correction, note: a.note, promised_on: a.promised_on, hours_in: a.hours_in });
    if ("problem" in built) return bad(built.problem);
    const set: Payload = { ...built.row };
    if (a.assigned_to !== undefined) {
      const tech = a.assigned_to ? data.team.find((t) => t.id === a.assigned_to) : null;
      if (a.assigned_to && !tech) return bad("That person isn't on your team any more.");
      set.assigned_to = tech?.id ?? null;
      set.assigned_name = tech?.name ?? "";
    }
    const e = await update(set);
    if (e) return refused(e);
    if (order.machine_id && set.hours_in != null) await db.from("fittings_pos_customer_machines").update({ hours: set.hours_in, hours_on: data.today }).eq("dealer_id", dealerId).eq("id", order.machine_id);
    return json({ ok: true, result: await fresh(order.id) });
  }

  if (action === "service.status") {
    const to = a.status as OrderStatus;
    if (!nextStatuses(order, manager).includes(to)) return bad(nextStatuses(order, true).includes(to) ? MANAGERS_ONLY : "This job can't go there from where it stands.", nextStatuses(order, true).includes(to) ? 403 : 409);
    const set: Payload = { status: to };
    if (to === "waiting") {
      set.waiting_on = str(a.waiting_on, 200);
      if (!set.waiting_on) return bad("Say what the job is waiting on, like a part on order or the customer's OK.");
    }
    if (to === "cancelled") {
      set.cancel_why = str(a.cancel_why, 200);
      if (!set.cancel_why) return bad("Say why the job is being cancelled.");
    }
    const e = await update(set);
    if (e) return refused(e);
    await h.log("service_status", { location_id: shop.id, detail: { order_id: order.id, number, was: order.status, now: to, why: set.waiting_on ?? set.cancel_why ?? "" } });
    return json({ ok: true, result: await fresh(order.id) });
  }

  if (action === "service.approve") {
    if (order.kind !== "customer") return bad("A job on your own unit needs no customer's OK.");
    if (!["estimate", "open", "waiting", "done"].includes(order.status)) return bad("This job is closed.", 409);
    const by = str(a.approved_by, 120);
    if (!by) return bad("Write who said yes.");
    if (!APPROVAL_WAYS.includes(a.approved_how as ApprovalWay)) return bad("Pick how they said yes.");
    const t = String(a.amount ?? "").trim().replace(/^\$/, "").replace(/,/g, "");
    if (t && !/^\d{1,7}(\.\d{1,2})?$/.test(t)) return bad("Type the amount they said yes to in dollars, like 300, or leave it blank for no limit.");
    const centsOk = t ? Math.round(Number(t) * 100) : null;
    const e = await update({ approved_by: by, approved_how: a.approved_how, approved_cents: centsOk, approved_at: new Date().toISOString(), approval_taken_by: who });
    if (e) return refused(e);
    await h.log("service_approved", { location_id: shop.id, detail: { order_id: order.id, number, by, how: a.approved_how, cents: centsOk } });
    return json({ ok: true, result: await fresh(order.id) });
  }

  if (action === "service.line.add") {
    const input = (typeof a.line === "object" && a.line ? a.line : {}) as LineInput;
    let part: { id: string; price_cents: number | null } | null = null;
    if (input.kind === "part") {
      const pr = await db.from("fittings_products").select("id, price_cents").eq("id", str(input.product_id, 80)).maybeSingle();
      part = pr.data ? { id: String(pr.data.id), price_cents: typeof pr.data.price_cents === "number" && pr.data.price_cents > 0 ? pr.data.price_cents : null } : null;
    }
    if (input.kind === "labor") {
      // Labor is a tech's: the one named, else whoever the job is given to, else whoever is typing.
      const tech = data.team.find((t) => t.id === input.tech_id) ?? data.team.find((t) => t.id === order.assigned_to) ?? { id: s.user.id, name: who };
      input.tech_id = tech.id;
      input.tech_name = tech.name;
    }
    const built = lineFor(input, { manager }, data.settings, part);
    if ("problem" in built) return bad(built.problem);
    const r = await db.rpc("fittings_service_add_line", { p_dealer: dealerId, p_order: order.id, p_line: built.line, p_by_name: who });
    if (r.error) return missing(r.error) ? bad(SERVICE_NOT_SET_UP, 503) : refused(r.error);
    return json({ ok: true, result: await fresh(order.id) });
  }

  if (action === "service.line.remove") {
    const r = await db.rpc("fittings_service_remove_line", { p_dealer: dealerId, p_line: a.line_id, p_by_name: who });
    if (r.error) return refused(r.error);
    return json({ ok: true, result: await fresh(order.id) });
  }

  if (action === "service.line.pull") {
    const r = await db.rpc("fittings_service_pull", { p_dealer: dealerId, p_line: a.line_id, p_by_name: who });
    if (r.error) return refused(r.error);
    return json({ ok: true, result: await fresh(order.id) });
  }

  if (action === "service.invoice") {
    if (order.kind !== "customer" || !order.customer_id) return bad("A job on your own unit isn't billed. Close it instead.", 409);
    const cr = await db.from("fittings_pos_customers").select("*").eq("id", order.customer_id).eq("dealer_id", dealerId).maybeSingle();
    if (cr.error || !cr.data) return bad("That customer isn't on your list any more.");
    const ow = await db.rpc("fittings_pos_owed", { p_customer: order.customer_id });
    const customer = readCustomer(cr.data as Payload, typeof ow.data === "number" ? ow.data : 0);
    const taxed = a.taxed === true;
    const reason = EXEMPT_REASONS.includes(a.exempt_reason as ExemptReason) ? (a.exempt_reason as ExemptReason) : "";
    const exemptNote = str(a.exempt_note, 200);
    if (!taxed && !reason) return bad("Pick why there is no sales tax on this job.");
    if (!taxed && reason === "other" && !exemptNote) return bad("Say why there is no sales tax in a few words.");
    if (taxed && shop.rate === null) return bad(NO_RATE, 409);
    const sum = orderTotals(lines, taxed, shop.rate);
    const pos = readSettings(await getConfig(db, posKey(dealerId)));
    const payments: Payment[] = (Array.isArray(a.payments) ? (a.payments as Payload[]) : []).map((p) => ({ kind: p?.kind as PayKind, amount_cents: typeof p?.amount_cents === "number" ? p.amount_cents : 0, ref: str(p?.ref, 60) }));
    const problem = paymentProblem(payments, sum.total_cents, pos, customer);
    if (problem) return bad(problem.replace("the sale comes to. Give change from cash instead", "the job comes to").replace("pick a customer who is", "this customer has to be"));
    if (pos.drawers_required && payments.some((p) => p.kind === "cash")) {
      const dr = await db.rpc("fittings_pos_drawer_for", { p_location: shop.id, p_user: s.user.id });
      if (dr.error || dr.data === null) return bad(NEEDS_DRAWER, 409);
    }
    // The page showed a total; if a line or the rate moved under it, say so instead of charging a surprise.
    if (typeof a.expect_total_cents === "number" && a.expect_total_cents !== sum.total_cents) return bad("This job changed while you were billing it. Check the total and try again.", 409);
    const r = await db.rpc("fittings_service_invoice", {
      p_dealer: dealerId, p_order: order.id, p_taxed: taxed, p_exempt_reason: reason, p_exempt_note: exemptNote,
      p_payments: payments, p_terms_default: pos.terms_days, p_day: data.today, p_by: s.user.id, p_by_name: who,
    });
    if (r.error) return refused(r.error);
    const out = r.data as { id: number; total_cents: number; tax_cents: number; owed_cents: number };
    await h.log("service_invoiced", { location_id: shop.id, detail: { order_id: order.id, number, sale_id: out.id, invoice: saleNumber(shop.code, out.id), total_cents: out.total_cents, tax_cents: out.tax_cents, owed_cents: out.owed_cents, customer: order.customer_name } });
    return json({ ok: true, result: { ...(await fresh(order.id)), sale_id: out.id } });
  }

  return bad("That action isn't known.", 400);
}
