// Browser test: a dealer checks a return before Backroad Iron refunds it.
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import http from "node:http";
import puppeteer from "puppeteer-core";
import { supabase, db, rpcs, PKS } from "./fake.mjs";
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
// Shipped orders with kits pulled from McCormick's shelf.
order(5010, { status: "shipped", paidHoursAgo: 30, items: [kit(2)], from: MSHOP });
order(5011, { status: "shipped", paidHoursAgo: 31, items: [kit(1)], from: MSHOP });
order(5012, { status: "shipped", paidHoursAgo: 32, items: [kit(1)], from: MSHOP });
order(5013, { status: "shipped", paidHoursAgo: 33, items: [kit(1)], from: MSHOP });
for (const o of db.fittings_orders) if (o.number === 5007) o.created_at = ago(40);
const returnCalls = [];
rpcs.fittings_return_items = (a) => { returnCalls.push(a); for (const it of a.p_items) db.fittings_returns.push({ id: seq++, order_id: a.p_order_id, product_id: it.product_id, location_id: MSHOP, qty: it.qty, restocked: a.p_restock, reason: a.p_reason, created_at: NOW() }); };
Object.assign(PKS, { fittings_returns: ["id"] });
// What supabase/add-return-checks.sql adds, mirrored for the fake database.
function applyReturns() {
  db.fittings_return_checks = [];
  PKS.fittings_return_checks = ["id"];
  DEFAULTS.fittings_return_checks = () => ({ id: nextId++, status: "waiting", result: [], dealer_note: "", decided_by: null, decided_name: "", decided_at: null, asked_at: NOW(), closed_at: null });
  rpcs.fittings_return_check_decide = ({ p_id, p_user, p_result, p_note }) => {
    const c = db.fittings_return_checks.find((x) => x.id === p_id);
    if (!c) throw new Error("no such return");
    const l = db.fittings_locations.find((x) => x.id === c.location_id);
    const u = db.fittings_dealer_users.find((x) => x.id === p_user && !x.disabled && x.dealer_id === l?.dealer_id);
    if (!u) throw new Error("not one of this dealer's people");
    if (u.role !== "manager") throw new Error("manager needed");
    if (c.status !== "waiting") throw new Error("already decided");
    const clean = []; let back = 0, asked = 0, restocked = 0;
    for (const line of c.lines) {
      const r = (p_result ?? []).find((x) => x.product_id === line.product_id);
      if (!r || typeof r.qty_back !== "number") throw new Error("say how many came back");
      if (r.qty_back < 0 || r.qty_back > line.qty) throw new Error("more came back than were asked about");
      const restock = r.qty_back > 0 && r.restock === true;
      clean.push({ product_id: line.product_id, qty_back: r.qty_back, restock }); back += r.qty_back; asked += line.qty;
      if (restock) { db.fittings_onhand.find((o) => o.product_id === line.product_id && o.location_id === c.location_id).qty += r.qty_back; restocked += r.qty_back; }
    }
    Object.assign(c, { status: "checked", result: clean, dealer_note: (p_note ?? "").trim(), decided_by: u.id, decided_name: u.name, decided_at: NOW() });
    db.fittings_dealer_events.push({ id: nextId++, dealer_id: u.dealer_id, user_id: u.id, user_name: u.name, role: u.role, action: "return_checked", order_id: c.order_id, location_id: c.location_id, detail: { back, asked, restocked }, created_at: NOW() });
  };
}
const checksOf = (n) => db.fittings_return_checks.filter((c) => c.order_id === idOf(n));
const sign = async (P, email) => { await P.goto("about:blank"); await P.goto(APP + "/dealer", { waitUntil: "networkidle0" }); if (await P.$("#de")) { await P.type("#de", email); await P.type("#dp", "green-tractor-77"); await P.keyboard.press("Enter"); } await P.waitForSelector(".po-tabs"); await sleep(700); };
const post = (P, url, body) => P.evaluate(async (u, b) => { const r = await fetch(u, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) }); return { status: r.status, body: await r.json() }; }, url, body);
const admin = (body) => post(S, "/api/admin", body).then((r) => ({ status: r.status, ok: r.body.ok, message: r.body.message, result: r.body.result }));
// The back office's order card for an order number, with its return panel open.
const openOrders = async () => { await S.goto("about:blank"); await S.goto(APP + "/admin#orders", { waitUntil: "networkidle0" }); if (await S.$("#pw")) { await S.type("#pw", "test-pass"); await S.keyboard.press("Enter"); } await S.waitForSelector(".order, .chip"); await sleep(900); await S.evaluate(() => [...document.querySelectorAll(".chip")].find((b) => /^All/.test(b.innerText.trim()))?.click()); await sleep(500); };
const cardR = (n) => S.evaluateHandle((n) => [...document.querySelectorAll("article.order")].find((a) => a.querySelector(".order-head").innerText.includes(`#${n}`)), n);
const inCard = async (n, fn, ...args) => { const h = await cardR(n); return S.evaluate(fn, h, ...args); };
const openReturn = async (n) => { await openOrders(); await inCard(n, (a) => [...a.querySelectorAll("button")].find((b) => b.innerText.trim() === "Return or refund")?.click()); await sleep(900); };
const cardText = (n) => inCard(n, (a) => a?.innerText.replace(/\s+/g, " ") ?? "");
const pressIn = async (n, label) => { await inCard(n, (a, l) => [...a.querySelectorAll("button")].find((b) => b.innerText.trim() === l)?.click(), label); await sleep(1100); };
const setIn = async (n, sel, v) => { const h = await cardR(n); const el = await h.$(sel); await el.focus(); await el.evaluate((e) => e.select()); await el.type(v); await sleep(200); };
const home = (P) => P.evaluate(() => document.querySelector("#dh-returns")?.closest("section")?.innerText.replace(/\s+/g, " ").trim() ?? "");

