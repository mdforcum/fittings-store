// Browser test: service work orders (supabase/add-service.sql): writing up a job, labor, parts and other charges, the customer's OK, billing into the counter, voiding, repair history, and shop jobs.
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import http from "node:http";
import puppeteer from "puppeteer-core";
import { supabase, db, rpcs, PKS, log } from "./fake.mjs";
import { ROOT, CHROME, shotPath } from "./fake.mjs";

const APP = "http://localhost:3100";
const NOW = () => new Date().toISOString();
let seq = 1;
Object.assign(PKS, { fittings_dealers: ["id"], fittings_onhand: ["product_id", "location_id"], fittings_storefronts: ["id"], fittings_settlements: ["id"], fittings_dealer_users: ["email"], fittings_counter_sales: ["id"], fittings_xrefs: ["product_id", "kind", "brand", "number_norm"], fittings_shelf_spots: ["id"] });
const BRI = crypto.randomUUID(), MCD = crypto.randomUUID(), MAIN = crypto.randomUUID(), MSHOP = crypto.randomUUID();
const AISLE = crypto.randomUUID(), BIN = crypto.randomUUID(), MTOP = crypto.randomUUID(), MBIN = crypto.randomUUID();
const loc = (id, name, code, dealer_id) => ({ id, name, kind: "store", dealer_id, code, city: "Sullivan", state: "IL", zip: "61951", ships: true, pickup: true, active: true, sort: 0, takes_routed: false, street1: "", street2: "", phone: "", created_at: NOW() });
const salt = crypto.randomBytes(16);
Object.assign(db, {
  fittings_categories: [], fittings_fitment: [], fittings_machines: [], fittings_machine_serials: [], fittings_documents: [], fittings_stock: [], fittings_surcharges: [], fittings_order_charges: [], fittings_core_returns: [], fittings_quote_requests: [], fittings_kit_items: [], fittings_product_costs: [], fittings_holds: [], fittings_storefronts: [], fittings_settlements: [], fittings_alerts: [], fittings_shipments: [], fittings_returns: [], fittings_allocations: [], fittings_stock_moves: [],
  fittings_dealer_users: [{ id: crypto.randomUUID(), dealer_id: MCD, email: "doc@mccormick.example", name: "Doc", password_hash: `scrypt$${salt.toString("hex")}$${crypto.scryptSync("green-tractor-77", salt, 32, { N: 16384 }).toString("hex")}`, disabled: false, failed_logins: 0, locked_until: null, created_at: NOW(), last_login_at: null }],
  fittings_dealers: [{ id: BRI, name: "Backroad Iron", slug: "backroad-iron", created_at: NOW() }, { id: MCD, name: "McCormick Diesel", slug: "mccormick-diesel", created_at: NOW() }],
  fittings_locations: [loc(MAIN, "Main shop", "MAIN", BRI), loc(MSHOP, "McCormick shop", "MCD", MCD)],
  fittings_xrefs: [
    { product_id: "tee", kind: "upc", brand: "", number: "012345678905", number_norm: "012345678905" },
    { product_id: "tee", kind: "oem", brand: "CNH", number: "86572263", number_norm: "86572263" },
    { product_id: "kit", kind: "supplier", brand: "Burns", number: "SUP-77", number_norm: "SUP77" },
  ],
  // Main shop: aisle A, bin 3 holds the tee and the cap. McCormick's shop: bin 1 holds the kit.
  fittings_shelf_spots: [
    { id: AISLE, parent_id: null, level: "Aisle", code: "A", label: "", sort: 1, location_id: MAIN }, { id: BIN, parent_id: AISLE, level: "Bin", code: "3", label: "", sort: 1, location_id: null },
    { id: MTOP, parent_id: null, level: "Aisle", code: "M", label: "", sort: 2, location_id: MSHOP }, { id: MBIN, parent_id: MTOP, level: "Bin", code: "1", label: "", sort: 1, location_id: null },
  ],
  // The tee and the kit were rung up together twice; the tee and the plug once.
  fittings_counter_sales: [
    { id: seq++, location_id: MAIN, lines: [{ product_id: "tee", qty: 1, price_cents: 2000 }, { product_id: "kit", qty: 1, price_cents: 4500 }], total_cents: 6500, paid_by: "cash", note: "", rung_by: "", created_at: NOW() },
    { id: seq++, location_id: MAIN, lines: [{ product_id: "tee", qty: 2, price_cents: 2000 }, { product_id: "kit", qty: 1, price_cents: 4500 }], total_cents: 8500, paid_by: "cash", note: "", rung_by: "", created_at: NOW() },
    { id: seq++, location_id: MAIN, lines: [{ product_id: "tee", qty: 1, price_cents: 2000 }, { product_id: "plug", qty: 1, price_cents: 100 }], total_cents: 2100, paid_by: "cash", note: "", rung_by: "", created_at: NOW() },
  ],
});
Object.assign(db.fittings_settings[0], { email: "help@backroadiron.example", low_stock: 2, default_location_id: MAIN, house_dealer_id: BRI });
const base = { size: "", dash: "", thread: "", description: "", photos: [], category_id: null, brand: "", condition: "new", universal: false, warranty_months: null, price_mode: "cart", ship_class: "parcel", type: "other", sort: 0, spot_id: null };
db.fittings_products = [
  { ...base, id: "tee", name: "JIC tee", part_number: "2603-08", price_cents: 2000, qty: 6, sort: 1, spot_id: BIN },
  { ...base, id: "cap", name: "JIC cap", part_number: "CAP-4", price_cents: 300, qty: 9, sort: 2, spot_id: BIN },
  { ...base, id: "kit", name: "Injector seal kit", part_number: "IK-2", price_cents: 4500, qty: 4, sort: 3, spot_id: MBIN },
  { ...base, id: "plug", name: "Drain plug", part_number: "DP-1", price_cents: 100, qty: 5, sort: 4 },
];
db.fittings_onhand = [{ product_id: "tee", location_id: MAIN, qty: 6 }, { product_id: "cap", location_id: MAIN, qty: 9 }, { product_id: "kit", location_id: MAIN, qty: 3 }, { product_id: "kit", location_id: MSHOP, qty: 1 }, { product_id: "plug", location_id: MAIN, qty: 5 }];
rpcs.fittings_held = () => [];
const vision = { calls: 0, reading: { part_number: "IK-2", other_numbers: [], upc: "", description: "Injector seal kit" } };
const claude = http.createServer(async (req, res) => {
  let raw = ""; for await (const c of req) raw += c;
  vision.calls++;
  const body = JSON.parse(raw);
  vision.sawImage = body.messages?.[0]?.content?.some((b) => b.type === "image");
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify({ content: [{ type: "tool_use", name: body.tools?.[0]?.name ?? "record_reading", input: vision.reading }], stop_reason: "tool_use" }));
});
await new Promise((r) => supabase.listen(54321, "127.0.0.1", r));
await new Promise((r) => claude.listen(54397, "127.0.0.1", r));
const BASE = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/proxy/i.test(k)));
const ENV = { ...BASE, NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321", NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test", SUPABASE_SECRET_KEY: "sb_secret_test", ADMIN_PASSWORD: "test-pass", ANTHROPIC_API_KEY: "sk-ant-fake-for-e2e", ANTHROPIC_BASE_URL: "http://127.0.0.1:54397", NEXT_TELEMETRY_DISABLED: "1", NO_PROXY: "127.0.0.1,localhost", no_proxy: "127.0.0.1,localhost" };
const next = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-p", "3100"], { cwd: ROOT, env: ENV, stdio: ["ignore", "pipe", "pipe"], detached: true });
next.stderr.on("data", (d) => { if (!/at |^\s*$|claude-code-hint/.test(String(d))) process.stdout.write(`[next err] ${d}`); });
for (let i = 0; i < 60; i++) { try { const r = await fetch(APP + "/api/admin"); if (r.status) break; } catch {} await new Promise((r) => setTimeout(r, 500)); }

let failed = 0;
const check = (name, ok, extra = "") => { console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra ? "  — " + extra : ""}`); if (!ok) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ["--no-sandbox", "--disable-gpu"] });
const S = await browser.newPage();
await S.setViewport({ width: 1100, height: 1000 });
S.on("pageerror", (e) => console.log("[pageerror]", e.message));
const text = (P = S) => P.evaluate(() => document.body.innerText);
const waitText = async (s, P = S, ms = 12000) => { try { await P.waitForFunction((t) => document.body.innerText.includes(t), { timeout: ms }, s); return true; } catch { return false; } };
const clickText = (t, P = S) => P.evaluate((t) => [...document.querySelectorAll("button, a")].find((b) => b.innerText.trim() === t)?.click(), t);
const clickHas = (t, P = S) => P.evaluate((t) => [...document.querySelectorAll("button")].find((b) => b.innerText.includes(t))?.click(), t);
const tab = async (name) => { await S.evaluate(async (n) => { const sub = () => [...document.querySelectorAll(".nav-sub button")].find((x) => x.innerText.trim().startsWith(n)); let b = sub(); if (!b) for (const g of [...document.querySelectorAll(".nav-groups button")]) { g.click(); await new Promise((r) => setTimeout(r, 150)); b = sub(); if (b) break; if (g.innerText.trim().startsWith(n)) break; } b?.click(); }, name); await sleep(800); };
// A plug-in scanner types the code fast and presses Enter.
const scan = async (sel, code, P = S) => { await P.focus(sel); await P.keyboard.type(code, { delay: 2 }); await P.keyboard.press("Enter"); await sleep(350); };
const saleLines = () => S.evaluate(() => [...document.querySelectorAll(".ct-lines li")].map((li) => `${li.querySelector(".ct-name").innerText.split(" · ")[0].trim()} x${li.querySelector("input[inputmode=numeric]").value}`));
// Seed: orders, pull marks, a dealer store, sales.
const SF = crypto.randomUUID();
Object.assign(PKS, { fittings_pick_marks: ["order_item_id", "product_id"], fittings_allocations: ["order_id", "product_id", "location_id"] });
Object.assign(db.fittings_settings[0], { route_orders: true, route_cut_bps: 600, network_fee_bps: 200, storefront_fee_bps: 0 });
db.fittings_locations.find((l) => l.id === MSHOP).takes_routed = true;
db.fittings_storefronts = [{ id: SF, dealer_id: MCD, slug: "mccormick-diesel", host: "parts.mccormickdiesel.example", name: "McCormick Diesel", tagline: "", phone: "", email: "", logo_url: "", color_header: "#1a1a1a", color_accent: "#e81820", color_button: "#b3121a", live: false, stock_scope: "own", location_filter: false, ship_own: false, ship_flat_cents: 800, free_ship_over_cents: null, order_min_cents: 0, created_at: NOW() }];
const ago = (h) => new Date(Date.now() - h * 3600_000).toISOString();
let itemId = 500;
db.fittings_order_items = []; db.fittings_pick_marks = []; db.fittings_allocations = [];
const order = (number, { status = "paid", paidHoursAgo = 1, items, from, storefront_id = null, ship_method = "parcel", short = false, marks = 0, refunded = 0 }) => {
  const id = crypto.randomUUID();
  const sub = items.reduce((n, i) => n + i.qty * i.unit_price_cents, 0);
  db.fittings_orders.push({ id, number, status, email: "ann@example.com", customer_name: "Ann Farmer", phone: "", ship_to: null, subtotal_cents: sub, shipping_cents: 900, tax_cents: 100, total_cents: sub + 1000, charges_cents: 0, stock_short: short, notes: "", created_at: ago(paidHoursAgo), paid_at: ago(paidHoursAgo), shipped_at: status === "shipped" ? ago(0.5) : null, carrier: null, service: null, tracking_number: null, tracking_url: null, shippo_transaction_id: null, label_cost_cents: null, ship_method, storefront_id, refunded_cents: refunded, items });
  for (const it of items) {
    const row = { id: itemId++, order_id: id, product_id: it.product_id, name: it.name, part_number: it.part_number, qty: it.qty, unit_price_cents: it.unit_price_cents };
    db.fittings_order_items.push(row);
    if (marks) db.fittings_pick_marks.push({ order_item_id: row.id, product_id: it.product_id, picked_qty: marks === "all" ? it.qty : marks });
    db.fittings_allocations.push({ order_id: id, product_id: it.product_id, location_id: from, qty: it.qty });
  }
  return id;
};
const tee = (qty) => ({ product_id: "tee", name: "JIC tee", part_number: "2603-08", qty, unit_price_cents: 2000 });
const kit = (qty) => ({ product_id: "kit", name: "Injector seal kit", part_number: "IK-2", qty, unit_price_cents: 4500 });
order(5001, { paidHoursAgo: 50, items: [tee(2)], from: MAIN, marks: "all" });                       // pulled: to ship
order(5002, { paidHoursAgo: 3, items: [kit(1)], from: MSHOP });                                      // ours, McCormick's shelf: to pull, going out
order(5003, { paidHoursAgo: 2, items: [tee(3)], from: MAIN, storefront_id: SF, marks: 1 });          // McCormick's store, our shelf: partly pulled, coming in
order(5004, { paidHoursAgo: 1, items: [tee(1)], from: MAIN, ship_method: "pickup", marks: "all", short: true }); // ready for pickup, was short
order(5005, { status: "shipped", paidHoursAgo: 100, items: [kit(2)], from: MAIN, refunded: 4500 });  // shipped 4 days ago, one kit refunded
order(5006, { status: "shipped", paidHoursAgo: 24 * 40, items: [kit(9)], from: MAIN });              // older than 30 days
// Counter sales from the header: three, rung up now (2 with tee+kit, 1 with tee+plug) = $65 + $85 + $21.
db.fittings_products.find((p) => p.id === "plug").qty = 0; db.fittings_onhand.find((o) => o.product_id === "plug").qty = 0; // out of stock
db.fittings_products.find((p) => p.id === "cap").price_cents = null;                                 // needs a price
db.fittings_quote_requests = [{ id: crypto.randomUUID(), number: 1, source: "list", status: "new", lines: [], name: "Bo", company: "", phone: "", email: "", zip: "", machine: "", notes: "", answer: "", created_at: NOW() }, { id: crypto.randomUUID(), number: 2, source: "list", status: "quoted", lines: [], name: "Cy", company: "", phone: "", email: "", zip: "", machine: "", notes: "", answer: "x", created_at: NOW() }];
db.fittings_stock_moves.push({ id: 1, product_id: "kit", location_id: MSHOP, delta: -3, qty_after: 1, kind: "sale", order_id: null, note: "", created_at: NOW() });
// Hose requests, the alerts outbox, and an order McCormick shipped yesterday.
db.fittings_hose_requests = [{ id: crypto.randomUUID(), number: 1, tag: "H-1", mode: "now", status: "new", created_at: NOW() }, { id: crypto.randomUUID(), number: 2, tag: "H-2", mode: "shop", status: "sent", created_at: NOW() }];
db.fittings_alerts.push({ id: 1, dealer_id: MCD, order_id: null, topic: "low_stock", channel: "email", send_to: "parts@mccormick.example", subject: "", body: "x", status: "queued", error: "", created_at: NOW(), sent_at: null }, { id: 2, dealer_id: MCD, order_id: null, topic: "other", channel: "sms", send_to: "+12175550100", subject: "", body: "x", status: "failed", error: "no service", created_at: NOW(), sent_at: null }, { id: 3, dealer_id: MCD, order_id: null, topic: "other", channel: "email", send_to: "a@b.example", subject: "", body: "x", status: "sent", error: "", created_at: NOW(), sent_at: NOW() });
const shippedByDealer = order(5007, { status: "shipped", paidHoursAgo: 24 * 40, items: [kit(1)], from: MSHOP });
db.fittings_shipments.push({ order_id: shippedByDealer, location_id: MSHOP, carrier: "UPS", tracking_number: "1ZDEALER", tracking_url: "", shipped_by: "Doc", shipped_at: ago(20), shippo_transaction_id: "" });

import { DEFAULTS } from "./fake.mjs";
order(5008, { paidHoursAgo: 2, items: [kit(1)], from: MSHOP });
order(5009, { paidHoursAgo: 1, items: [kit(1)], from: MSHOP });
const hashOf = db.fittings_dealer_users[0].password_hash;
const idOf = (n) => db.fittings_orders.find((o) => o.number === n).id;
const onhand = (pid, loc) => db.fittings_onhand.find((o) => o.product_id === pid && o.location_id === loc)?.qty ?? 0;
db.fittings_onhand.find((o) => o.product_id === "kit" && o.location_id === MSHOP).qty = 10;

// What supabase/add-dealer-roles.sql adds, mirrored for the fake database.
let nextId = 1;
function applySql() {
  Object.assign(db, { fittings_ship_checks: [], fittings_count_requests: [], fittings_dealer_events: [] });
  Object.assign(PKS, { fittings_ship_checks: ["order_id", "location_id"], fittings_count_requests: ["id"], fittings_dealer_events: ["id"] });
  DEFAULTS.fittings_count_requests = () => ({ id: nextId++, status: "pending", asked_at: NOW() });
  DEFAULTS.fittings_dealer_events = () => ({ id: nextId++, created_at: NOW() });
  for (const u of db.fittings_dealer_users) u.role = "manager"; // logins from before roles become managers
  for (const d of db.fittings_dealers) Object.assign(d, { ship_check: "off", count_hold_over: 5 });
  for (const [email, name] of [["kim@mccormick.example", "Kim"], ["lee@mccormick.example", "Lee"]]) db.fittings_dealer_users.push({ id: crypto.randomUUID(), dealer_id: MCD, email, name, role: "worker", password_hash: hashOf, disabled: false, failed_logins: 0, locked_until: null, created_at: NOW(), last_login_at: null });
  const person = (uid, loc) => { const l = db.fittings_locations.find((x) => x.id === loc); const u = db.fittings_dealer_users.find((x) => x.id === uid && !x.disabled && x.dealer_id === l?.dealer_id); if (!u) throw new Error("not one of this dealer's people"); return u; };
  const modeAt = (loc) => db.fittings_dealers.find((d) => d.id === db.fittings_locations.find((l) => l.id === loc)?.dealer_id)?.ship_check ?? "off";
  const rowOf = (o, l) => db.fittings_ship_checks.find((c) => c.order_id === o && c.location_id === l);
  const log = (u, action, extra = {}) => db.fittings_dealer_events.push({ id: nextId++, dealer_id: u.dealer_id, user_id: u.id, user_name: u.name, role: u.role, action, order_id: null, location_id: null, detail: {}, created_at: NOW(), ...extra });
  rpcs.fittings_ship_check_needed = ({ p_order, p_location }) => modeAt(p_location) !== "off" && !rowOf(p_order, p_location)?.checked_at;
  rpcs.fittings_ship_check_pack = ({ p_order, p_location, p_user }) => {
    const u = person(p_user, p_location); const c = rowOf(p_order, p_location);
    if (c?.checked_at) throw new Error("already checked");
    if (c) Object.assign(c, { packed_by: u.id, packed_name: u.name, packed_at: NOW() }); else db.fittings_ship_checks.push({ order_id: p_order, location_id: p_location, packed_by: u.id, packed_name: u.name, packed_at: NOW(), checked_by: null, checked_name: "", checked_at: null, override_reason: "" });
    log(u, "packed", { order_id: p_order, location_id: p_location });
  };
  rpcs.fittings_ship_check_pass = ({ p_order, p_location, p_user, p_reason }) => {
    const u = person(p_user, p_location); const c = rowOf(p_order, p_location); const reason = (p_reason ?? "").trim();
    if (!c) throw new Error("not packed yet");
    if (c.checked_at) throw new Error("already checked");
    let how = "checked";
    if (reason) { if (u.role !== "manager") throw new Error("only a manager can override"); if (reason.length < 5) throw new Error("give a reason"); how = "override"; }
    else { if (c.packed_by === u.id) throw new Error("same person"); if (modeAt(p_location) === "manager" && u.role !== "manager") throw new Error("manager needed"); }
    Object.assign(c, { checked_by: u.id, checked_name: u.name, checked_at: NOW(), override_reason: reason });
    log(u, how, { order_id: p_order, location_id: p_location, detail: { packed_by: c.packed_name, reason } });
    return how;
  };
  rpcs.fittings_count_decide = ({ p_id, p_user, p_approve }) => {
    const r = db.fittings_count_requests.find((x) => x.id === p_id);
    if (!r) throw new Error("no such request");
    if (r.status !== "pending") throw new Error("already decided");
    const u = person(p_user, r.location_id);
    if (u.role !== "manager") throw new Error("manager needed");
    if (p_approve) rpcs.fittings_import_counts({ p_location: r.location_id, p_lines: [{ product_id: r.product_id, qty: r.to_qty }], p_note: `Count by ${r.asked_name}, approved by ${u.name}` });
    Object.assign(r, { status: p_approve ? "approved" : "declined", decided_by: u.id, decided_name: u.name, decided_at: NOW() });
    log(u, p_approve ? "count_approved" : "count_declined", { location_id: r.location_id, detail: { product_id: r.product_id, name: db.fittings_products.find((p) => p.id === r.product_id)?.name, from: r.from_qty, to: r.to_qty, asked_by: r.asked_name } });
    return r.status;
  };
}
const notes = [];
rpcs.fittings_import_counts = (a) => { let n = 0; for (const l of a.p_lines) { let r = db.fittings_onhand.find((o) => o.product_id === l.product_id && o.location_id === a.p_location); if (!r) { r = { product_id: l.product_id, location_id: a.p_location, qty: 0 }; db.fittings_onhand.push(r); } if (r.qty !== l.qty) { r.qty = l.qty; n++; notes.push(a.p_note); } } return n; };
rpcs.fittings_ship_from_location = (a) => {
  const had = db.fittings_shipments.some((x) => x.order_id === a.p_order_id && x.location_id === a.p_location);
  if (!had && rpcs.fittings_ship_check_needed?.({ p_order: a.p_order_id, p_location: a.p_location })) throw new Error("ship check needed");
  db.fittings_shipments.push({ order_id: a.p_order_id, location_id: a.p_location, carrier: a.p_carrier, tracking_number: a.p_tracking, tracking_url: "", shipped_by: a.p_by, shipped_at: NOW(), shippo_transaction_id: "" });
  db.fittings_orders.find((o) => o.id === a.p_order_id).status = "shipped";
  return true;
};

const pages = [];
const signIn = async (email, width = 390) => {
  const P = await (await browser.createBrowserContext()).newPage(); pages.push(P);
  await P.setViewport({ width, height: 900 });
  P.on("pageerror", (e) => console.log(`[${email} pageerror]`, e.message));
  await P.goto(APP + "/dealer", { waitUntil: "networkidle0" });
  await P.type("#de", email); await P.type("#dp", "green-tractor-77"); await P.keyboard.press("Enter");
  await P.waitForSelector(".po-tabs"); await sleep(900);
  return P;
};
const body = (P) => P.evaluate(() => document.body.innerText);
const tabs = (P) => P.evaluate(() => [...document.querySelectorAll(".po-tabs .tab")].map((b) => b.innerText.trim().replace(/ \(\d+\)/, "")).join("|"));
const goTab = async (P, name) => { await P.evaluate((n) => [...document.querySelectorAll(".po-tabs .tab")].find((b) => b.innerText.trim().startsWith(n)).click(), name); await sleep(500); };
const fresh = async (P, name = "To pull") => { await P.reload({ waitUntil: "networkidle0" }); await P.waitForSelector(".po-tabs"); await sleep(700); await goTab(P, name); };
const card = (P, n) => P.evaluate((n) => [...document.querySelectorAll(".po-card")].find((c) => c.querySelector("h2").innerText.toLowerCase().includes(`#${n}`))?.innerText ?? "", n);
const buttons = (P, n) => P.evaluate((n) => [...([...document.querySelectorAll(".po-card")].find((c) => c.querySelector("h2").innerText.toLowerCase().includes(`#${n}`))?.querySelectorAll("button") ?? [])].map((b) => b.innerText.trim()), n);
const press = async (P, n, label) => { await P.evaluate((n, label) => [...[...document.querySelectorAll(".po-card")].find((c) => c.querySelector("h2").innerText.toLowerCase().includes(`#${n}`)).querySelectorAll("button")].find((b) => b.innerText.trim() === label).click(), n, label); await sleep(800); };
const typeIn = async (P, n, sel, value) => { const h = await P.evaluateHandle((n, sel) => [...document.querySelectorAll(".po-card")].find((c) => c.querySelector("h2").innerText.toLowerCase().includes(`#${n}`)).querySelector(sel), n, sel); await h.asElement().type(value); };
const api = (P, payload) => P.evaluate(async (p) => { const r = await fetch("/api/dealer", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(p) }); return { status: r.status, ...(await r.json()) }; }, payload);
const setVal = (P, sel, v) => P.evaluate((sel, v) => { const i = document.querySelector(sel); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(i, v); i.dispatchEvent(new Event("input", { bubbles: true })); }, sel, v);
const inRow = async (P, name, btn) => { await P.evaluate((name, btn) => { const li = [...document.querySelectorAll(".ds-list li")].find((l) => l.innerText.includes(name)); [...li.querySelectorAll("button")].find((b) => b.innerText.trim() === btn).click(); }, name, btn); await sleep(900); };
const dtile = (P, label) => P.evaluate((l) => { const b = [...document.querySelectorAll(".home-tile")].find((x) => x.querySelector(".home-label").innerText.trim() === l); return b ? b.querySelector(".home-n").innerText : ""; }, label);


applySql();
// McCormick's shop: aisle M with bins 1 (kit), 2 (ring, nut), 3 and 4 (empty). A hose and a tee are on the shelf with no bin there.
const MB2 = crypto.randomUUID(), MB3 = crypto.randomUUID(), MB4 = crypto.randomUUID();
db.fittings_shelf_spots.push({ id: MB2, parent_id: MTOP, level: "Bin", code: "2", label: "", sort: 2, location_id: null }, { id: MB3, parent_id: MTOP, level: "Bin", code: "3", label: "", sort: 3, location_id: null }, { id: MB4, parent_id: MTOP, level: "Bin", code: "4", label: "", sort: 4, location_id: null });
db.fittings_products.push({ ...base, id: "ring", name: "O-ring", part_number: "OR-5", price_cents: 50, qty: 20, sort: 6, spot_id: MB2 }, { ...base, id: "nut", name: "Tube nut", part_number: "N-8", price_cents: 150, qty: 7, sort: 7, spot_id: MB2 }, { ...base, id: "hose", name: "Hose end", part_number: "H-1", price_cents: 900, qty: 3, sort: 8, spot_id: null });
db.fittings_onhand.push({ product_id: "ring", location_id: MSHOP, qty: 20 }, { product_id: "nut", location_id: MSHOP, qty: 7 }, { product_id: "hose", location_id: MSHOP, qty: 3 }, { product_id: "tee", location_id: MSHOP, qty: 2 });
const events = (action) => db.fittings_dealer_events.filter((e) => e.action === action);
// ---- supabase/add-part-bins.sql, as the fake database: each shop has its own bin for a part.
const topLoc = (spotId) => { let s = db.fittings_shelf_spots.find((x) => x.id === spotId); while (s?.parent_id) s = db.fittings_shelf_spots.find((x) => x.id === s.parent_id); return s?.location_id ?? null; };
const house = (loc) => loc === null || db.fittings_locations.find((l) => l.id === loc)?.dealer_id === BRI;
db.fittings_settings[0].house_dealer_id = BRI;
PKS.fittings_part_bins = ["product_id", "spot_id"];
PKS.fittings_shelf_spots = ["id"];
DEFAULTS.fittings_shelf_spots = () => ({ id: crypto.randomUUID(), location_id: null, created_at: NOW() });
db.fittings_part_bins = db.fittings_products.filter((p) => p.spot_id).map((p) => ({ product_id: p.id, spot_id: p.spot_id, location_id: topLoc(p.spot_id), placed_at: NOW() }));
for (const p of db.fittings_products) if (p.spot_id && !house(topLoc(p.spot_id))) p.spot_id = null;
rpcs.fittings_put_in_bin = ({ p_product, p_spot }) => {
  if (!db.fittings_shelf_spots.some((x) => x.id === p_spot)) throw new Error("no such bin");
  const part = db.fittings_products.find((p) => p.id === p_product); if (!part) throw new Error("no such part");
  const loc = topLoc(p_spot);
  const was = db.fittings_part_bins.find((b) => b.product_id === p_product && b.location_id === loc)?.spot_id ?? null;
  db.fittings_part_bins = db.fittings_part_bins.filter((b) => !(b.product_id === p_product && b.location_id === loc));
  db.fittings_part_bins.push({ product_id: p_product, spot_id: p_spot, location_id: loc, placed_at: NOW() });
  if (house(loc)) part.spot_id = p_spot;
  return was;
};
rpcs.fittings_take_from_bin = ({ p_product, p_spot }) => {
  db.fittings_part_bins = db.fittings_part_bins.filter((b) => !(b.product_id === p_product && b.spot_id === p_spot));
  const part = db.fittings_products.find((p) => p.id === p_product); if (part?.spot_id === p_spot) part.spot_id = null;
  return null;
};
rpcs.fittings_dealer_bins = ({ p_dealer }) => db.fittings_part_bins.filter((b) => db.fittings_locations.find((l) => l.id === b.location_id)?.dealer_id === p_dealer).map((b) => ({ product_id: b.product_id, spot_id: b.spot_id }));
const binAt = (id, loc) => db.fittings_part_bins.find((b) => b.product_id === id && b.location_id === loc)?.spot_id ?? null;
const config = (key) => (db.fittings_private_config ?? []).find((r) => r.key === key)?.value;
const sign = async (P, email) => { await P.goto(APP + "/dealer", { waitUntil: "networkidle0" }); await P.type("#de", email); await P.type("#dp", "green-tractor-77"); await P.keyboard.press("Enter"); await P.waitForSelector(".po-tabs"); await sleep(700); };
const post = (P, body) => P.evaluate(async (b) => { const r = await fetch("/api/dealer", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) }); return { status: r.status, body: await r.json() }; }, body);
const openCount = async (P) => { await P.goto("about:blank"); await P.goto(APP + "/dealer#stock", { waitUntil: "networkidle0" }); await P.waitForSelector(".ds"); await sleep(500); await clickText("Count bin by bin", P); await P.waitForSelector(".dc-progress, .dc .empty"); await sleep(300); };
const dc = (P) => P.evaluate(() => document.querySelector(".dc")?.innerText.replace(/\s+/g, " ").trim() ?? "");
const partsShown = (P) => P.evaluate(() => [...document.querySelectorAll(".dc-parts li")].map((li) => `${li.querySelector("label > span").innerText.replace(/\s+/g, " ").trim()}=${li.querySelector("input").value}`));
const typeCount = async (P, id, v) => { await P.focus(`#dc-c-${id}`); await P.keyboard.type(v); };
const scanCode = async (P, code) => { await P.focus("#dc-code"); await P.keyboard.type(code, { delay: 2 }); await P.keyboard.press("Enter"); await sleep(400); };
const active = (P) => P.evaluate(() => document.activeElement?.id ?? "");