try {
  // ---- Before the database change: nothing new shows and returns work as they did.
  await openReturn(5007);
  check("before the database change the return panel has no dealer block", !(await cardText(5007)).includes("Parts from a dealer's shelf") && (await cardText(5007)).includes("Return or refund"));
  let r = await admin({ action: "return.ask", order_id: idOf(5007), location_id: MSHOP, lines: [{ product_id: "kit", qty: 1 }], reason: "Wrong size" });
  check("asking before the change says which file to run", !r.ok && r.message === "Run supabase/add-return-checks.sql in the Supabase SQL Editor first.", JSON.stringify(r));
  const K = await (await browser.createBrowserContext()).newPage();
  await K.setViewport({ width: 390, height: 844 }); K.on("pageerror", (e) => console.log("[pageerror]", e.message));
  await sign(K, "kim@mccormick.example");
  check("the dealer page loads as before, with no returns section", (await home(K)) === "" && (await text(K)).includes("Needs you now".toUpperCase()) || (await text(K)).includes("Needs you now"));

  applyReturns();
  // ---- The back office asks the dealer.
  await openReturn(5007);
  let t = await cardText(5007);
  check("an order with parts from a dealer's shelf offers to ask the dealer", t.includes("Parts from a dealer's shelf") && t.includes("Parts pulled at McCormick shop go back to McCormick Diesel. Ask McCormick Diesel to check them first") && t.includes("You still do the refund here."), t.slice(t.indexOf("Parts from"), t.indexOf("Parts from") + 400));
  check("it waits for the parts to be picked", t.includes("Enter how many of each part are coming back above, then ask.") && (await inCard(5007, (a) => [...a.querySelectorAll("button")].find((b) => b.innerText.includes("Ask McCormick Diesel"))?.disabled)) === true);
  await setIn(5007, ".return-lines input", "1");
  await setIn(5007, 'input[id^="rr-"]', "Wrong size");
  await pressIn(5007, "Ask McCormick Diesel to check the parts");
  t = await cardText(5007);
  check("the ask is sent and the panel shows it waiting", checksOf(5007).length === 1 && checksOf(5007)[0].status === "waiting" && JSON.stringify(checksOf(5007)[0].lines) === JSON.stringify([{ product_id: "kit", name: "Injector seal kit", part_number: "IK-2", qty: 1 }]) && checksOf(5007)[0].reason === "Wrong size" && checksOf(5007)[0].dealer_id === MCD && t.includes("Waiting on McCormick Diesel to check: 1 × IK-2 Injector seal kit"), t.slice(t.indexOf("Parts from"), t.indexOf("Parts from") + 300));
  r = await admin({ action: "order.return", order_id: idOf(5007), lines: [{ product_id: "kit", qty: 1 }], restock: true, refund_cents: 0, reason: "x" });
  check("the return can't be recorded while the dealer is still checking", !r.ok && r.message === "A dealer is still checking these parts. Wait for its answer, or cancel the ask first." && returnCalls.length === 0, JSON.stringify(r));
  r = await admin({ action: "return.ask", order_id: idOf(5007), location_id: MSHOP, lines: [{ product_id: "kit", qty: 1 }] });
  check("the same dealer isn't asked twice about one order", !r.ok && r.message === "This dealer is already checking a return on this order. Wait for the answer, or cancel that ask first.", JSON.stringify(r));
  r = await admin({ action: "return.ask", order_id: idOf(5010), location_id: MSHOP, lines: [{ product_id: "kit", qty: 3 }] });
  check("no more can be asked about than came off that shelf", !r.ok && r.message === "Only 2 of Injector seal kit came off that dealer's shelf and can still come back.", JSON.stringify(r));
  r = await admin({ action: "return.ask", order_id: idOf(5010), location_id: MSHOP, lines: [{ product_id: "tee", qty: 1 }] });
  check("nor a part that didn't come off that shelf", !r.ok && r.message === "tee didn't come off that dealer's shelf for this order." || r.message === "JIC tee didn't come off that dealer's shelf for this order.", JSON.stringify(r));
  r = await admin({ action: "return.ask", order_id: idOf(5005), location_id: MAIN, lines: [{ product_id: "kit", qty: 1 }] });
  check("a Backroad Iron shelf has no dealer to ask", !r.ok && r.message === "That's a Backroad Iron shelf. Record the return here; there is no dealer to ask.", JSON.stringify(r));
  r = await admin({ action: "return.ask", order_id: idOf(5002), location_id: MSHOP, lines: [{ product_id: "kit", qty: 1 }] });
  check("an order that hasn't shipped can still be asked about once paid", r.ok === true && checksOf(5002).length === 1);
  db.fittings_return_checks = db.fittings_return_checks.filter((c) => c.order_id !== idOf(5002));

  // ---- The dealer: a worker sees it, a manager answers it.
  await sign(K, "kim@mccormick.example");
  t = await home(K);
  check("the dealer's Home lists the return to check", t.toUpperCase().startsWith("RETURNS TO CHECK") && t.includes("Order #5007") && t.includes("Reason given: Wrong size") && t.includes("1 × IK-2 Injector seal kit"), t);
  check("a worker is told a manager checks returns", t.includes("A manager checks returns. Set the parts aside for them.") && (await K.$(".dr-form")) === null);
  check("it says who does the refund", t.includes("Backroad Iron does the refund; you don't have to."));
  r = await post(K, "/api/dealer", { action: "return.decide", id: checksOf(5007)[0].id, result: [{ product_id: "kit", qty_back: 1, restock: true }] });
  check("a worker's answer is turned down by the server", r.status === 403 && r.body.message === "A manager has to check a return." && checksOf(5007)[0].status === "waiting", JSON.stringify(r));
  const D = await (await browser.createBrowserContext()).newPage();
  await D.setViewport({ width: 390, height: 844 }); D.on("pageerror", (e) => console.log("[pageerror]", e.message));
  await sign(D, "doc@mccormick.example");
  const before = onhand("kit", MSHOP);
  const qsel = `#dr-q-${checksOf(5007)[0].id}-kit`;
  check("a manager gets the form, with the asked number as the hint", (await D.$(qsel)) !== null && (await D.evaluate((s) => document.querySelector(s).placeholder, qsel)) === "1" && (await D.evaluate(() => document.querySelector(".dr-fit input").checked)) === true);
  let fit = await D.evaluate(() => ({ wide: document.documentElement.scrollWidth > window.innerWidth + 1, tap: Math.min(...[...document.querySelectorAll(".dr-form .btn, .dr-form input:not([type=checkbox]), .dr-fit")].map((b) => b.getBoundingClientRect().height)) }));
  check("the form fits a phone with 48px targets", !fit.wide && fit.tap >= 48, JSON.stringify(fit));
  await D.type(qsel, "5"); await clickText("Save this check", D); await sleep(500);
  check("more than were asked about is turned down", (await home(D)).includes("For Injector seal kit, enter how many came back: 0 to 1.") && checksOf(5007)[0].status === "waiting");
  await D.screenshot({ path: shotPath("return-check-phone"), fullPage: false });
  await D.evaluate((s) => { const el = document.querySelector(s); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, ""); el.dispatchEvent(new Event("input", { bubbles: true })); }, qsel);
  await D.type(`#dr-n-${checksOf(5007)[0].id}`, "Box opened, part is clean");
  await clickText("Save this check", D); await sleep(1200);
  t = await home(D);
  check("left blank, all of them came back: the check is saved", checksOf(5007)[0].status === "checked" && JSON.stringify(checksOf(5007)[0].result) === JSON.stringify([{ product_id: "kit", qty_back: 1, restock: true }]) && checksOf(5007)[0].decided_name === "Doc" && checksOf(5007)[0].dealer_note === "Box opened, part is clean", JSON.stringify(checksOf(5007)[0]));
  check("the page says Backroad Iron takes it from here", t.includes("Return on order #5007 checked. Backroad Iron takes it from here.") && !t.includes("Save this check"), t);
  check("the good part is back on the dealer's shelf count right away", onhand("kit", MSHOP) === before + 1, `${before} -> ${onhand("kit", MSHOP)}`);
  check("the check is on the activity record", db.fittings_dealer_events.some((e) => e.action === "return_checked" && e.user_name === "Doc" && e.order_id === idOf(5007) && e.detail.back === 1 && e.detail.asked === 1));
  r = await post(D, "/api/dealer", { action: "return.decide", id: checksOf(5007)[0].id, result: [{ product_id: "kit", qty_back: 1, restock: true }] });
  check("a check can't be answered twice", r.status === 400 && r.body.message === "Someone already checked that return." && onhand("kit", MSHOP) === before + 1, JSON.stringify(r));

  await S.goto("about:blank"); await S.goto(APP + "/admin#home", { waitUntil: "networkidle0" }); await sleep(1800);
  const tile = await S.evaluate(() => [...document.querySelectorAll(".home-tiles li, .home-tiles button, .home-tiles a")].map((x) => x.innerText.replace(/\s+/g, " ").trim()).find((x) => x.includes("checked by a dealer")) ?? "");
  check("the back office Home shows a return a dealer has checked", /1 Return checked by a dealer/i.test(tile) && tile.includes("Open the order to refund it."), tile);

  // ---- The back office uses the answer and does the refund.
  await openReturn(5007);
  t = await cardText(5007);
  check("the back office sees who checked and what came back", /Doc at McCormick Diesel checked on \w+ \d+: 1 of 1 Injector seal kit came back, good to sell again\. Note: Box opened, part is clean/.test(t) && t.includes("The parts good to sell are already back on McCormick Diesel's shelf, so this return won't put them back again."), t.slice(t.indexOf("Parts from"), t.indexOf("Parts from") + 420));
  r = await admin({ action: "order.return", order_id: idOf(5007), lines: [{ product_id: "kit", qty: 1 }], restock: true, refund_cents: 0, reason: "x" });
  check("a return recorded around the dealer's answer is stopped, so nothing is put back twice", !r.ok && r.message === "A dealer has checked these parts. Use the dealer's answer on the return panel, so the parts aren't put back twice." && returnCalls.length === 0, JSON.stringify(r));
  await pressIn(5007, "Use McCormick Diesel's answer");
  const filled = await inCard(5007, (a) => ({ qty: a.querySelector(".return-lines input").value, locked: a.querySelector(".return-lines input").disabled, restock: a.querySelector(".loc-ticks input").checked, restockOff: a.querySelector(".loc-ticks input").disabled, text: a.querySelector(".loc-ticks").innerText.replace(/\s+/g, " ") }));
  check("using the answer fills the numbers and switches restocking off", filled.qty === "1" && filled.locked && !filled.restock && filled.restockOff && filled.text.includes("(the dealer already did)") && (await cardText(5007)).includes("Using the dealer's answer: the numbers above are what came back."), JSON.stringify(filled));
  await setIn(5007, 'input[id^="ra-"]', "0");
  await pressIn(5007, "Record return");
  check("the return is recorded without restocking again, and the check is finished", returnCalls.length === 1 && returnCalls[0].p_restock === false && JSON.stringify(returnCalls[0].p_items) === JSON.stringify([{ product_id: "kit", qty: 1 }]) && checksOf(5007)[0].status === "done" && !!checksOf(5007)[0].closed_at && onhand("kit", MSHOP) === before + 1, JSON.stringify({ calls: returnCalls.length, s: checksOf(5007)[0].status }));

  // ---- Some came back, not fit to sell.
  r = await admin({ action: "return.ask", order_id: idOf(5010), location_id: MSHOP, lines: [{ product_id: "kit", qty: 2 }], reason: "Bought two, needed one" });
  check("two kits on another order are asked about", r.ok === true && checksOf(5010).length === 1);
  await sign(D, "doc@mccormick.example");
  const id10 = checksOf(5010)[0].id;
  await D.type(`#dr-q-${id10}-kit`, "1"); await D.evaluate(() => document.querySelector(".dr-fit input").click());
  await clickText("Save this check", D); await sleep(1200);
  check("one came back, not fit to sell: nothing goes on the shelf", JSON.stringify(checksOf(5010)[0].result) === JSON.stringify([{ product_id: "kit", qty_back: 1, restock: false }]) && onhand("kit", MSHOP) === before + 1);
  r = await admin({ action: "order.return", order_id: idOf(5010), lines: [{ product_id: "kit", qty: 2 }], restock: false, refund_cents: 0, check_id: id10 });
  check("the back office can't record more than the dealer said came back", !r.ok && r.message === "Record just the parts the dealer said came back, in the numbers the dealer gave.", JSON.stringify(r));
  r = await admin({ action: "order.return", order_id: idOf(5010), lines: [{ product_id: "kit", qty: 1 }], restock: true, refund_cents: 0, check_id: id10 });
  check("with the dealer's numbers it goes through, never restocking", r.ok === true && returnCalls.length === 2 && returnCalls[1].p_restock === false && checksOf(5010)[0].status === "done", JSON.stringify(r));
  await openReturn(5010);
  t = await cardText(5010);
  check("with that check finished, the other kit on the order can be asked about", t.includes("Ask McCormick Diesel to check them first") && !t.includes("Waiting on"));

  // ---- Nothing came back.
  await admin({ action: "return.ask", order_id: idOf(5011), location_id: MSHOP, lines: [{ product_id: "kit", qty: 1 }] });
  await sign(D, "doc@mccormick.example");
  await D.type(`#dr-q-${checksOf(5011)[0].id}-kit`, "0"); await clickText("Save this check", D); await sleep(1200);
  await openReturn(5011);
  t = await cardText(5011);
  check("when nothing came back the back office is told so", t.includes("0 of 1 Injector seal kit came back.") && !t.includes("Use McCormick Diesel's answer"), t.slice(t.indexOf("Parts from"), t.indexOf("Parts from") + 300));
  await pressIn(5011, "Finish: nothing came back");
  check("and finishes the check with no return recorded", checksOf(5011)[0].status === "done" && returnCalls.length === 2 && onhand("kit", MSHOP) === before + 1);

  // ---- Cancel an ask.
  await openReturn(5012);
  await setIn(5012, ".return-lines input", "1");
  await pressIn(5012, "Ask McCormick Diesel to check the parts");
  await pressIn(5012, "Cancel the ask");
  check("an ask nobody has answered can be cancelled", checksOf(5012)[0].status === "cancelled" && (await cardText(5012)).includes("Ask McCormick Diesel to check them first"));
  await sign(K, "kim@mccormick.example");
  check("a cancelled ask is gone from the dealer's Home", (await home(K)) === "");
  r = await admin({ action: "return.check.close", id: checksOf(5007)[0].id, cancel: true });
  check("an answered check can't be cancelled", !r.ok && r.message === "The dealer has already answered that one.");

  // ---- A customer brings a part back to the dealer: a worker starts it, a manager checks it.
  order(5014, { status: "shipped", paidHoursAgo: 34, items: [kit(2)], from: MSHOP });
  db.fittings_shipments.push({ order_id: idOf(5014), location_id: MSHOP, carrier: "UPS", tracking_number: "1ZRETURN", tracking_url: "", shipped_by: "Kim", shipped_at: NOW(), shippo_transaction_id: "" });
  await K.goto("about:blank"); await K.goto(APP + "/dealer#done", { waitUntil: "networkidle0" }); await sleep(1200);
  const cardK = (n) => K.evaluateHandle((n) => [...document.querySelectorAll(".po-card")].find((c) => c.querySelector("h2").innerText.includes(`#${n}`)), n);
  let h = await cardK(5014);
  check("a shipped order offers to start a return", await K.evaluate((c) => [...c.querySelectorAll("button")].some((b) => b.innerText.trim() === "A customer brought parts back"), h));
  await K.evaluate((c) => [...c.querySelectorAll("button")].find((b) => b.innerText.trim() === "A customer brought parts back").click(), h); await sleep(300);
  await K.evaluate((c) => [...c.querySelectorAll("button")].find((b) => b.innerText.trim() === "Start the return").click(), h); await sleep(400);
  check("it asks how many came back", (await K.evaluate((c) => c.innerText, h)).includes("Enter how many of each part came back."));
  await (await h.$(`#sr-${idOf(5014)}-kit`)).type("1"); await (await h.$(`#sr-why-${idOf(5014)}`)).type("Didn't fit");
  await K.evaluate((c) => [...c.querySelectorAll("button")].find((b) => b.innerText.trim() === "Start the return").click(), h); await sleep(1400);
  check("a worker starts the return", checksOf(5014).length === 1 && checksOf(5014)[0].status === "waiting" && checksOf(5014)[0].reason === "Brought back to McCormick Diesel (started by Kim): Didn't fit" && JSON.stringify(checksOf(5014)[0].lines) === JSON.stringify([{ product_id: "kit", name: "Injector seal kit", part_number: "IK-2", qty: 1 }]), JSON.stringify(checksOf(5014)[0] ?? {}));
  h = await cardK(5014);
  check("the order says a manager's check is next, and can't be started twice", (await K.evaluate((c) => c.innerText.replace(/\s+/g, " "), h)).includes("A return on this order is waiting for a manager's check, under Returns to check on Home.") && !(await K.evaluate((c) => [...c.querySelectorAll("button")].some((b) => b.innerText.trim() === "A customer brought parts back"), h)));
  check("it is on the record under the worker's name", db.fittings_dealer_events.some((e) => e.action === "return_started" && e.user_name === "Kim" && e.order_id === idOf(5014) && e.detail.parts === 1));
  r = await post(K, "/api/dealer", { action: "return.start", order_id: idOf(5014), location_id: MSHOP, lines: [{ product_id: "kit", qty: 1 }] });
  check("a second return on the same order waits for the first", r.status === 400 && r.body.message === "A return on this order is already being checked. Finish that one first.");
  r = await post(K, "/api/dealer", { action: "return.start", order_id: idOf(5013), location_id: MSHOP, lines: [{ product_id: "kit", qty: 5 }] });
  check("no more can come back than this dealer sent", r.status === 400 && /^Only \d of Injector seal kit came off your shelf/.test(r.body.message) || /didn't come off your shelf/.test(r.body.message), JSON.stringify(r));
  r = await post(K, "/api/dealer", { action: "return.start", order_id: idOf(5005), location_id: MAIN, lines: [{ product_id: "kit", qty: 1 }] });
  check("nor can a return be started at someone else's location", r.status === 403);
  await sign(D, "doc@mccormick.example");
  t = await home(D);
  check("the manager sees it under Returns to check, with where it began", t.includes("Order #5014") && t.includes("Brought back to McCormick Diesel (started by Kim): Didn't fit"), t.slice(0, 300));
  const kitBefore = onhand("kit", MSHOP);
  await clickText("Save this check", D); await sleep(1300);
  check("the manager's check puts the good part back on the shelf", checksOf(5014)[0].status === "checked" && onhand("kit", MSHOP) === kitBefore + 1);
  await openReturn(5014);
  t = await cardText(5014);
  check("the back office sees the dealer-started return, ready to refund", /Doc at McCormick Diesel checked on/.test(t) && t.includes("1 of 1 Injector seal kit came back, good to sell again.") && t.includes("Use McCormick Diesel's answer"), t.slice(t.indexOf("Parts from"), t.indexOf("Parts from") + 300));

  // ---- A plain return with no dealer check still works as it did.
  r = await admin({ action: "order.return", order_id: idOf(5013), lines: [{ product_id: "kit", qty: 1 }], restock: true, refund_cents: 0, reason: "No check" });
  check("a return with no dealer check still records and restocks as before", r.ok === true && returnCalls.length === 3 && returnCalls[2].p_restock === true);

  // ---- The record.
  await sign(D, "doc@mccormick.example");
  await D.setViewport({ width: 1000, height: 900 });
  await clickText("Show the last 60", D); await sleep(700);
  t = await text(D);
  check("Who did what lists the checked returns", t.includes("Doc checked a return on order #5007: 1 of 1 came back") && t.includes("Doc checked a return on order #5010: 1 of 2 came back") && t.includes("Doc checked a return on order #5011: 0 of 1 came back"), t.slice(t.toUpperCase().indexOf("WHO DID WHAT"), t.toUpperCase().indexOf("WHO DID WHAT") + 400));
} catch (e) { console.log("ERROR", e); failed++; }
finally {
  await browser.close();
  process.kill(-next.pid); supabase.close(); claude.close();
  console.log(failed ? `${failed} FAILED` : "ALL PASSED"); process.exit(failed ? 1 : 0);
}