// ---- supabase/add-pos-customer-records.sql, as the fake database.
const recordsOn = () => {
  Object.assign(PKS, { fittings_pos_contacts: ["id"], fittings_pos_customer_machines: ["id"], fittings_pos_customer_notes: ["id"] });
  db.fittings_pos_contacts = []; db.fittings_pos_customer_machines = []; db.fittings_pos_customer_notes = [];
  let nseq = 0;
  DEFAULTS.fittings_pos_contacts = () => ({ id: crypto.randomUUID(), role: "", phone: "", email: "", can_charge: false, note: "", active: true, created_at: NOW() });
  DEFAULTS.fittings_pos_customer_machines = () => ({ id: crypto.randomUUID(), make: "", year: null, serial: "", nickname: "", hours: null, hours_on: null, note: "", active: true, created_at: NOW() });
  DEFAULTS.fittings_pos_customer_notes = () => ({ id: ++nseq, by_name: "", created_at: NOW() });
  PKS.fittings_pos_consent_log = ["id"]; db.fittings_pos_consent_log = []; let cseq = 0;
  DEFAULTS.fittings_pos_consent_log = () => ({ id: ++cseq, created_at: NOW() });
};
// ---- supabase/add-pos-drawers.sql, as the fake database.
const drawersOn = () => {
  PKS.fittings_pos_drawers = ["id"]; PKS.fittings_pos_drawer_moves = ["id"]; db.fittings_pos_drawers = []; db.fittings_pos_drawer_moves = [];
  let dseq = 0, mseq = 0;
  const forUser = (loc, user) => { const open = db.fittings_pos_drawers.filter((d) => d.location_id === loc && !d.closed_at); return (open.find((d) => d.opened_by === user) ?? (open.length === 1 ? open[0] : null))?.id ?? null; };
  const expected = (id) => { const d = db.fittings_pos_drawers.find((x) => x.id === id); return d.start_cents + db.fittings_pos_payments.filter((p) => p.drawer_id === id && p.kind === "cash").reduce((n, p) => n + p.amount_cents, 0) + db.fittings_pos_drawer_moves.filter((m) => m.drawer_id === id).reduce((n, m) => n + (m.kind === "paid_in" ? m.amount_cents : -m.amount_cents), 0); };
  for (const p of db.fittings_pos_payments) p.drawer_id = null;
  // Cash taken (or handed back) is put in a drawer as it is written.
  for (const name of ["fittings_pos_sale", "fittings_pos_pay", "fittings_pos_void"]) { const orig = rpcs[name]; rpcs[name] = (a) => { const out = orig(a); for (const p of db.fittings_pos_payments) if (p.drawer_id === undefined) p.drawer_id = p.kind === "cash" ? forUser(db.fittings_pos_sales.find((x) => x.id === p.sale_id).location_id, p.taken_by) : null; return out; }; }
  rpcs.fittings_pos_drawer_for = ({ p_location, p_user }) => forUser(p_location, p_user);
  rpcs.fittings_pos_drawer_open = (a) => {
    if (!db.fittings_locations.some((l) => l.id === a.p_location && l.dealer_id === a.p_dealer)) throw new Error("not your shop");
    if (db.fittings_pos_drawers.some((d) => d.location_id === a.p_location && d.opened_by === a.p_by && !d.closed_at)) throw new Error("drawer already open");
    db.fittings_pos_drawers.push({ id: ++dseq, dealer_id: a.p_dealer, location_id: a.p_location, label: a.p_label, opened_by: a.p_by, opened_by_name: a.p_by_name, opened_at: NOW(), start_cents: a.p_start, closed_at: null, closed_by_name: "", expected_cents: null, counted_cents: null, close_note: "", checked_at: null, checked_by: "", check_note: "" });
    return dseq;
  };
  const openOne = (a) => { const d = db.fittings_pos_drawers.find((x) => x.id === a.p_drawer && x.dealer_id === a.p_dealer && !x.closed_at); if (!d) throw new Error("no open drawer"); return d; };
  rpcs.fittings_pos_drawer_move = (a) => { openOne(a); if (a.p_kind !== "paid_in" && a.p_amount > expected(a.p_drawer)) throw new Error("more than in the drawer"); db.fittings_pos_drawer_moves.push({ id: ++mseq, drawer_id: a.p_drawer, dealer_id: a.p_dealer, kind: a.p_kind, amount_cents: a.p_amount, reason: a.p_reason, by_name: a.p_by_name, created_at: NOW() }); return null; };
  rpcs.fittings_pos_drawer_close = (a) => { const d = openOne(a); const e = expected(d.id); if (a.p_counted !== e && (a.p_note ?? "").trim().length < 3) throw new Error("say why it is off"); Object.assign(d, { closed_at: NOW(), closed_by_name: a.p_by_name, expected_cents: e, counted_cents: a.p_counted, close_note: a.p_note }); return { expected_cents: e, counted_cents: a.p_counted, over_short_cents: a.p_counted - e }; };
  rpcs.fittings_pos_drawer_check = (a) => { const d = db.fittings_pos_drawers.find((x) => x.id === a.p_drawer && x.dealer_id === a.p_dealer && x.closed_at && !x.checked_at); if (!d) throw new Error("nothing to check"); Object.assign(d, { checked_at: NOW(), checked_by: a.p_by_name, check_note: a.p_note }); return null; };
};
// ---- supabase/add-pos-oversell.sql, as the fake database.
let overOn = false, oseq = 0;
const oversellOn = () => {
  overOn = true; PKS.fittings_pos_oversells = ["id"]; db.fittings_pos_oversells = [];
  rpcs.fittings_pos_oversell_settle = (a) => {
    const o = db.fittings_pos_oversells.find((x) => x.id === a.p_id && x.dealer_id === a.p_dealer); if (!o) throw new Error("no such oversell"); if (o.settled_at) throw new Error("already settled");
    let r = db.fittings_onhand.find((x) => x.product_id === o.product_id && x.location_id === o.location_id); if (!r) { r = { product_id: o.product_id, location_id: o.location_id, qty: 0 }; db.fittings_onhand.push(r); }
    r.qty = a.p_qty; Object.assign(o, { settled_at: NOW(), settled_by: a.p_by_name, settled_qty: a.p_qty, settle_note: a.p_note });
    return null;
  };
};
// ---- supabase/add-pos.sql, as the fake database.
const posOn = () => {
  Object.assign(PKS, { fittings_pos_sales: ["id"], fittings_pos_payments: ["id"], fittings_pos_customers: ["id"], fittings_tax_rates: ["id"] });
  db.fittings_pos_sales = []; db.fittings_pos_payments = []; db.fittings_pos_customers = []; db.fittings_tax_rates = [];
  let seq = 100, pseq = 0, rseq = 0;
  DEFAULTS.fittings_pos_customers = () => ({ id: crypto.randomUUID(), company: "", phone: "", email: "", address: "", on_account: false, terms_days: null, credit_limit_cents: null, tax_exempt: false, exempt_reason: "", exempt_note: "", exempt_on_file: null, note: "", active: true, created_at: NOW() });
  DEFAULTS.fittings_tax_rates = () => ({ id: ++rseq, source: "", entered_by: "", created_at: NOW() });
  const owed = (cid) => db.fittings_pos_sales.filter((s) => s.customer_id === cid && !s.voided_at).reduce((n, s) => n + s.total_cents - db.fittings_pos_payments.filter((p) => p.sale_id === s.id).reduce((m, p) => m + p.amount_cents, 0), 0);
  rpcs.fittings_pos_owed = ({ p_customer }) => owed(p_customer);
  rpcs.fittings_pos_sale = (a) => {
    const shop = db.fittings_locations.find((l) => l.id === a.p_location && l.dealer_id === a.p_dealer); if (!shop) throw new Error("not your shop");
    const lines = a.p_lines.map((l) => { const p = db.fittings_products.find((x) => x.id === l.product_id); if (!p) throw new Error("no such part"); return { product_id: p.id, name: p.name, part_number: p.part_number ?? "", qty: l.qty, price_cents: l.price_cents }; });
    const sub = lines.reduce((n, l) => n + l.qty * l.price_cents, 0);
    const cust = a.p_customer ? db.fittings_pos_customers.find((c) => c.id === a.p_customer && c.dealer_id === a.p_dealer && c.active) : null;
    if (a.p_customer && !cust) throw new Error("no such customer");
    let rate = 0, tax = 0;
    if (a.p_taxed) { const r = db.fittings_tax_rates.filter((x) => x.location_id === a.p_location && x.effective_from <= a.p_day).sort((x, y) => (x.effective_from === y.effective_from ? y.id - x.id : x.effective_from < y.effective_from ? 1 : -1))[0]; if (!r) throw new Error("no tax rate"); rate = Number(r.rate); tax = Math.round(sub * rate); }
    else if (!["farm", "resale", "other"].includes(a.p_exempt_reason)) throw new Error("say why no tax");
    const total = sub + tax, paid = a.p_payments.reduce((n, p) => n + p.amount_cents, 0);
    if (paid > total) throw new Error("paid too much");
    const left = total - paid; let terms = 0, due = null;
    if (left > 0) {
      if (!cust) throw new Error("pick a customer for the account");
      if (!cust.on_account) throw new Error("no account");
      if (cust.credit_limit_cents !== null && owed(cust.id) + left > cust.credit_limit_cents) throw new Error("over limit");
      terms = cust.terms_days ?? a.p_terms_default; const d = new Date(a.p_day + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + terms); due = d.toISOString().slice(0, 10);
    }
    const over = [];
    for (const l of lines) {
      if (overOn && db.fittings_pos_oversells.some((o) => o.product_id === l.product_id && o.location_id === a.p_location && !o.settled_at)) throw new Error(`count pending for ${l.product_id}`);
      const o = db.fittings_onhand.find((x) => x.product_id === l.product_id && x.location_id === a.p_location); const haveNow = o?.qty ?? 0;
      if (haveNow < l.qty) {
        const c = (a.p_oversold ?? []).find((x) => x.product_id === l.product_id);
        if (!c) throw new Error(`only ${haveNow} of ${l.product_id} on this shelf`);
        if (c.counted < l.qty) throw new Error(`count too low for ${l.product_id}`);
        over.push({ product_id: l.product_id, system_qty: haveNow, sold_qty: l.qty, counted_qty: c.counted });
      }
    }
    if (a.p_oversold && !overOn) { const e = new Error("Could not find the function shop.fittings_pos_sale in the schema cache"); e.code = "PGRST202"; throw e; }
    for (const l of lines) { const o = db.fittings_onhand.find((x) => x.product_id === l.product_id && x.location_id === a.p_location); if (o) o.qty = Math.max(0, o.qty - l.qty); }
    const id = ++seq;
    for (const o of over) db.fittings_pos_oversells.push({ id: ++oseq, dealer_id: a.p_dealer, location_id: a.p_location, sale_id: id, ...o, sold_by: a.p_by, sold_by_name: a.p_by_name, created_at: NOW(), settled_at: null, settled_by: "", settled_qty: null, settle_note: "" });
    db.fittings_pos_sales.push({ id, dealer_id: a.p_dealer, location_id: a.p_location, customer_id: a.p_customer, customer_name: cust?.name ?? "", lines, subtotal_cents: sub, taxed: a.p_taxed, tax_rate: rate, tax_cents: tax, total_cents: total, exempt_reason: a.p_taxed ? "" : a.p_exempt_reason, exempt_note: a.p_taxed ? "" : a.p_exempt_note, terms_days: terms, due_on: due, sold_on: a.p_day, counter_sale_id: null, rung_by: a.p_by, rung_by_name: a.p_by_name, note: a.p_note, voided_at: null, voided_by: "", void_reason: "", created_at: NOW() });
    for (const p of a.p_payments) db.fittings_pos_payments.push({ id: ++pseq, dealer_id: a.p_dealer, sale_id: id, kind: p.kind, amount_cents: p.amount_cents, ref: p.ref ?? "", on_account: false, taken_by: a.p_by, taken_by_name: a.p_by_name, created_at: NOW() });
    return { id, subtotal_cents: sub, tax_cents: tax, tax_rate: rate, total_cents: total, paid_cents: paid, owed_cents: left, due_on: due, oversold: over };
  };
  rpcs.fittings_pos_pay = (a) => {
    if (!db.fittings_pos_customers.some((c) => c.id === a.p_customer && c.dealer_id === a.p_dealer)) throw new Error("no such customer");
    if (a.p_amount > owed(a.p_customer)) throw new Error("more than owed");
    let left = a.p_amount; const out = [];
    for (const s of db.fittings_pos_sales.filter((x) => x.customer_id === a.p_customer && !x.voided_at).sort((x, y) => x.id - y.id)) {
      if (left <= 0) break;
      const o = s.total_cents - db.fittings_pos_payments.filter((p) => p.sale_id === s.id).reduce((m, p) => m + p.amount_cents, 0); if (o <= 0) continue;
      const take = Math.min(left, o); db.fittings_pos_payments.push({ id: ++pseq, dealer_id: a.p_dealer, sale_id: s.id, kind: a.p_kind, amount_cents: take, ref: a.p_ref ?? "", on_account: true, taken_by: a.p_by, taken_by_name: a.p_by_name, created_at: NOW() });
      out.push({ sale_id: s.id, amount_cents: take }); left -= take;
    }
    return out;
  };
  rpcs.fittings_pos_void = (a) => {
    const s = db.fittings_pos_sales.find((x) => x.id === a.p_sale && x.dealer_id === a.p_dealer); if (!s) throw new Error("no such sale"); if (s.voided_at) throw new Error("already void");
    for (const l of s.lines) db.fittings_onhand.find((x) => x.product_id === l.product_id && x.location_id === s.location_id).qty += l.qty;
    const by = {}; for (const p of db.fittings_pos_payments.filter((p) => p.sale_id === s.id)) by[p.kind] = (by[p.kind] ?? 0) + p.amount_cents;
    for (const [kind, n] of Object.entries(by)) if (n) db.fittings_pos_payments.push({ id: ++pseq, dealer_id: a.p_dealer, sale_id: s.id, kind, amount_cents: -n, ref: "Void", on_account: false, taken_by: a.p_by, taken_by_name: a.p_by_name, created_at: NOW() });
    Object.assign(s, { voided_at: NOW(), voided_by: a.p_by_name, void_reason: a.p_reason });
    return null;
  };
};

// ---- supabase/add-service.sql, as the fake database. The database's own rules
// (the record of changes, what a billed job allows) are checked by supabase/test-service.sql.
let svcSale = 500, svcPay = 9000;
const serviceOn = () => {
  Object.assign(PKS, { fittings_service_orders: ["id"], fittings_service_lines: ["id"], fittings_service_events: ["id"] });
  let oid = 10, lid = 0, eid = 0; // another dealer's job takes 11; this dealer's first is 12
  DEFAULTS.fittings_service_orders = () => ({ id: ++oid, kind: "customer", customer_id: null, customer_name: "", machine_id: null, equipment_id: null, machine_make: "", machine_model: "", machine_year: null, machine_serial: "", hours_in: null, cause: "", correction: "", note: "", status: "open", waiting_on: "", cancel_why: "", assigned_to: null, assigned_name: "", promised_on: null, approved_cents: null, approved_by: "", approved_how: "", approved_at: null, approval_taken_by: "", sale_id: null, opened_by: "", changed_by: "", created_at: NOW(), updated_at: NOW(), done_at: null, closed_at: null });
  db.fittings_service_orders = []; db.fittings_service_lines = []; db.fittings_service_events = [];
  const order = (dealer, id) => { const o = db.fittings_service_orders.find((x) => x.id === id && x.dealer_id === dealer); if (!o) throw new Error("no such work order"); return o; };
  const event = (o, kind, detail, by) => db.fittings_service_events.push({ id: ++eid, order_id: o.id, dealer_id: o.dealer_id, kind, detail, by_name: by, created_at: NOW() });
  const shelf = (loc, pid, qty, take) => {
    let r = db.fittings_onhand.find((x) => x.product_id === pid && x.location_id === loc);
    if (take) { if ((r?.qty ?? 0) < qty) throw new Error(`only ${r?.qty ?? 0} of ${pid} on this shelf`); r.qty -= qty; }
    else if (r) r.qty += qty; else db.fittings_onhand.push({ product_id: pid, location_id: loc, qty });
  };
  rpcs.fittings_service_add_line = (a) => {
    const o = order(a.p_dealer, a.p_order), l = a.p_line;
    if (!["estimate", "open", "waiting", "done"].includes(o.status)) throw new Error("this work order is closed");
    let desc = (l.description ?? "").trim(), pn = "", pull = false;
    if (l.kind === "part") {
      const p = db.fittings_products.find((x) => x.id === l.product_id); if (!p) throw new Error("no such part");
      desc = p.name; pn = p.part_number ?? ""; pull = o.status !== "estimate" && l.pull !== false;
      if (pull) shelf(o.location_id, p.id, l.qty, true);
    } else if (!desc) throw new Error("say what the line is");
    const row = { id: ++lid, order_id: o.id, dealer_id: a.p_dealer, kind: l.kind, description: desc, product_id: l.kind === "part" ? l.product_id : null, part_number: pn, qty: l.qty, price_cents: l.price_cents, amount_cents: l.no_charge ? 0 : Math.round(l.qty * l.price_cents), taxable: l.kind === "part" ? true : l.taxable === true, no_charge: l.no_charge === true, pulled: pull, tech_id: l.kind === "labor" ? l.tech_id || null : null, tech_name: l.kind === "labor" ? (l.tech_name ?? "") : "", added_by: a.p_by_name, created_at: NOW(), removed_at: null, removed_by: "" };
    db.fittings_service_lines.push(row);
    event(o, "line_added", { line_id: row.id, kind: l.kind, what: desc, qty: l.qty, price_cents: l.price_cents, no_charge: row.no_charge, pulled: pull }, a.p_by_name);
    return { line_id: row.id, pulled: pull };
  };
  const line = (dealer, id) => { const l = db.fittings_service_lines.find((x) => x.id === id && x.dealer_id === dealer && !x.removed_at); if (!l) throw new Error("no such line"); return l; };
  rpcs.fittings_service_pull = (a) => {
    const l = line(a.p_dealer, a.p_line), o = order(a.p_dealer, l.order_id);
    if (l.pulled) throw new Error("already pulled");
    if (!["open", "waiting", "done"].includes(o.status)) throw new Error("open the work order first");
    shelf(o.location_id, l.product_id, l.qty, true); l.pulled = true;
    event(o, "pulled", { line_id: l.id, what: l.description, qty: l.qty }, a.p_by_name);
    return null;
  };
  rpcs.fittings_service_remove_line = (a) => {
    const l = line(a.p_dealer, a.p_line), o = order(a.p_dealer, l.order_id);
    if (!["estimate", "open", "waiting", "done"].includes(o.status)) throw new Error("this work order is closed");
    if (l.pulled) shelf(o.location_id, l.product_id, l.qty, false);
    event(o, "line_removed", { line_id: l.id, kind: l.kind, what: l.description, qty: l.qty, put_back: l.pulled }, a.p_by_name);
    Object.assign(l, { pulled: false, removed_at: NOW(), removed_by: a.p_by_name });
    return null;
  };
  rpcs.fittings_service_invoice = (a) => {
    const o = order(a.p_dealer, a.p_order);
    if (o.kind !== "customer") throw new Error("a shop job is not billed");
    if (!["open", "waiting", "done"].includes(o.status)) throw new Error("this work order cannot be billed");
    const live = db.fittings_service_lines.filter((l) => l.order_id === o.id && !l.removed_at);
    if (live.some((l) => l.kind === "part" && !l.pulled)) throw new Error("parts not pulled");
    if (!live.length) throw new Error("nothing to bill");
    const cust = db.fittings_pos_customers.find((c) => c.id === o.customer_id);
    const sub = live.reduce((n, l) => n + l.amount_cents, 0);
    let taxable = live.filter((l) => l.taxable).reduce((n, l) => n + l.amount_cents, 0), rate = 0, tax = 0;
    if (a.p_taxed) { const r = db.fittings_tax_rates.filter((x) => x.location_id === o.location_id && x.effective_from <= a.p_day)[0]; if (!r) throw new Error("no tax rate"); rate = Number(r.rate); tax = Math.round(taxable * rate); }
    else { if (!["farm", "resale", "other"].includes(a.p_exempt_reason)) throw new Error("say why no tax"); taxable = 0; }
    const total = sub + tax, paid = a.p_payments.reduce((n, p) => n + p.amount_cents, 0);
    if (paid > total) throw new Error("paid too much");
    const left = total - paid; let terms = 0, due = null;
    if (left > 0) { if (!cust.on_account) throw new Error("no account"); terms = cust.terms_days ?? a.p_terms_default; const d = new Date(a.p_day + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + terms); due = d.toISOString().slice(0, 10); }
    const id = ++svcSale;
    db.fittings_pos_sales.push({ id, dealer_id: a.p_dealer, location_id: o.location_id, customer_id: cust.id, customer_name: cust.name, lines: live.map((l) => ({ kind: l.kind, product_id: l.product_id, name: l.description, part_number: l.part_number, qty: l.qty, price_cents: l.price_cents, amount_cents: l.amount_cents, taxable: l.taxable, no_charge: l.no_charge, tech_name: l.tech_name })), subtotal_cents: sub, taxed: a.p_taxed, tax_rate: rate, tax_cents: tax, total_cents: total, taxable_cents: taxable, exempt_reason: a.p_taxed ? "" : a.p_exempt_reason, exempt_note: a.p_taxed ? "" : a.p_exempt_note, terms_days: terms, due_on: due, sold_on: a.p_day, counter_sale_id: null, rung_by: a.p_by, rung_by_name: a.p_by_name, note: `Work order #${o.id}`, work_order_id: o.id, voided_at: null, voided_by: "", void_reason: "", created_at: NOW() });
    for (const p of a.p_payments) db.fittings_pos_payments.push({ id: ++svcPay, dealer_id: a.p_dealer, sale_id: id, kind: p.kind, amount_cents: p.amount_cents, ref: p.ref ?? "", on_account: false, taken_by: a.p_by, taken_by_name: a.p_by_name, created_at: NOW() });
    Object.assign(o, { status: "invoiced", sale_id: id, closed_at: NOW(), changed_by: a.p_by_name });
    event(o, "invoiced", { sale_id: id }, a.p_by_name);
    return { id, subtotal_cents: sub, taxable_cents: taxable, tax_cents: tax, tax_rate: rate, total_cents: total, paid_cents: paid, owed_cents: left, due_on: due };
  };
  // Voiding a job's invoice moves no stock and reopens the job.
  const counterVoid = rpcs.fittings_pos_void;
  rpcs.fittings_pos_void = (a) => {
    const s = db.fittings_pos_sales.find((x) => x.id === a.p_sale && x.dealer_id === a.p_dealer);
    if (!s?.work_order_id) return counterVoid(a);
    if (s.voided_at) throw new Error("already void");
    const by = {}; for (const p of db.fittings_pos_payments.filter((p) => p.sale_id === s.id)) by[p.kind] = (by[p.kind] ?? 0) + p.amount_cents;
    for (const [kind, n] of Object.entries(by)) if (n) db.fittings_pos_payments.push({ id: ++svcPay, dealer_id: a.p_dealer, sale_id: s.id, kind, amount_cents: -n, ref: "Void", on_account: false, taken_by: a.p_by, taken_by_name: a.p_by_name, created_at: NOW() });
    Object.assign(s, { voided_at: NOW(), voided_by: a.p_by_name, void_reason: a.p_reason });
    const o = db.fittings_service_orders.find((x) => x.id === s.work_order_id);
    Object.assign(o, { status: "done", sale_id: null, closed_at: null, changed_by: a.p_by_name });
    event(o, "reopened", { sale_id: s.id }, a.p_by_name);
    return null;
  };
};

try {
  const openSv = async (P) => { await P.goto("about:blank"); await P.goto(APP + "/dealer#service", { waitUntil: "networkidle0" }); await sleep(900); };
  const sv = (P) => P.evaluate(() => document.querySelector(".sv")?.innerText.replace(/\s+/g, " ").trim() ?? document.body.innerText.replace(/\s+/g, " ").trim());
  const byLabel = async (P, label, v) => { await P.evaluate((label) => { const l = [...document.querySelectorAll(".sv label")].find((x) => x.innerText.trim().startsWith(label)); const el = l.querySelector("input, select, textarea"); el.focus(); if (el.select) el.select(); }, label); if (v) await P.keyboard.type(v); else await P.keyboard.press("Backspace"); };
  const pick = async (P, label, value) => { await P.evaluate((label, value) => { const l = [...document.querySelectorAll(".sv label")].find((x) => x.innerText.trim().startsWith(label)); const el = l.querySelector("select"); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(el, value); el.dispatchEvent(new Event("change", { bubbles: true })); }, label, value); await sleep(350); };
  const setDate = (P, label, value) => P.evaluate((label, value) => { const l = [...document.querySelectorAll(".sv label")].find((x) => x.innerText.trim().startsWith(label)); const el = l.querySelector("input"); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, value); el.dispatchEvent(new Event("input", { bubbles: true })); }, label, value);
  const tick = (P, label) => P.evaluate((label) => [...document.querySelectorAll(".sv .pos-check")].find((x) => x.innerText.trim().startsWith(label)).querySelector("input").click(), label);
  const options = (P, label) => P.evaluate((label) => [...[...document.querySelectorAll(".sv label")].find((x) => x.innerText.trim().startsWith(label)).querySelectorAll("option")].map((o) => o.innerText.trim()), label);
  const have = (pid) => db.fittings_onhand.find((x) => x.product_id === pid && x.location_id === MSHOP)?.qty ?? 0;
  const job = (n = 0) => db.fittings_service_orders.filter((o) => o.dealer_id === MCD)[n];
  const jobLines = (o) => db.fittings_service_lines.filter((l) => l.order_id === o.id && !l.removed_at);
  const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  let t, r, o, fit;

  posOn(); recordsOn();
  const DALE = crypto.randomUUID(), CASH = crypto.randomUUID();
  db.fittings_pos_customers.push({ ...DEFAULTS.fittings_pos_customers(), id: DALE, dealer_id: MCD, name: "Dale Farmer", company: "Farmer Farms", on_account: true, terms_days: 30 }, { ...DEFAULTS.fittings_pos_customers(), id: CASH, dealer_id: MCD, name: "Cash Only" }, { ...DEFAULTS.fittings_pos_customers(), id: crypto.randomUUID(), dealer_id: BRI, name: "Someone Else's Customer" });
  db.fittings_tax_rates.push({ id: 1, location_id: MSHOP, rate: 0.0725, effective_from: "2026-01-01", source: "test", entered_by: "test", created_at: NOW() });
  const KIM = db.fittings_dealer_users.find((x) => x.email === "kim@mccormick.example").id;

  await sign(S, "doc@mccormick.example");
  const K = await signIn("kim@mccormick.example", 390);

  // ---- Before the database change: the tab is there and says so plainly.
  check("both a manager and a worker have a Service tab", (await tabs(S)).includes("Service") && (await tabs(K)).includes("Service"), await tabs(K));
  await openSv(K);
  check("before it is switched on the tab says so", (await sv(K)).includes("Service isn't switched on for this shop yet"), (await sv(K)).slice(0, 200));

  serviceOn();
  db.fittings_service_orders.push({ ...DEFAULTS.fittings_service_orders(), id: 5, dealer_id: BRI, location_id: MAIN, complaint: "Backroad's own job", customer_name: "Someone Else's Customer" });

  // ---- A worker writes up an estimate, on a phone.
  await openSv(K);
  t = await sv(K);
  check("an empty shop says what to do next, and another dealer's job is not listed", t.includes("In the shop (0)") && t.includes("No jobs in the shop") && !t.includes("Backroad's own job"), t.slice(0, 300));
  check("a worker has no Service settings", !t.includes("Service settings"));
  await clickText("New work order", K); await sleep(400);
  check("only this dealer's customers are offered", JSON.stringify(await options(K, "Customer")) === JSON.stringify(["Pick a customer", "Cash Only", "Dale Farmer (Farmer Farms)"]), JSON.stringify(await options(K, "Customer")));
  await clickText("Save as an estimate", K); await sleep(600);
  check("a job with nothing written is refused in plain words", (await sv(K)).includes("Write what is wrong, in the customer's words.") && !job());
  await byLabel(K, "What is wrong", "Hydraulics slow when warm");
  await clickText("Save as an estimate", K); await sleep(600);
  check("a customer job needs a customer", (await sv(K)).includes("Pick the customer. Add new customers on the Counter tab.") && !job());
  await pick(K, "Customer", DALE);
  await byLabel(K, "Make", "Case IH"); await byLabel(K, "Model", "7120"); await byLabel(K, "Year", "1989"); await byLabel(K, "Serial number", "jja0012345"); await byLabel(K, "Hours on the meter", "6,120");
  await setDate(K, "Promised day", day(2)); await pick(K, "Give the job to", KIM);
  await clickText("Save as an estimate", K); await sleep(1200);
  o = job();
  check("the estimate is saved to this dealer with the machine and who wrote it up", !!o && o.dealer_id === MCD && o.location_id === MSHOP && o.customer_id === DALE && o.customer_name === "Dale Farmer" && o.status === "estimate" && o.machine_make === "Case IH" && o.machine_model === "7120" && o.machine_year === 1989 && o.machine_serial === "JJA0012345" && Number(o.hours_in) === 6120 && o.promised_on === day(2) && o.assigned_name === "Kim" && o.opened_by === "Kim", JSON.stringify(o));
  const mach = db.fittings_pos_customer_machines.find((m) => m.customer_id === DALE);
  check("a machine typed on the job goes on the customer's record, with its hours", !!mach && o.machine_id === mach.id && mach.model === "7120" && mach.serial === "JJA0012345" && Number(mach.hours) === 6120, JSON.stringify(mach));
  t = await sv(K);
  check("the job opens with its number, and says what to do next", t.includes("Work order MCD-W00012") && t.includes("Estimate") && t.includes("The job is written up. Add the labor and parts as the work goes.") && t.includes("1989 Case IH 7120") && t.includes("JJA0012345") && t.includes("Hydraulics slow when warm") && t.includes("Nothing on the job yet"), t.slice(0, 500));
  check("writing up a job goes on the dealer's record", events("service_opened").length === 1 && events("service_opened")[0].detail.number === "MCD-W00012" && events("service_opened")[0].detail.estimate === true && events("service_opened")[0].user_name === "Kim");

  // ---- Labor needs the shop's rate, which a manager sets.
  await clickText("Add labor", K); await sleep(300);
  t = await sv(K);
  check("a worker's labor form has no rate box and says a manager sets it", !t.includes("Rate for an hour") && !t.includes("Don't charge for this") && t.includes("A manager needs to set the shop's labor rate first."), t.slice(-400));
  await byLabel(K, "What was the work?", "Diagnose and repair hydraulics"); await byLabel(K, "Hours", "2.5");
  await clickText("Add this labor", K); await sleep(700);
  check("labor can't go on before the rate is set", (await sv(K)).includes("A manager needs to set the shop's labor rate first, under Service settings.") && jobLines(o).length === 0);
  r = await post(K, { action: "service.settings.save", labor_rate: "95", tax_labor: false });
  check("a worker can't set the labor rate", r.status === 403 && r.body.message === "That is a manager's call. Ask your manager.", JSON.stringify(r));
  await openSv(S);
  await clickText("Service settings", S); await sleep(300);
  await byLabel(S, "What an hour of labor is billed at", "ninety");
  await clickText("Save service settings", S); await sleep(600);
  check("a rate that isn't a number is refused in plain words", (await sv(S)).includes("Type what an hour of labor is billed at, in dollars, like 95."));
  await byLabel(S, "What an hour of labor is billed at", "95");
  await clickText("Save service settings", S); await sleep(800);
  check("the manager sets the labor rate", config(`service:${MCD}`)?.labor_rate_cents === 9500 && config(`service:${MCD}`)?.tax_labor === false && (await sv(S)).includes("Service settings saved.") && (await sv(S)).includes("Labor never has sales tax added.") && !(await sv(S)).includes("Figure sales tax on labor") && events("service_settings").length === 1, JSON.stringify(config(`service:${MCD}`)));

  await openSv(K); await clickText("Open", K); await sleep(700);
  await clickText("Add labor", K); await sleep(300);
  check("the worker is told the rate the labor goes on at", (await sv(K)).includes("It goes on at the shop rate, $95.00 an hour."));
  await byLabel(K, "What was the work?", "Diagnose and repair hydraulics"); await byLabel(K, "Hours", "lots");
  await clickText("Add this labor", K); await sleep(600);
  check("hours that aren't a number are refused in plain words", (await sv(K)).includes("Type the hours as a number, like 1.5."));
  await byLabel(K, "Hours", "2.5");
  await clickText("Add this labor", K); await sleep(900);
  let L = jobLines(o);
  check("labor goes on at the shop rate, under the tech's name, with no sales tax", L.length === 1 && L[0].kind === "labor" && Number(L[0].qty) === 2.5 && L[0].price_cents === 9500 && L[0].amount_cents === 23750 && L[0].taxable === false && L[0].tech_name === "Kim" && L[0].tech_id === KIM && L[0].added_by === "Kim", JSON.stringify(L[0]));
  r = await post(K, { action: "service.line.add", id: o.id, line: { kind: "labor", description: "Cheap", qty: "1", price: "1", no_charge: true } });
  L = jobLines(o);
  check("a worker can't change the rate or mark work as not charged", r.status === 200 && L[1].price_cents === 9500 && L[1].no_charge === false && L[1].amount_cents === 9500, JSON.stringify(L[1]));
  await post(K, { action: "service.line.remove", line_id: L[1].id });

  // ---- A part on an estimate is only a quote.
  await openSv(K); await clickText("Open", K); await sleep(700);
  await clickText("Add a part", K); await sleep(900);
  await byLabel(K, "Find the part", "zzz"); await sleep(300);
  check("a search with no match points to another charge", (await sv(K)).includes("No part matches. For something not in the catalog, use “Add another charge”."));
  await byLabel(K, "Find the part", "or-5"); await sleep(300);
  check("a part is found by its number, with its price and what is on this shop's shelf", (await sv(K)).includes("O-ring") && (await sv(K)).includes("OR-5 · $0.50 · 20 on the shelf"), (await sv(K)).slice(-300));
  await K.evaluate(() => document.querySelector(".sv-pick").click()); await sleep(300);
  t = await sv(K);
  check("on an estimate the part is a quote, and a worker has no price box", t.includes("On an estimate a part is only a quote. Nothing comes off the shelf until the job is open.") && !t.includes("Price of one"), t.slice(-400));
  await byLabel(K, "How many", "2");
  await clickText("Add it to the estimate", K); await sleep(900);
  L = jobLines(o);
  check("the quoted part is on the estimate and the shelf has not moved", L.length === 2 && L[1].kind === "part" && L[1].product_id === "ring" && L[1].price_cents === 50 && L[1].amount_cents === 100 && L[1].pulled === false && have("ring") === 20 && (await sv(K)).includes("O-ring is on the estimate.") && (await sv(K)).includes("Quoted"), JSON.stringify(L[1]));
  t = await sv(K);
  check("the job adds up labor, parts and sales tax on the parts only", t.includes("Labor $237.50") && t.includes("Parts $1.00") && t.includes("Sales tax (7.25% on $1.00) $0.07") && t.includes("Total so far $238.57"), t.slice(t.indexOf("Labor $"), t.indexOf("Labor $") + 200));

  // ---- The customer's OK, and running past it.
  check("the job says nobody has written down the customer's OK", t.includes("Nobody has written down the customer's OK yet."));
  await clickText("Write down the customer's OK", K); await sleep(300);
  await byLabel(K, "Who said yes?", "");
  await clickText("Write it down", K); await sleep(600);
  check("an OK needs to say who gave it", (await sv(K)).includes("Write who said yes.") && !o.approved_at);
  await byLabel(K, "Who said yes?", "Dale"); await pick(K, "How did they say it?", "phone"); await byLabel(K, "Up to how much", "250");
  await clickText("Write it down", K); await sleep(900);
  t = await sv(K);
  check("the customer's OK is kept: who, how, how much, and who wrote it down", o.approved_by === "Dale" && o.approved_how === "phone" && o.approved_cents === 25000 && !!o.approved_at && o.approval_taken_by === "Kim" && t.includes("Dale said yes, by phone, up to $250.00.") && t.includes("Written down by Kim") && events("service_approved").length === 1, JSON.stringify([o.approved_by, o.approved_how, o.approved_cents]));
  await clickText("Add another charge", K); await sleep(300);
  await clickText("Add this charge", K); await sleep(600);
  check("another charge needs to say what it is for", (await sv(K)).includes("Say what the charge is for."));
  await byLabel(K, "What is it for?", "Shop supplies"); await byLabel(K, "Price of one", "15"); await tick(K, "Figure sales tax on this");
  await clickText("Add this charge", K); await sleep(900);
  L = jobLines(o); t = await sv(K);
  check("another charge goes on, taxed when marked", L.length === 3 && L[2].kind === "other" && L[2].description === "Shop supplies" && L[2].amount_cents === 1500 && L[2].taxable === true && t.includes("Other charges $15.00") && t.includes("Sales tax (7.25% on $16.00) $1.16") && t.includes("Total so far $254.66"), JSON.stringify(L[2]) + t.slice(t.indexOf("Labor $"), t.indexOf("Labor $") + 220));
  check("running past what the customer said yes to is flagged", t.includes("This job is at $254.66, past the $250.00 the customer said yes to. Get their OK for the new amount and write it down."));
  check("an estimate can't be billed, only opened", !t.includes("Bill this job") && t.includes("Open the job") && !t.includes("Cancel the job"));
  r = await post(K, { action: "service.invoice", id: o.id, taxed: true, payments: [{ kind: "cash", amount_cents: 25466 }] });
  check("the server refuses to bill an estimate", r.status === 409 && o.status === "estimate", JSON.stringify(r.body));

  // ---- On paper: the estimate for the customer to sign, and the tech's copy for the bench.
  Object.assign(db.fittings_locations.find((l) => l.id === MSHOP), { street1: "12 Shop Rd", phone: "217-555-0142" });
  Object.assign(db.fittings_pos_customers.find((c) => c.id === DALE), { phone: "217-555-0177", email: "dale@example.com", street: "400 Farm Ln", city: "Sullivan", state: "IL", zip: "61951" });
  o.note = "Customer is slow to pay";
  const paperText = (P) => P.evaluate(() => document.querySelector(".sp")?.innerText.replace(/\s+/g, " ").trim() ?? "");
  r = await post(K, { action: "service.settings.save", labor_rate: "95", tax_labor: false, print_note: "Not for workers" });
  check("a worker can't change the words printed on a job", r.status === 403 && !config(`service:${MCD}`).print_note);
  await openSv(S); await clickText("Service settings", S); await sleep(300);
  await byLabel(S, "Your shop's own words", "Estimates are good for 30 days. Machines left more than 10 days after the work is done are charged storage.");
  await clickText("Save service settings", S); await sleep(800);
  check("a manager sets the shop's own printed words without touching the labor rate", config(`service:${MCD}`).print_note === "Estimates are good for 30 days. Machines left more than 10 days after the work is done are charged storage." && config(`service:${MCD}`).labor_rate_cents === 9500 && events("service_settings").at(-1).detail.note_only === true && (await sv(S)).includes("Backroad Iron does not write these for you: ask your attorney what yours should say."), JSON.stringify(config(`service:${MCD}`)));
  r = await post(S, { action: "service.settings.save", labor_rate: "95", tax_labor: false });
  check("a save that doesn't name the printed words leaves them alone", r.status === 200 && config(`service:${MCD}`).print_note.startsWith("Estimates are good for 30 days."));
  await openSv(K); await clickText("Open", K); await sleep(700);
  await clickText("Print the estimate", K); await sleep(500);
  t = await paperText(K);
  check("the estimate prints with the shop, the customer, the machine and what is wrong", t.startsWith("McCormick Diesel 12 Shop Rd · Sullivan, IL 61951 217-555-0142 Estimate MCD-W00012") && t.includes("Customer Dale Farmer · Farmer Farms 217-555-0177 · dale@example.com · 400 Farm Ln, Sullivan, IL 61951") && t.includes("Machine 1989 Case IH 7120 · serial JJA0012345 · 6,120 hours") && t.includes("What is wrong Hydraulics slow when warm"), t.slice(0, 500));
  check("it lists the work and parts with prices, and the sales tax only as an estimate", t.includes("Labor: Diagnose and repair hydraulics 2.5 hr $95.00 $237.50") && t.includes("O-ring OR-5 2 $0.50 $1.00") && t.includes("Shop supplies 1 $15.00 $15.00") && t.includes("Sales tax, estimated (7.25% on $16.00) $1.16") && t.includes("Estimated total $254.66") && t.includes("This is an estimate, not a bill."), t.slice(400, 1000));
  check("it has the OK already given, a place to sign, the shop's own words, and never the shop note", t.includes("OK already given: Dale, by phone, up to $250.00") && t.includes("Customer's OK to do this work, up to $") && t.includes("Signature") && t.includes("Date") && t.endsWith("Machines left more than 10 days after the work is done are charged storage.") && !t.includes("slow to pay") && !t.includes("Shop note"), t.slice(-400));
  await K.evaluate(() => { window.__printed = 0; window.print = () => { window.__printed += 1; }; });
  await clickText("Print", K); await sleep(200);
  const onlyPaper = await K.evaluate(() => ({ printed: window.__printed, hidden: [...document.styleSheets].some((sh) => { try { return [...sh.cssRules].some((r) => r.media?.mediaText === "print" && r.cssText.includes("body:has(.rc) *") && r.cssText.includes("visibility: hidden")); } catch { return false; } }), buttons: [...document.querySelectorAll(".pos-noprint button")].map((b) => b.innerText.trim()).join("|") }));
  check("Print sends only the paper to the printer, and the screen says to write the signed OK down", onlyPaper.printed === 1 && onlyPaper.hidden && onlyPaper.buttons === "Print|Back to the job" && (await sv(K)).includes("When the customer signs, write down their OK on the job"), JSON.stringify(onlyPaper));
  fit = await K.evaluate(() => ({ wide: document.documentElement.scrollWidth > window.innerWidth + 1, small: [...document.querySelectorAll(".sv button")].filter((e) => e.offsetParent && e.getBoundingClientRect().height < 47.5).map((e) => e.innerText) }));
  check("the estimate fits a phone screen too", !fit.wide && fit.small.length === 0, JSON.stringify(fit));
  await K.screenshot({ path: shotPath("service-estimate-paper"), fullPage: true });
  await clickText("Back to the job", K); await sleep(300);
  check("back from the paper, the job is as it was", (await sv(K)).includes("Work order MCD-W00012") && (await sv(K)).includes("Print the tech's copy"));
  await clickText("Print the tech's copy", K); await sleep(400);
  t = await paperText(K);
  check("the tech's copy has the job, the shop note and the customer's phone, and no prices", t.includes("Work order MCD-W00012 · tech's copy") && t.includes("Estimate") && t.includes("Customer Dale Farmer · Farmer Farms 217-555-0177") && !t.includes("dale@example.com") && t.includes("Tech and promised day Kim") && t.includes("Shop note (not for the customer) Customer is slow to pay") && !t.includes("$") && !t.includes("Signature"), t.slice(0, 600));
  check("it lists the parts as a checklist with what is pulled, and leaves room to write", t.includes("2 × O-ring (OR-5) · NOT pulled yet") && t.includes("Parts used that aren't on this list:") && t.includes("2.5 hr · Diagnose and repair hydraulics (Kim)") && t.includes("Hours worked, and on what:") && (await K.evaluate(() => document.querySelectorAll(".sp .sp-write").length)) === 4 && (await K.evaluate(() => document.querySelectorAll(".sp .sp-box").length)) === 1, t.slice(-400));
  await clickText("Back to the job", K); await sleep(300);

  // ---- Open: parts are pulled from the shelf.
  await clickText("Open the job", K); await sleep(900);
  t = await sv(K);
  check("opening the job leaves the quoted part to be pulled", o.status === "open" && t.includes("The job is open.") && t.includes("Not pulled yet") && t.includes("1 part hasn't been pulled from the shelf yet") && have("ring") === 20 && events("service_status").length === 1, t.slice(0, 200));
  await clickText("Pull from the shelf", K); await sleep(900);
  check("pulling takes the part off this shop's shelf", have("ring") === 18 && jobLines(o)[1].pulled === true && (await sv(K)).includes("Pulled 2 of O-ring from the shelf.") && (await sv(K)).includes("Pulled from the shelf"), String(have("ring")));
  await clickText("Add a part", K); await sleep(900);
  await byLabel(K, "Find the part", "hose end"); await sleep(300);
  await K.evaluate(() => document.querySelector(".sv-pick").click()); await sleep(300);
  await byLabel(K, "How many", "5");
  await clickText("Add it and pull it from the shelf", K); await sleep(900);
  check("more than the shelf holds is refused, and the shelf does not move", (await sv(K)).includes("Only 3 of that part on the shelf. Add it as waiting on parts, or set the count first if that's wrong.") && have("hose") === 3 && jobLines(o).length === 3, (await sv(K)).slice(0, 200));
  await tick(K, "It isn't on the shelf yet");
  await clickText("Add it without pulling", K); await sleep(900);
  L = jobLines(o);
  check("a part that isn't in yet goes on the job without being pulled", L.length === 4 && L[3].product_id === "hose" && Number(L[3].qty) === 5 && L[3].pulled === false && have("hose") === 3 && (await sv(K)).includes("Hose end is on the job, not pulled yet."));
  r = await post(K, { action: "service.invoice", id: o.id, taxed: true, payments: [], expect_total_cents: 0 });
  check("a job with parts not pulled can't be billed", r.status === 409 && o.status === "open", JSON.stringify(r.body));
  await K.evaluate(() => [...document.querySelectorAll(".sv-lines li")].find((li) => li.innerText.includes("Hose end")).querySelector('button[aria-label^="Take off"]').click()); await sleep(900);
  check("taking a line off keeps it on the record as removed", jobLines(o).length === 3 && db.fittings_service_lines.some((l) => l.product_id === "hose" && l.removed_at && l.removed_by === "Kim") && (await sv(K)).includes("Hose end is off the job.") && have("hose") === 3);

  // ---- Waiting, the write-up, and done.
  await clickText("Mark it waiting", K); await sleep(300);
  await clickText("Mark it waiting", K); await sleep(600);
  check("waiting needs to say on what", (await sv(K)).includes("Say what the job is waiting on") && o.status === "open");
  await byLabel(K, "What is the job waiting on?", "Seal kit on order");
  await K.evaluate(() => [...document.querySelectorAll(".sv fieldset button")].find((b) => b.innerText.trim() === "Mark it waiting").click()); await sleep(900);
  check("a job can wait, saying on what", o.status === "waiting" && o.waiting_on === "Seal kit on order" && (await sv(K)).includes("Waiting on Seal kit on order"), (await sv(K)).slice(0, 300));
  await clickText("Back to all jobs", K); await sleep(500);
  t = await sv(K);
  check("the list groups jobs by where they stand, with tech, promised day and the total so far", t.includes("In the shop (1)") && t.includes("Waiting (1)") && t.includes("MCD-W00012 · Dale Farmer") && t.includes("1989 Case IH 7120") && t.includes("Waiting on: Seal kit on order") && t.includes("Tech: Kim") && t.includes("$253.50 so far"), t.slice(0, 500));
  await clickText("Open", K); await sleep(700);
  await clickText("Take it off waiting", K); await sleep(900);
  await clickText("Change the write-up", K); await sleep(300);
  await byLabel(K, "What was found", "Worn pump seal"); await byLabel(K, "What was done", "Replaced the seal and flushed the system");
  await clickText("Save the write-up", K); await sleep(900);
  check("what was found and what was done are saved", o.status === "open" && o.cause === "Worn pump seal" && o.correction === "Replaced the seal and flushed the system" && (await sv(K)).includes("Worn pump seal"));
  fit = await K.evaluate(() => ({ wide: document.documentElement.scrollWidth > window.innerWidth + 1, small: [...document.querySelectorAll(".sv button, .sv input:not([type=checkbox]), .sv select")].filter((e) => e.offsetParent && e.getBoundingClientRect().height < 47.5).map((e) => (e.innerText || e.type || e.tagName).trim()), size: parseFloat(getComputedStyle(document.querySelector(".sv")).fontSize) }));
  check("the job screen fits a phone, with big targets and 18px text", !fit.wide && fit.small.length === 0 && fit.size >= 18, JSON.stringify(fit));
  await K.screenshot({ path: shotPath("service-job-phone"), fullPage: true });
  r = await post(K, { action: "service.status", id: o.id, status: "cancelled", cancel_why: "x" });
  check("a worker can't cancel a job", r.status === 403 && o.status === "open" && !(await sv(K)).includes("Cancel the job"), JSON.stringify(r.body));
  await clickText("Mark the work done", K); await sleep(900);
  check("the work is marked done and is ready to bill", o.status === "done" && (await sv(K)).includes("The work is marked done. It is ready to bill.") && (await sv(K)).includes("Done, ready to bill"));

  await clickText("Print the work order", K); await sleep(400);
  t = await paperText(K);
  check("once the work is under way the paper is a work order, with what was found and done and the total so far", t.includes("Work order MCD-W00012") && !t.includes("Estimate MCD") && t.includes("What was found Worn pump seal") && t.includes("What was done Replaced the seal and flushed the system") && t.includes("Total so far $254.66") && t.includes("This is a work order, not a bill."), t.slice(0, 500));
  await clickText("Back to the job", K); await sleep(300);
  await S.goto("about:blank"); await S.goto(APP + "/dealer#home", { waitUntil: "networkidle0" }); await sleep(700);
  check("Home says a finished job is waiting to be billed", (await dtile(S, "Finished job to bill")) === "1");
  await S.evaluate(() => [...document.querySelectorAll(".home-tile")].find((x) => x.querySelector(".home-label").innerText.trim() === "Finished job to bill").click()); await sleep(900);
  check("and the tile opens the Service tab", (await sv(S)).includes("Done, ready to bill (1)") && (await sv(S)).includes("MCD-W00012 · Dale Farmer"), (await sv(S)).slice(0, 300));

  // ---- Billing: an invoice on the counter.
  await clickText("Bill this job", K); await sleep(400);
  t = await sv(K);
  check("the bill shows the total with tax on the taxable lines, and how it can be paid", t.includes("Charge sales tax (7.25%)") && t.includes("Sales tax on $16.00 $1.16") && t.includes("Total $254.66") && JSON.stringify(await options(K, "How is it being paid?")) === JSON.stringify(["Pick one", "Cash, paid in full", "Check, paid in full", "Card, paid in full", "Put it on their account"]) && t.includes("Card payments are written down here, not run"), JSON.stringify(await options(K, "How is it being paid?")));
  check("the bill can't be sent until a way to pay is picked", await K.evaluate(() => [...document.querySelectorAll(".sv button")].find((b) => b.innerText.startsWith("Bill it:")).disabled));
  await pick(K, "How is it being paid?", "check"); await byLabel(K, "Check number", "1042");
  await K.evaluate(() => [...document.querySelectorAll(".sv button")].find((b) => b.innerText.startsWith("Bill it:")).click()); await sleep(1800);
  const inv = db.fittings_pos_sales.find((s) => s.work_order_id === o.id);
  check("billing makes one counter invoice for the job", !!inv && inv.customer_id === DALE && inv.subtotal_cents === 25350 && inv.taxable_cents === 1600 && inv.tax_cents === 116 && inv.total_cents === 25466 && inv.lines.length === 3 && inv.rung_by_name === "Kim" && o.status === "invoiced" && o.sale_id === inv.id, JSON.stringify(inv && [inv.subtotal_cents, inv.taxable_cents, inv.tax_cents, inv.total_cents]));
  check("the payment is written down against it", db.fittings_pos_payments.filter((p) => p.sale_id === inv.id).length === 1 && db.fittings_pos_payments.find((p) => p.sale_id === inv.id).kind === "check" && db.fittings_pos_payments.find((p) => p.sale_id === inv.id).amount_cents === 25466 && db.fittings_pos_payments.find((p) => p.sale_id === inv.id).ref === "1042");
  check("billing moves no stock: the parts came off when they were pulled", have("ring") === 18);
  t = await sv(K);
  check("the invoice shows the work order, the labor with its tech and hours, and tax on the taxable part", t.includes(`Receipt MCD-000${inv.id}`) && t.includes("Work order MCD-W00012") && t.includes("Sold to: Dale Farmer") && t.includes("Labor: Diagnose and repair hydraulics (Kim) 2.5 hr $95.00 $237.50") && t.includes("O-ring OR-5 2 $0.50 $1.00") && t.includes("Labor $237.50") && t.includes("Other charges $15.00") && t.includes("Sales tax (7.25% on $16.00) $1.16") && t.includes("Total $254.66") && t.includes("Paid: Check 1042 $254.66"), t.slice(0, 700));
  check("the invoice carries the machine and the write-up for the customer, never the shop note", t.includes("Machine 1989 Case IH 7120 · serial JJA0012345 · 6,120 hours") && t.includes("What was wrong Hydraulics slow when warm") && t.includes("What was found Worn pump seal") && t.includes("What was done Replaced the seal and flushed the system") && t.includes("Back to the job") && !t.includes("New sale"), t.slice(0, 500));
  check("a worker has no void button on it", !t.includes("Void this sale"));
  check("billing goes on the dealer's record", events("service_invoiced").length === 1 && events("service_invoiced")[0].detail.number === "MCD-W00012" && events("service_invoiced")[0].detail.invoice === `MCD-000${inv.id}` && events("service_invoiced")[0].detail.total_cents === 25466);
  await K.screenshot({ path: shotPath("service-invoice-phone"), fullPage: true });
  r = await post(K, { action: "service.line.add", id: o.id, line: { kind: "labor", description: "After the fact", qty: "1" } });
  const r2 = await post(K, { action: "service.status", id: o.id, status: "open" });
  check("a billed job takes no more lines and can't be moved", r.status === 409 && r2.status === 409 && o.status === "invoiced" && jobLines(o).length === 3, JSON.stringify([r.body, r2.body]));

  await S.goto("about:blank"); await S.goto(APP + "/dealer#home", { waitUntil: "networkidle0" }); await sleep(700);
  check("once it is billed, Home has no job to bill", (await dtile(S, "Finished job to bill")) === "");

  // ---- The manager sees it on the counter, and voids it: the job reopens.
  await S.goto("about:blank"); await S.goto(APP + "/dealer#counter", { waitUntil: "networkidle0" }); await sleep(900);
  await clickText("Sales", S); await sleep(500);
  check("the job's invoice is in the counter's sales with every other sale", (await text(S)).includes(`MCD-000${inv.id}`) && (await text(S)).includes("Dale Farmer"));
  await clickText("Report", S); await sleep(900);
  t = await text(S);
  check("the counter's report figures tax on the taxable part and says what was left out", t.replace(/\s+/g, " ").includes("Sales tax was figured on $16.00") && t.replace(/\s+/g, " ").includes("Labor and other charges with no sales tax $237.50"), t.replace(/\s+/g, " ").slice(0, 600));
  await openSv(S);
  await clickText(`Finished (1)`, S); await sleep(400);
  check("a billed job moves to the finished list", (await sv(S)).includes("MCD-W00012 · Dale Farmer") && (await sv(S)).includes("Billed"));
  await clickText("Open", S); await sleep(700);
  t = await sv(S);
  check("a billed job shows its invoice and offers nothing to change", t.includes(`Billed on invoice MCD-000${inv.id}`) && !t.includes("Add labor") && !t.includes("Take off") && !t.includes("Change the write-up") && !t.includes("Bill this job"), t.slice(0, 300));
  await clickText("See the invoice", S); await sleep(1200);
  await clickText("Void this sale", S); await sleep(300);
  await S.evaluate(() => { const l = [...document.querySelectorAll(".sv label")].find((x) => x.innerText.trim().startsWith("Why is it being voided?")); (l.querySelector("input, textarea") ?? document.getElementById(l.htmlFor)).focus(); });
  await S.keyboard.type("Billed the wrong hours");
  await clickText("Yes, void it", S); await sleep(1800);
  t = await sv(S);
  check("voiding the invoice reopens the job as done, with its parts still pulled", !!inv.voided_at && o.status === "done" && o.sale_id === null && have("ring") === 18 && jobLines(o)[1].pulled === true && t.includes("The invoice is void. The job is open again, with its parts still on it.") && t.includes("Work order MCD-W00012") && t.includes("Bill this job"), t.slice(0, 300));
  check("the payment is handed back on the record", db.fittings_pos_payments.filter((p) => p.sale_id === inv.id).reduce((n, p) => n + p.amount_cents, 0) === 0);

  // ---- The manager fixes the hours at a different rate, doesn't charge the recheck, and bills it to the account with no tax.
  await S.evaluate(() => [...document.querySelectorAll(".sv-lines li")].find((li) => li.innerText.includes("Diagnose")).querySelector('button[aria-label^="Take off"]').click()); await sleep(900);
  await clickText("Add labor", S); await sleep(300);
  t = await sv(S);
  check("a manager's labor form has the rate and the no-charge box", t.includes("Rate for an hour, in dollars (optional)") && t.includes("Leave it blank for the shop rate, $95.00 an hour.") && t.includes("Don't charge for this"));
  await byLabel(S, "What was the work?", "Diagnose and repair hydraulics"); await byLabel(S, "Hours", "2"); await byLabel(S, "Rate for an hour", "100"); await pick(S, "Who did it", KIM);
  await clickText("Add this labor", S); await sleep(900);
  await clickText("Add labor", S); await sleep(300);
  await byLabel(S, "What was the work?", "Recheck after a test run"); await byLabel(S, "Hours", "0.5"); await tick(S, "Don't charge for this");
  await clickText("Add this labor", S); await sleep(900);
  L = jobLines(o);
  check("a manager can change the rate and mark work as not charged", L.length === 4 && L[2].price_cents === 10000 && L[2].amount_cents === 20000 && L[2].tech_name === "Kim" && L[3].no_charge === true && L[3].amount_cents === 0 && (await sv(S)).includes("No charge"), JSON.stringify(L.map((l) => [l.description, l.amount_cents])));
  await clickText("Bill this job", S); await sleep(400);
  await tick(S, "Charge sales tax");
  await pick(S, "How is it being paid?", "account");
  await S.evaluate(() => [...document.querySelectorAll(".sv button")].find((b) => b.innerText.startsWith("Bill it:")).click()); await sleep(900);
  check("no sales tax needs a reason", (await sv(S)).includes("Pick why there is no sales tax on this job.") && o.status === "done");
  await pick(S, "Why is there no sales tax?", "farm");
  check("with no sales tax the bill is the charges alone", (await sv(S)).includes("No sales tax $0.00") && (await sv(S)).includes("Total $216.00"), (await sv(S)).slice(-500));
  await S.evaluate(() => [...document.querySelectorAll(".sv button")].find((b) => b.innerText.startsWith("Bill it:")).click()); await sleep(1800);
  const inv2 = db.fittings_pos_sales.find((s) => s.work_order_id === o.id && !s.voided_at);
  t = await sv(S);
  check("billed again to the customer's account, with no tax and the day it is due", !!inv2 && inv2.taxed === false && inv2.exempt_reason === "farm" && inv2.total_cents === 21600 && inv2.taxable_cents === 0 && inv2.terms_days === 30 && !!inv2.due_on && db.fittings_pos_payments.filter((p) => p.sale_id === inv2.id).length === 0 && o.status === "invoiced" && t.includes(`Invoice MCD-000${inv2.id}`) && t.includes("No sales tax: Farm use") && t.includes("Recheck after a test run") && t.includes("No charge") && t.includes("Still owed"), t.slice(0, 600));
  check("the manager has the void button on it", t.includes("Void this sale"));

  // ---- The customer's record shows the repair, and what they owe.
  await S.goto("about:blank"); await S.goto(APP + "/dealer#counter", { waitUntil: "networkidle0" }); await sleep(900);
  await clickText("Customers", S); await sleep(500);
  await S.evaluate(() => [...document.querySelectorAll(".pos button")].find((b) => b.innerText.includes("Dale Farmer")).click()); await sleep(1200);
  t = (await text(S)).replace(/\s+/g, " ");
  check("the customer's record shows the repair history, with the machine and what was done", t.includes("Repair history") && t.includes("MCD-W00012") && t.includes("Billed") && t.includes("1989 Case IH 7120 · serial JJA0012345 · 6,120 hours") && t.includes("Hydraulics slow when warm Done: Replaced the seal and flushed the system") && t.includes("$216.00 before tax"), t.slice(t.indexOf("Repair history"), t.indexOf("Repair history") + 400));
  check("and the machine the job put on their record", t.includes("Machines they run") && t.includes("Case IH 7120"));
  check("what they owe includes the job", t.includes("$216.00"));

  // ---- A customer with no account pays in full.
  await openSv(K);
  await clickText("New work order", K); await sleep(400);
  await pick(K, "Customer", CASH);
  await byLabel(K, "What is wrong", "Flat rear tire");
  await clickText("Open the job", K); await sleep(1200);
  const o2 = job(1);
  check("a job can be opened straight away, with no machine written down", !!o2 && o2.status === "open" && o2.customer_id === CASH && o2.machine_model === "" && o2.machine_id === null && (await sv(K)).includes("Work order MCD-W00013") && (await sv(K)).includes("None written down"), JSON.stringify(o2));
  await clickText("Add labor", K); await sleep(300);
  await byLabel(K, "What was the work?", "Fix flat"); await byLabel(K, "Hours", "1");
  await clickText("Add this labor", K); await sleep(900);
  await clickText("Bill this job", K); await sleep(400);
  t = await sv(K);
  check("with no account the job is paid in full, and the bill says so", !(await options(K, "How is it being paid?")).includes("Put it on their account") && t.includes("Cash Only has no account here, so the job is paid in full."), JSON.stringify(await options(K, "How is it being paid?")));
  r = await post(K, { action: "service.invoice", id: o2.id, taxed: true, payments: [], expect_total_cents: 9500 });
  check("the server refuses to leave a balance with no account", r.status === 400 && /set up for an account/.test(r.body.message) && o2.status === "open", JSON.stringify(r.body));
  r = await post(K, { action: "service.invoice", id: o2.id, taxed: true, payments: [{ kind: "cash", amount_cents: 9500 }], expect_total_cents: 9000 });
  check("a total that changed under the page is refused, not charged", r.status === 409 && r.body.message === "This job changed while you were billing it. Check the total and try again." && o2.status === "open");
  await pick(K, "How is it being paid?", "cash");
  await K.evaluate(() => [...document.querySelectorAll(".sv button")].find((b) => b.innerText.startsWith("Bill it:")).click()); await sleep(1800);
  check("labor-only job billed for cash: no tax, since nothing on it is taxable", o2.status === "invoiced" && db.fittings_pos_sales.find((s) => s.work_order_id === o2.id).total_cents === 9500 && db.fittings_pos_sales.find((s) => s.work_order_id === o2.id).tax_cents === 0 && (await sv(K)).includes("Paid: Cash $95.00"));

  // ---- A job on the shop's own unit: not billed, closed when finished. Cancelling.
  await openSv(S);
  await clickText("New work order", S); await sleep(400);
  await pick(S, "Whose machine is it?", "shop"); await sleep(600);
  t = await sv(S);
  check("a shop job asks for no customer and can't be an estimate", !t.includes("Pick a customer") && !t.includes("Save as an estimate"));
  await byLabel(S, "Model", "Trade-in loader"); await byLabel(S, "What is wrong", "Get it ready for the lot");
  await clickText("Open the job", S); await sleep(1200);
  const o3 = job(2);
  t = await sv(S);
  check("a shop job has no customer, no OK to write down and no bill", !!o3 && o3.kind === "shop" && o3.customer_id === null && o3.machine_model === "Trade-in loader" && t.includes("One of our own units (not billed)") && !t.includes("The customer's OK") && !t.includes("Bill this job") && events("service_opened")[2].detail.shop_job === true, JSON.stringify(o3));
  await clickText("Add a part", S); await sleep(900);
  await byLabel(S, "Find the part", "tube nut"); await sleep(300);
  await S.evaluate(() => document.querySelector(".sv-pick").click()); await sleep(300);
  check("a manager's part form has the price and the no-charge box", (await sv(S)).includes("Price of one, in dollars (optional)") && (await sv(S)).includes("Don't charge for this"));
  await clickText("Add it and pull it from the shelf", S); await sleep(900);
  check("a part on a shop job comes off the shelf too", have("nut") === 6 && (await sv(S)).includes("Cost so far $1.50"), String(have("nut")));
  r = await post(S, { action: "service.invoice", id: o3.id, taxed: true, payments: [] });
  check("the server refuses to bill a shop job", r.status === 409 && o3.status === "open", JSON.stringify(r.body));
  await clickText("Cancel the job", S); await sleep(300);
  await S.evaluate(() => [...document.querySelectorAll(".sv fieldset button")].find((b) => b.innerText.trim() === "Cancel the job").click()); await sleep(600);
  check("cancelling needs a reason", (await sv(S)).includes("Say why the job is being cancelled.") && o3.status === "open");
  await clickText("Go back", S); await sleep(300);
  await clickText("Mark the work done", S); await sleep(900);
  await clickText("Close the job", S); await sleep(900);
  check("a finished shop job is closed, not billed", o3.status === "closed" && (await sv(S)).includes("The job is closed.") && (await sv(S)).includes("Open it again"));
  await clickText("Back to all jobs", S); await sleep(400);
  t = await sv(S);
  check("the manager's list shows nothing left in the shop and three finished", t.includes("In the shop (0)") && t.includes("Finished (3)"), t.slice(0, 200));
  r = await post(K, { action: "service.status", id: o3.id, status: "open" });
  check("only a manager opens a closed job again", r.status === 403 && o3.status === "closed");

  // ---- Another dealer's job can't be reached.
  r = await post(S, { action: "service.get", id: 5 }); const rr = await post(S, { action: "service.line.add", id: 5, line: { kind: "labor", description: "x", qty: "1" } });
  check("another dealer's job can't be opened or added to", r.status === 404 && rr.status === 404 && db.fittings_service_lines.every((l) => l.order_id !== 5), JSON.stringify([r.body, rr.body]));

  // ---- History, and the dealer's own record in plain words.
  await openSv(S); await clickText("Finished (3)", S); await sleep(400);
  await S.evaluate(() => [...document.querySelectorAll(".sv-card")].find((c) => c.innerText.includes("MCD-W00012")).querySelector("button").click()); await sleep(800);
  await clickText("Show this job's history", S); await sleep(400);
  t = await sv(S);
  check("a job's history reads in plain words, newest first", t.includes("Doc billed the job") && t.includes("Doc voided the invoice. The job is open to fix and bill again") && t.includes("Kim pulled 2 of O-ring from the shelf") && t.includes("Kim added 2.5 hr of labor: Diagnose and repair hydraulics") && t.includes("Doc added 0.5 hr of labor: Recheck after a test run (no charge)") && t.indexOf("Doc billed the job") < t.indexOf("Kim billed the job"), t.slice(t.indexOf("History"), t.indexOf("History") + 500));
  await S.goto("about:blank"); await S.goto(APP + "/dealer#home", { waitUntil: "networkidle0" }); await sleep(600);
  await clickText("Show the last 60", S); await sleep(700);
  t = await text(S);
  check("Who did what tells the service story in plain words", t.includes("Kim wrote up an estimate MCD-W00012 for Dale Farmer: 1989 Case IH 7120") && t.includes("Doc set the shop's labor rate to $95.00 an hour") && t.includes("Kim wrote down the customer's OK on work order MCD-W00012: Dale, up to $250.00") && t.includes("Kim marked waiting work order MCD-W00012: Seal kit on order") && t.includes(`Kim billed work order MCD-W00012 to Dale Farmer for $254.66 (invoice MCD-000${inv.id})`) && t.includes("Doc opened work order MCD-W00014 on a shop unit: Trade-in loader") && t.includes("Doc closed work order MCD-W00014"), t.slice(t.indexOf("Doc closed"), t.indexOf("Doc closed") + 400));

  // ---- The time clock (supabase/add-service-clock.sql).
  {
    let t2, r2;
    const KIMID = db.fittings_dealer_users.find((u) => u.email === "kim@mccormick.example").id;
    const DOCID = db.fittings_dealer_users.find((u) => u.email === "doc@mccormick.example").id;
    r2 = await post(S, { action: "service.open", kind: "customer", customer_id: DALE, complaint: "Clock test: steering", location_id: MSHOP });
    const job2 = r2.body.result.id;
    r2 = await post(K, { action: "service.clock.on", id: job2 });
    check("before it is switched on, the clock says so", r2.status === 503 && r2.body.message === "The time clock isn't switched on yet. Add labor by hand for now, or email Backroad Iron.", JSON.stringify(r2.body));
    // The fake database, as add-service-clock.sql writes it. The clock is the database's.
    PKS.fittings_service_clock = ["id"]; db.fittings_service_clock = []; let cid = 0;
    const stretch = (dealer, id) => db.fittings_service_clock.find((c) => c.id === id && c.dealer_id === dealer);
    rpcs.fittings_service_clock_on = (a) => {
      const o = db.fittings_service_orders.find((x) => x.id === a.p_order && x.dealer_id === a.p_dealer); if (!o) throw new Error("no such work order");
      if (!["open", "waiting", "done"].includes(o.status)) throw new Error("open the work order first");
      if (db.fittings_service_clock.some((c) => c.dealer_id === a.p_dealer && c.user_id === a.p_user && !c.stopped_at)) throw new Error("already on the clock");
      db.fittings_service_clock.push({ id: ++cid, dealer_id: a.p_dealer, order_id: o.id, user_id: a.p_user, user_name: a.p_user_name, started_at: NOW(), stopped_at: null, line_id: null, note: "" });
      return cid;
    };
    rpcs.fittings_service_clock_off = (a) => { const c = db.fittings_service_clock.find((x) => x.dealer_id === a.p_dealer && x.user_id === a.p_user && !x.stopped_at); if (!c) return null; Object.assign(c, { stopped_at: NOW(), note: a.p_note ?? "" }); return c.id; };
    rpcs.fittings_service_clock_fix = (a) => {
      const c = stretch(a.p_dealer, a.p_clock); if (!c) throw new Error("no such time"); if (c.line_id) throw new Error("already on the bill");
      if (!a.p_why || a.p_why.trim().length < 3) throw new Error("say why");
      if (Date.parse(a.p_stopped) < Date.parse(a.p_started)) throw new Error("bad times");
      if (Date.parse(a.p_stopped) > Date.now() + 300000) throw new Error("not in the future");
      Object.assign(c, { started_at: a.p_started, stopped_at: a.p_stopped }); c.fixed = { why: a.p_why, by: a.p_by_name }; return null;
    };
    rpcs.fittings_service_clock_bill = (a) => {
      const by = {};
      for (const c of db.fittings_service_clock.filter((x) => x.order_id === a.p_order && x.dealer_id === a.p_dealer && x.stopped_at && !x.line_id)) { const p = (by[c.user_id] ??= { name: c.user_name, ids: [], min: 0 }); p.ids.push(c.id); p.min += (Date.parse(c.stopped_at) - Date.parse(c.started_at)) / 60000; }
      let n = 0;
      for (const [uid, p] of Object.entries(by)) {
        let h = Math.round(((Math.round(p.min / a.p_round_minutes) * a.p_round_minutes) / 60) * 100) / 100; if (h <= 0) h = Math.round((a.p_round_minutes / 60) * 100) / 100;
        const out = rpcs.fittings_service_add_line({ p_dealer: a.p_dealer, p_order: a.p_order, p_line: { kind: "labor", description: `Clocked time: ${p.name}`, qty: h, price_cents: a.p_rate, taxable: a.p_taxable, tech_id: uid, tech_name: p.name }, p_by_name: a.p_by_name });
        for (const id of p.ids) stretch(a.p_dealer, id).line_id = out.line_id;
        n++;
      }
      return n;
    };
    await openSv(K);
    await K.evaluate(() => [...document.querySelectorAll(".sv-card")].find((c) => c.innerText.includes("Clock test: steering")).querySelector("button").click()); await sleep(800);
    t2 = await sv(K);
    check("an open job offers to clock on", t2.includes("Time clock") && t2.includes("Clock on this job"), t2.slice(0, 400));
    await clickText("Clock on this job", K); await sleep(800);
    t2 = await sv(K);
    const kimOn = db.fittings_service_clock.find((c) => c.user_id === KIMID);
    check("clocking on starts a stretch at the server's time, for the person signed in", !!kimOn && kimOn.order_id === job2 && !kimOn.stopped_at && kimOn.user_name === "Kim" && t2.includes("You are on the clock on this job since") && t2.includes("Clock off"), t2.slice(0, 500));
    r2 = await post(K, { action: "service.clock.on", id: 12 });
    check("one job at a time: clocking on another is refused unless asked to switch", r2.status === 409 && r2.body.message === "You're on the clock on another job. Clock off it first.", JSON.stringify(r2.body));
    r2 = await post(K, { action: "service.clock.off", user_id: DOCID });
    check("a worker can't clock someone else off", r2.status === 403);
    await openSv(S);
    t2 = await sv(S);
    check("the Service tab shows who is on the clock now", t2.includes("On the clock now (1)") && t2.includes("Kim on MCD-W000") && t2.includes("since"), t2.slice(0, 300));
    // Kim clocks off with a note. Doc fixes it to an hour and five minutes, with a reason.
    await K.evaluate(() => { const l = [...document.querySelectorAll(".sv label")].find((x) => x.innerText.trim().startsWith("A note about what you did")); l.querySelector("input").focus(); });
    await K.keyboard.type("Found a loose tie rod");
    await clickText("Clock off", K); await sleep(800);
    check("clocking off ends the stretch with the note", !!kimOn.stopped_at && kimOn.note === "Found a loose tie rod" && (await sv(K)).includes("You are off the clock.") && (await sv(K)).includes("not on the bill yet"));
    r2 = await post(K, { action: "service.clock.fix", id: job2, clock_id: kimOn.id, started: "2026-11-30T08:00", stopped: "2026-11-30T09:05", why: "x" });
    check("a worker can't fix time", r2.status === 403);
    r2 = await post(S, { action: "service.clock.fix", id: job2, clock_id: kimOn.id, started: "2026-11-30T08:00", stopped: "2026-11-30T09:05", why: "" });
    check("fixing time needs a reason", r2.status === 400 && r2.body.message === "Say why the time is being changed.");
    const startedAt = new Date(Date.now() - 65 * 60000), pad = (n) => String(n).padStart(2, "0");
    // Typed as wall-clock time in the shop's zone (America/Chicago by default).
    const local = (d) => { const p = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(d); const g = (k) => p.find((x) => x.type === k).value; return `${g("year")}-${g("month")}-${g("day")}T${g("hour")}:${g("minute")}`; };
    r2 = await post(S, { action: "service.clock.fix", id: job2, clock_id: kimOn.id, started: local(startedAt), stopped: local(new Date(startedAt.getTime() + 65 * 60000)), why: "Forgot to clock on" });
    const mins = Math.round((Date.parse(kimOn.stopped_at) - Date.parse(kimOn.started_at)) / 60000);
    check("a manager fixes the time in the shop's own time zone, with the reason kept", r2.status === 200 && mins === 65 && kimOn.fixed?.why === "Forgot to clock on" && kimOn.fixed?.by === "Doc" && events("service_clock_fixed").at(-1).detail.why === "Forgot to clock on", JSON.stringify([r2.status, r2.body?.message, kimOn, pad(1)]));
    // Doc clocks on, then switches to another job; a manager clocks someone off who forgot.
    r2 = await post(S, { action: "service.clock.on", id: job2 });
    const estimate = (await post(S, { action: "service.open", kind: "customer", start: "estimate", customer_id: DALE, complaint: "Clock test: quote", location_id: MSHOP })).body.result.id;
    r2 = await post(S, { action: "service.clock.on", id: estimate, switch: true });
    check("switching to a job that isn't open is refused, and leaves the clock running where it was", r2.status === 409 && r2.body.message === "Open the job before clocking on it." && db.fittings_service_clock.filter((c) => c.user_id === DOCID && !c.stopped_at).length === 1, JSON.stringify(r2.body));
    const job3 = (await post(S, { action: "service.open", kind: "customer", customer_id: DALE, complaint: "Clock test: brakes", location_id: MSHOP })).body.result.id;
    r2 = await post(S, { action: "service.clock.on", id: job3, switch: true });
    const docs = db.fittings_service_clock.filter((c) => c.user_id === DOCID);
    check("switching jobs clocks off the first and on the second", r2.status === 200 && docs.length === 2 && !!docs[0].stopped_at && docs[1].order_id === job3 && !docs[1].stopped_at, JSON.stringify(docs));
    await post(K, { action: "service.clock.on", id: job2 });
    r2 = await post(S, { action: "service.clock.off", user_id: KIMID, id: job2 });
    check("a manager clocks someone off who forgot", r2.status === 200 && db.fittings_service_clock.filter((c) => c.user_id === KIMID).every((c) => c.stopped_at) && events("service_clock_off").at(-1).detail.by_manager === true);
    await post(S, { action: "service.clock.off" });
    // Into the bill: rounded to tenths by default, one line per person, at the shop rate.
    for (const c of db.fittings_service_clock.filter((x) => x.order_id === job2 && x.user_id !== KIMID)) c.stopped_at = new Date(Date.parse(c.started_at) + 20 * 60000).toISOString();
    for (const c of db.fittings_service_clock.filter((x) => x.order_id === job2 && x.user_id === KIMID && x.id !== kimOn.id)) c.stopped_at = new Date(Date.parse(c.started_at) + 50 * 60000).toISOString();
    await openSv(S); await S.evaluate(() => [...document.querySelectorAll(".sv-card")].find((c) => c.innerText.includes("Clock test: steering")).querySelector("button").click()); await sleep(800);
    t2 = await sv(S);
    check("the job shows the time not on the bill yet, per person, and how it will round", t2.includes("Not on the bill yet: Doc 20 min (0.3 hr), Kim 1 hr 55 min (1.9 hr). To the nearest tenth of an hour (6 minutes), at $95.00 an hour."), t2.slice(t2.indexOf("Not on the bill"), t2.indexOf("Not on the bill") + 200));
    await clickText("Add clocked time as labor", S); await sleep(900);
    const labor = db.fittings_service_lines.filter((l) => l.order_id === job2 && l.kind === "labor");
    check("clocked time goes on as labor lines, one per person, at the shop rate", labor.length === 2 && labor.find((l) => l.tech_name === "Kim")?.qty === 1.9 && labor.find((l) => l.tech_name === "Doc")?.qty === 0.3 && labor.every((l) => l.price_cents === 9500 && l.description.startsWith("Clocked time:")) && db.fittings_service_clock.filter((c) => c.order_id === job2).every((c) => c.line_id), JSON.stringify(labor));
    t2 = await sv(S);
    check("and the time says it is on the bill", t2.includes("on the bill") && !t2.includes("Add clocked time as labor") && t2.includes("The clocked time is on the job as labor."));
    r2 = await post(S, { action: "service.clock.bill", id: job2 });
    check("adding it again adds nothing", r2.status === 409 && r2.body.message.startsWith("There is no clocked time to add."));
    // The rounding is the shop's setting.
    await clickText("Back to all jobs", S); await sleep(300); await clickText("Service settings", S); await sleep(300);
    await S.evaluate(() => { const l = [...document.querySelectorAll(".sv label")].find((x) => x.innerText.trim().startsWith("How clocked time is rounded")); const el = l.querySelector("select"); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(el, "15"); el.dispatchEvent(new Event("change", { bubbles: true })); });
    await clickText("Save service settings", S); await sleep(700);
    check("a manager sets how clocked time is rounded", config(`service:${MCD}`).clock_round_minutes === 15 && config(`service:${MCD}`).labor_rate_cents === 9500);
    await S.goto("about:blank"); await S.goto(APP + "/dealer#home", { waitUntil: "networkidle0" }); await sleep(600);
    await clickText("Show the last 60", S); await sleep(700);
    t2 = await text(S);
    check("the clock is on the dealer's record in plain words", t2.includes("Kim clocked on a work order") && t2.includes("Doc clocked Kim off a work order") && t2.includes("Doc changed Kim's clocked time: Forgot to clock on") && t2.includes("Doc added clocked time to a work order as labor"), t2.slice(0, 600));
    // The service report: billed jobs, not voided, over the days picked.
    const billed = db.fittings_pos_sales.filter((x) => x.work_order_id && !x.voided_at);
    const days = billed.map((x) => x.sold_on).sort();
    r2 = await post(K, { action: "service.report" });
    check("a worker can't see the service report", r2.status === 403);
    r2 = await post(S, { action: "service.report", from: "2026-05-02", to: "2026-05-01" });
    check("the report refuses days in the wrong order", r2.status === 400 && r2.body.message === "The first day has to come before the last.");
    r2 = await post(S, { action: "service.report", from: days[0], to: days.at(-1) });
    const rep = r2.body.result?.report;
    check("the report counts every billed job that wasn't voided", r2.status === 200 && rep.jobs === billed.length && rep.total_cents === billed.reduce((n, x) => n + x.total_cents, 0) && rep.tax_cents === billed.reduce((n, x) => n + x.tax_cents, 0), JSON.stringify(rep));
    check("and its pieces add up to the whole", rep.labor_cents + rep.parts_cents + rep.other_cents + rep.tax_cents === rep.total_cents, JSON.stringify(rep));
    await openSv(S); await clickText("Report", S); await sleep(900);
    t2 = await sv(S);
    check("a manager sees the report for the month so far", t2.includes("Service report") && t2.includes("jobs billed and not voided") && (t2.includes("Jobs billed") || t2.includes("No jobs were billed in these days.")), t2.slice(0, 400));
    await openSv(K);
    check("a worker has no Report screen", await K.evaluate(() => ![...document.querySelectorAll(".sv button")].some((b) => b.innerText.trim() === "Report")));
  }
} catch (e) { console.log("ERROR", e); failed++; }
finally {
  await browser.close();
  process.kill(-next.pid); supabase.close(); claude.close();
  console.log(failed ? `${failed} FAILED` : "ALL PASSED"); process.exit(failed ? 1 : 0);
}
