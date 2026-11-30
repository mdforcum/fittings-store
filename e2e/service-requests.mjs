// Browser test: the Service page. First with requests switched on (SERVICE_REQUESTS=on; supabase/add-service-requests.sql): a person asks a shop for service, the shop writes it up as an estimate or passes on it, and Backroad Iron sees what happened. Then the same site the way it runs today, with requests off (supabase/add-service-shops.sql): a directory of shops with their contact details, and every way of sending a request refused.
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import http from "node:http";
import puppeteer from "puppeteer-core";
import { supabase, db, rpcs, PKS, log, files } from "./fake.mjs";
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
// Two copies of the site on the same stand-in database: one with requests taken through the site, one (the way it runs today) without.
const APP2 = "http://localhost:3101";
const next = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-p", "3100"], { cwd: ROOT, env: { ...ENV, SERVICE_REQUESTS: "on" }, stdio: ["ignore", "pipe", "pipe"], detached: true });
const next2 = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-p", "3101"], { cwd: ROOT, env: ENV, stdio: ["ignore", "pipe", "pipe"], detached: true });
next2.stderr.on("data", (d) => { if (!/at |^\s*$|claude-code-hint/.test(String(d))) process.stdout.write(`[next2 err] ${d}`); });
for (let i = 0; i < 60; i++) { try { const r = await fetch(APP2 + "/api/admin"); if (r.status) break; } catch {} await new Promise((r) => setTimeout(r, 500)); }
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

// ---- supabase/add-service-requests.sql, as the fake database. The database's own rules
// (kept as sent, the daily limit, test shops) are checked by supabase/test-service-requests.sql.
const STH = crypto.randomUUID(), SSHOP = crypto.randomUUID(), TST = crypto.randomUUID(), TSHOP = crypto.randomUUID();
// Straight-line miles from a person's ZIP code to each shop. A ZIP that isn't here has no distance.
const MILES = { "62565": { [MSHOP]: 14.2, [SSHOP]: 24.1, [TSHOP]: 0.5 }, "62401": { [MSHOP]: 33, [SSHOP]: 2, [TSHOP]: 20 } };
const requestsOn = () => {
  Object.assign(PKS, { fittings_service_shops: ["location_id"], fittings_service_requests: ["id"] });
  db.fittings_service_shops = []; db.fittings_service_requests = [];
  let rid = 0, aid = 100;
  PKS.fittings_alerts = ["id"];
  DEFAULTS.fittings_alerts = () => ({ id: ++aid, order_id: null, status: "queued", error: "", created_at: NOW(), sent_at: null });
  DEFAULTS.fittings_service_shops = () => ({ on_dealer_site: false, on_backroad: false, phone: "", email: "", works_on: "", truck: false, truck_miles: null, changed_by: "", updated_at: NOW() });
  DEFAULTS.fittings_service_requests = () => ({ id: ++rid, phone: "", email: "", machine_make: "", machine_model: "", machine_year: null, machine_hours: null, urgency: "soon", can_move: true, photos: [], miles: null, suggested: [], status: "new", order_id: null, customer_id: null, pass_why: "", handled_by: "", handled_at: null, created_at: NOW() });
  rpcs.fittings_service_shops_near = ({ p_zip, p_channel, p_dealer }) => db.fittings_service_shops
    .map((s) => ({ s, l: db.fittings_locations.find((l) => l.id === s.location_id) }))
    .filter(({ s, l }) => l && l.kind === "store" && l.active && !db.fittings_dealers.find((d) => d.id === l.dealer_id).is_test && (p_channel === "backroad" ? s.on_backroad : p_channel === "dealer" && !!p_dealer && l.dealer_id === p_dealer && s.on_dealer_site))
    .map(({ s, l }) => ({ location_id: l.id, dealer_id: l.dealer_id, dealer_name: db.fittings_dealers.find((d) => d.id === l.dealer_id).name, shop_name: l.name, city: l.city, state: l.state, phone: s.phone || l.phone || "", email: s.email, works_on: s.works_on, truck: s.truck, truck_miles: s.truck_miles, miles: MILES[p_zip]?.[l.id] ?? null }))
    .sort((a, b) => (a.miles ?? 1e9) - (b.miles ?? 1e9) || a.dealer_name.localeCompare(b.dealer_name));
};

import fs from "node:fs";
try {
  const openSv = async (P) => { await P.goto("about:blank"); await P.goto(APP + "/dealer#service", { waitUntil: "networkidle0" }); await sleep(900); };
  const sv = (P) => P.evaluate(() => document.querySelector(".sv")?.innerText.replace(/\s+/g, " ").trim() ?? document.body.innerText.replace(/\s+/g, " ").trim());
  const byLabel = async (P, label, v, scope = ".sv") => { await P.evaluate((label, scope) => { const l = [...document.querySelectorAll(`${scope} label`)].find((x) => x.innerText.trim().startsWith(label)); const el = l.querySelector("input, select, textarea"); el.focus(); if (el.select) el.select(); }, label, scope); if (v) await P.keyboard.type(v); else await P.keyboard.press("Backspace"); };
  const tick = (P, label, scope = ".sv") => P.evaluate((label, scope) => [...document.querySelectorAll(`${scope} label`)].find((x) => x.innerText.trim().startsWith(label)).querySelector("input").click(), label, scope);
  const rq = (P) => P.evaluate(() => document.querySelector("main")?.innerText.replace(/\s+/g, " ").trim() ?? "");
  const openAsk = async (P, q = "") => { await P.goto(APP + "/service" + q, { waitUntil: "networkidle0" }); await sleep(500); };
  const shopCards = (P) => P.evaluate(() => [...document.querySelectorAll(".rq-shop")].map((li) => li.innerText.replace(/\s+/g, " ").trim()));
  const pickShop = async (P, name) => { await P.evaluate((n) => [...document.querySelectorAll(".rq-shop")].find((li) => li.innerText.includes(n)).querySelector("button").click(), name); await sleep(400); };
  const requests = () => db.fittings_service_requests;
  const getCards = async () => { const r = await fetch("http://localhost:3101/service"); return ((await r.text()).match(/class="rq-shop"/g) ?? []).length; };
  // Sends the form the way the page does, straight to the server.
  const sendForm = (P, fields, photos = []) => P.evaluate(async (fields, photos) => {
    const f = new FormData();
    for (const [k, v] of Object.entries(fields)) f.set(k, v);
    photos.forEach((bytes, i) => f.append("photo", new Blob([Uint8Array.from(bytes)], { type: "image/jpeg" }), `p${i}.jpg`));
    const r = await fetch("/api/service-request", { method: "POST", body: f });
    return { status: r.status, body: await r.json() };
  }, fields, photos);
  const getShops = (P, q) => P.evaluate(async (q) => { const r = await fetch(`/api/service-request?${q}`); return { status: r.status, body: await r.json() }; }, q);
  const seg = (m, d) => [0xff, m, ((d.length + 2) >> 8) & 255, (d.length + 2) & 255, ...d];
  const chars = (s) => [...s].map((c) => c.charCodeAt(0));
  const gpsJpeg = [0xff, 0xd8, ...seg(0xe0, chars("JFIF\0")), ...seg(0xe1, chars("Exif\0\0GPSLatitude 39.59 N")), ...seg(0xdb, [0, 1, 2, 3]), 0xff, 0xda, 0, 2, 9, 8, 7, 0xff, 0xd9];
  let t, r, q, cards;

  posOn(); recordsOn(); serviceOn();
  const DALE = crypto.randomUUID();
  db.fittings_pos_customers.push({ ...DEFAULTS.fittings_pos_customers(), id: DALE, dealer_id: MCD, name: "Dale Farmer", company: "Farmer Farms", phone: "(217) 555-0177", on_account: true, terms_days: 30 }, { ...DEFAULTS.fittings_pos_customers(), id: crypto.randomUUID(), dealer_id: BRI, name: "Someone Else's Customer", phone: "217-555-0100" });
  db.fittings_pos_customer_machines.push({ ...DEFAULTS.fittings_pos_customer_machines(), dealer_id: MCD, customer_id: DALE, make: "Case IH", model: "7120", year: 1989, serial: "JJA0012345" });
  db.fittings_tax_rates.push({ id: 1, location_id: MSHOP, rate: 0.0725, effective_from: "2026-01-01", source: "test", entered_by: "test", created_at: NOW() });
  db.fittings_dealers.push({ id: STH, name: "South Shop", slug: "south-shop", ship_check: "off", count_hold_over: 5, created_at: NOW() }, { id: TST, name: "Test Shop (not real)", slug: "test-shop", is_test: true, ship_check: "off", count_hold_over: 5, created_at: NOW() });
  db.fittings_locations.push({ ...loc(SSHOP, "South shop", "STH", STH), city: "Effingham", zip: "62401" }, { ...loc(TSHOP, "Test counter", "TEST", TST), city: "Shelbyville", zip: "62565" });
  Object.assign(db.fittings_locations.find((l) => l.id === MSHOP), { phone: "217-555-0142" });
  Object.assign(db.fittings_dealers.find((d) => d.id === MCD), { alert_email: "service@mccormick.example", alert_phone: "" });

  await sign(S, "doc@mccormick.example");
  const K = await signIn("kim@mccormick.example", 390);
  const P = await (await browser.createBrowserContext()).newPage(); pages.push(P);
  await P.setViewport({ width: 390, height: 900 });
  P.on("pageerror", (e) => console.log("[public pageerror]", e.message));

  // ---- Before the database change: nothing breaks, and nobody is promised anything.
  await openAsk(P);
  t = await rq(P);
  check("before it is switched on, the public page says no shop takes requests and gives the support email", t.includes("GET A MACHINE FIXED") && t.includes("No shop is taking service requests here yet.") && t.includes("help@backroadiron.example"), t.slice(0, 300));
  check("the page stays out of search while nobody takes requests", await P.evaluate(() => document.querySelector('meta[name="robots"]')?.content.includes("noindex") ?? false));
  r = await getShops(P, "zip=62565");
  check("asking for shops before it is switched on is refused plainly", r.status === 503 && r.body.message === "Service requests aren't switched on yet.", JSON.stringify(r));
  await P.goto(APP + "/", { waitUntil: "networkidle0" });
  check("the store has no Service link yet", !(await P.evaluate(() => [...document.querySelectorAll("header nav a")].some((a) => a.innerText.trim() === "Service"))));
  await openSv(S);
  t = await sv(S);
  check("before it is switched on the Service tab has no Requests list", t.includes("In the shop (0)") && !t.includes("Requests ("), t.slice(0, 200));
  await clickText("Service settings", S); await sleep(300);
  check("and Service settings has no request switches", !(await sv(S)).includes("Take requests from people on Backroad Iron"));

  requestsOn();

  // ---- A manager switches the shop on. A worker can't.
  await openAsk(P);
  check("with the change in but no shop switched on, the page still says no shop takes requests", (await rq(P)).includes("No shop is taking service requests here yet."));
  await openSv(K);
  t = await sv(K);
  check("a worker sees the Requests list and is told a manager switches it on", t.includes("Requests (0)"));
  await clickText("Requests (0)", K); await sleep(300);
  check("an empty list says what to do next", (await sv(K)).includes("This shop isn't taking service requests yet. A manager switches them on under Service settings."), (await sv(K)).slice(-200));
  r = await post(K, { action: "service.shops.save", location_id: MSHOP, on_backroad: true });
  check("a worker can't switch service requests on", r.status === 403 && r.body.message === "That is a manager's call. Ask your manager." && db.fittings_service_shops.length === 0, JSON.stringify(r));
  await openSv(S); await clickText("Service settings", S); await sleep(400);
  t = await sv(S);
  check("the manager's settings explain service requests and that they cost the shop nothing", t.includes("They see the closest shops first and pick the one they want.") && t.includes("Backroad Iron does not charge your shop for these requests."), t.slice(-600));
  await tick(S, "Take requests from people on Backroad Iron");
  await byLabel(S, "What this shop works on", "Tractors, combines, diesel engines");
  await tick(S, "This shop has a service truck");
  await sleep(200);
  await byLabel(S, "How many miles the truck will go", "far");
  await clickText("Save service requests", S); await sleep(700);
  check("truck miles that aren't a number are refused in plain words", (await sv(S)).includes("Type how many miles the truck will go, like 40, or leave it blank.") && db.fittings_service_shops.length === 0);
  await byLabel(S, "How many miles the truck will go", "40");
  db.fittings_locations.find((l) => l.id === MSHOP).zip = "";
  await clickText("Save service requests", S); await sleep(700);
  check("a shop with no ZIP code can't be switched on, since people are shown how close it is", (await sv(S)).includes("This shop has no ZIP code on file") && db.fittings_service_shops.length === 0, (await sv(S)).slice(0, 300));
  db.fittings_locations.find((l) => l.id === MSHOP).zip = "61951";
  await clickText("Save service requests", S); await sleep(900);
  const mine = db.fittings_service_shops.find((s) => s.location_id === MSHOP);
  check("the manager switches the shop on, with what it works on and its truck", !!mine && mine.dealer_id === MCD && mine.on_backroad === true && mine.on_dealer_site === false && mine.works_on === "Tractors, combines, diesel engines" && mine.truck === true && mine.truck_miles === 40 && mine.changed_by === "Doc" && (await sv(S)).includes("McCormick shop is taking service requests. They show up under Requests."), JSON.stringify(mine));
  check("switching it on goes on the dealer's record", events("service_listing").length === 1 && events("service_listing")[0].detail.on_backroad === true);
  r = await post(S, { action: "service.shops.save", location_id: SSHOP, on_backroad: true });
  check("a dealer can't switch on another dealer's shop", r.status === 400 && !db.fittings_service_shops.some((s) => s.location_id === SSHOP), JSON.stringify(r.body));
  // South Shop takes requests too, with no truck. The test shop has every switch on and is still never offered.
  db.fittings_service_shops.push({ ...DEFAULTS.fittings_service_shops(), location_id: SSHOP, dealer_id: STH, on_backroad: true, on_dealer_site: true, email: "service@south.example" }, { ...DEFAULTS.fittings_service_shops(), location_id: TSHOP, dealer_id: TST, on_backroad: true, on_dealer_site: true, truck: true });

  // ---- The public page, on a phone: ZIP code, pick a shop, say what is wrong.
  await P.goto(APP + "/", { waitUntil: "networkidle0" });
  check("the store now has a Service link", await P.evaluate(() => [...document.querySelectorAll("header nav a")].find((a) => a.innerText.trim() === "Service")?.getAttribute("href") === "/service"));
  await openAsk(P);
  t = await rq(P);
  check("the page opens on one question: where are you", t.includes("We show you the closest shops, and you pick the one you want.") && t.includes("Your ZIP code, or the ZIP code where the machine is") && t.includes("Can the machine get to a shop?") && t.includes("Find shops near me"), t.slice(0, 400));
  check("the page can be found by search once a shop takes requests", !(await P.evaluate(() => document.querySelector('meta[name="robots"]')?.content.includes("noindex") ?? false)));
  await clickText("Find shops near me", P); await sleep(400);
  check("a missing ZIP code is asked for in plain words", (await rq(P)).includes("Type your 5-digit ZIP code."));
  await byLabel(P, "Your ZIP code", "62565", "main");
  await P.reload({ waitUntil: "networkidle0" }); await sleep(600);
  check("what was typed is still there after a reload", (await P.evaluate(() => document.querySelector(".rq-zip").value)) === "62565");
  await clickText("Find shops near me", P); await sleep(900);
  cards = await shopCards(P);
  check("the shops are listed closest first with the distance, and the nearest is marked", cards.length === 2 && cards[0].startsWith("McCormick Diesel Closest Sullivan, IL · About 14 miles away Works on: Tractors, combines, diesel engines Their service truck comes out this far") && cards[1].startsWith("South Shop Effingham, IL · About 24 miles away No service truck"), JSON.stringify(cards));
  check("a test shop is never offered, even with every switch on", !cards.some((c) => c.includes("Test Shop")) && (await rq(P)).includes("You choose. Nothing is sent until you fill in the next step."));
  await clickText("Change the ZIP code", P); await sleep(300);
  await byLabel(P, "Your ZIP code", "62401", "main");
  await tick(P, "No, it is stuck where it is", "main");
  await clickText("Find shops near me", P); await sleep(900);
  cards = await shopCards(P);
  check("for a machine that can't be moved, the shop whose truck comes out is first, and the nearest is still marked", cards.length === 2 && cards[0].startsWith("McCormick Diesel Sullivan, IL · About 33 miles away") && cards[0].includes("Their service truck comes out this far") && cards[1].startsWith("South Shop Closest Effingham, IL · About 2 miles away No service truck") && (await rq(P)).includes("Shops whose service truck comes out to you are listed first."), JSON.stringify(cards));
  r = await getShops(P, "zip=99999");
  check("a ZIP code with no known distance still lists the shops, with no miles made up", r.status === 200 && r.body.shops.length === 2 && r.body.shops.every((s) => s.miles === null && !s.closest), JSON.stringify(r.body).slice(0, 300));
  r = await getShops(P, "zip=625");
  check("a bad ZIP code is refused", r.status === 400 && r.body.message === "Type your 5-digit ZIP code.");

  await pickShop(P, "McCormick Diesel");
  t = await rq(P);
  check("picking a shop opens the form for that shop, and says who gets the details", t.includes("Tell McCormick Diesel what is wrong") && t.includes("your name, phone, email, ZIP code, photos and what you wrote go to McCormick Diesel, so they can answer you.") && t.includes("Backroad Iron, which runs this page, keeps a copy.") && t.includes("It is not sent to any other shop.") && t.includes("Send to McCormick Diesel"), t.slice(0, 300));
  await clickText("Send to McCormick Diesel", P); await sleep(400);
  check("an empty form is not sent, and says what is missing", (await rq(P)).includes("Tell the shop what is wrong, in your own words.") && requests().length === 0);
  await byLabel(P, "Make", "Case IH", "main"); await byLabel(P, "Model", "7120", "main"); await byLabel(P, "Year", "1989", "main"); await byLabel(P, "Hours on the meter", "6,120", "main");
  await byLabel(P, "What is wrong?", "Hydraulics slow when warm", "main");
  await tick(P, "It is down and work has stopped", "main");
  await clickText("Send to McCormick Diesel", P); await sleep(400);
  check("a name is asked for", (await rq(P)).includes("Type your name, so the shop knows who to ask for.") && requests().length === 0);
  await byLabel(P, "Your name", "Ann Farmer", "main");
  await clickText("Send to McCormick Diesel", P); await sleep(400);
  check("a way to reach the person is asked for", (await rq(P)).includes("Leave a phone number or an email, so the shop can answer you.") && requests().length === 0);
  await byLabel(P, "Phone", "217-555-0100", "main");
  const jpeg = await P.evaluate(() => { const c = document.createElement("canvas"); c.width = 320; c.height = 240; const g = c.getContext("2d"); g.fillStyle = "#b3121a"; g.fillRect(0, 0, 320, 240); return c.toDataURL("image/jpeg", 0.8); });
  const photoFile = shotPath("service-request-photo").replace(/\.png$/, ".jpg");
  fs.writeFileSync(photoFile, Buffer.from(jpeg.split(",")[1], "base64"));
  await (await P.$(".rq-file input")).uploadFile(photoFile); await sleep(1500);
  check("a photo added from the phone shows on the form before it is sent", (await P.evaluate(() => document.querySelectorAll(".rq-photos img").length)) === 1 && requests().length === 0);
  const fits = await P.evaluate(() => ({ wide: document.documentElement.scrollWidth <= document.documentElement.clientWidth, small: [...document.querySelectorAll("main .btn, main .field, main .rq-pick, main .rq-file")].filter((el) => el.getBoundingClientRect().height < 48).map((el) => el.innerText || el.getAttribute("class")), font: parseFloat(getComputedStyle(document.querySelector("main")).fontSize) }));
  check("the form fits a phone: nothing runs off the side, everything to tap is 48 pixels tall, and the words are 18 pixels", fits.wide && fits.small.length === 0 && fits.font >= 18, JSON.stringify(fits));
  await P.screenshot({ path: shotPath("service-request-form"), fullPage: true });
  await clickText("Send to McCormick Diesel", P); await waitText("Your request is sent", P); await sleep(300);
  q = requests()[0];
  t = await rq(P);
  check("the person is told which shop has it, their number, and how to follow up", t.includes("McCormick Diesel in Sullivan, IL has your request. Your request number is SR-00001.") && t.includes("You can also call the shop at 217-555-0142.") && t.includes("If you don't hear from the shop, email help@backroadiron.example and give us the request number."), t);
  check("the request is saved for the shop that was picked, as it was sent", !!q && q.dealer_id === MCD && q.location_id === MSHOP && q.via === "backroad" && q.name === "Ann Farmer" && q.phone === "217-555-0100" && q.email === "" && q.zip === "62401" && q.machine_make === "Case IH" && q.machine_model === "7120" && q.machine_year === 1989 && q.machine_hours === 6120 && q.problem === "Hydraulics slow when warm" && q.urgency === "down" && q.can_move === false && q.miles === 33, JSON.stringify(q));
  check("the shops the person was shown are kept with it, in order, with the words they were shown", q.suggested.length === 2 && q.suggested[0].location_id === MSHOP && q.suggested[1].location_id === SSHOP && q.suggested[1].miles === 2 && q.consent.includes("go to McCormick Diesel, so they can answer you") && q.consent.includes("not sent to any other shop"), JSON.stringify(q.suggested));
  check("the photo is kept in the private store, not the public one", q.photos.length === 1 && /^service-requests\/[0-9a-f-]{36}\/1\.jpg$/.test(q.photos[0]) && files.get(`fittings-private/${q.photos[0]}`)?.type === "image/jpeg" && ![...files.keys()].some((k) => k.startsWith("fittings-photos/service-requests")), JSON.stringify(q.photos));
  const alert = db.fittings_alerts.find((a) => a.subject.includes("SR-00001"));
  check("the shop is told a request came in, without the person's phone in the message", !!alert && alert.dealer_id === MCD && alert.send_to === "service@mccormick.example" && alert.subject === "New service request SR-00001: machine is down" && alert.body.includes("Ann Farmer is asking for service on 1989 Case IH 7120.") && alert.body.includes("/dealer#service") && !alert.body.includes("217-555"), JSON.stringify(alert));
  await openAsk(P);
  check("after it is sent, the form starts clean", (await P.evaluate(() => document.querySelector(".rq-zip").value)) === "");

  // ---- What the server refuses, whatever the page sends.
  const ok = { location_id: MSHOP, name: "Bo Baker", phone: "", email: "bo@example.com", zip: "62565", machine_make: "", machine_model: "", machine_year: "", machine_hours: "", problem: "Leaking seal", urgency: "routine", can_move: "yes", website: "" };
  r = await sendForm(P, { ...ok, location_id: TSHOP });
  check("a request can't be sent to a test shop", r.status === 409 && r.body.message === "That shop isn't taking requests right now. Pick another shop." && requests().length === 1, JSON.stringify(r));
  r = await sendForm(P, { ...ok, location_id: MAIN });
  check("or to a shop that never switched requests on", r.status === 409 && requests().length === 1);
  r = await sendForm(P, { ...ok, website: "http://spam.example" });
  check("a form filled in by a program is dropped", r.status === 400 && requests().length === 1);
  r = await sendForm(P, { ...ok, email: "bo@" });
  check("the server checks the form too", r.status === 400 && r.body.message === "That email doesn't look right. Check it." && requests().length === 1);
  r = await sendForm(P, ok, [gpsJpeg, gpsJpeg, gpsJpeg, gpsJpeg, gpsJpeg]);
  check("more than four photos are refused", r.status === 400 && r.body.message === "Send up to 4 photos." && requests().length === 1, JSON.stringify(r));
  r = await sendForm(P, ok, [[1, 2, 3]]);
  check("a file that isn't a photo is refused, and nothing is left behind", r.status === 400 && r.body.message.startsWith("One of the photos could not be read.") && requests().length === 1 && [...files.keys()].filter((k) => k.startsWith("fittings-private/service-requests")).length === 1, JSON.stringify(r));
  r = await sendForm(P, ok, [gpsJpeg]);
  const second = requests()[1];
  const stored = Buffer.from(files.get(`fittings-private/${second?.photos[0]}`)?.bytes ?? []).toString("latin1");
  check("where a photo was taken is removed before it is stored", r.status === 200 && r.body.number === "SR-00002" && second.photos.length === 1 && stored.includes("JFIF") && !stored.includes("GPS") && !stored.includes("Exif"), JSON.stringify(r.body));
  check("a request that can come in is kept that way, with the urgency it was given", second.can_move === true && second.urgency === "routine" && second.email === "bo@example.com" && second.miles === 14.2);
  // A request for South Shop: McCormick must never see it.
  r = await sendForm(P, { ...ok, location_id: SSHOP, name: "Cy South" });
  const theirs = requests()[2];
  check("a request for another dealer's shop goes to that dealer", r.status === 200 && theirs.dealer_id === STH && r.body.shop === "South Shop" && r.body.phone === "");

  // ---- The shop's side: the tab says something is waiting, and the request reads plainly.
  await S.goto("about:blank"); await S.goto(APP + "/dealer#home", { waitUntil: "networkidle0" }); await sleep(700);
  check("the dealer's Service tab and Home say two requests are waiting", (await S.evaluate(() => [...document.querySelectorAll(".po-tabs .tab")].map((b) => b.innerText.trim()).find((x) => x.startsWith("Service")))) === "Service (2)" && (await dtile(S, "Service requests to answer")) === "2");
  await openSv(K); await clickText("Requests (2)", K); await sleep(500);
  t = await sv(K);
  check("the request shows who asked, how to reach them, the machine and what is wrong", t.includes("SR-00001 · Ann Farmer") && t.includes("217-555-0100") && t.includes("1989 Case IH 7120 · 6120 hours") && t.includes("Machine is down · Can't be moved: needs someone to come out") && t.includes("ZIP code 62401 · About 33 miles away · Sent through Backroad Iron") && t.includes("Hydraulics slow when warm"), t.slice(0, 700));
  check("another dealer's request is not on the list", !t.includes("Cy South") && t.includes("SR-00002 · Bo Baker"));
  check("the person's photo shows, from a private link", (await K.evaluate(() => [...document.querySelectorAll(".svr-photos img")].map((i) => i.getAttribute("src")))).filter((u) => u.includes("/object/sign/fittings-private/service-requests/")).length === 2);
  check("a worker can write a request up but has no button to pass on it", t.includes("Write up an estimate") && !t.includes("Pass on it"));
  r = await post(K, { action: "service.request.pass", id: q.id, why: "Too busy" });
  check("a worker can't pass on a request", r.status === 403 && q.status === "new");
  r = await post(S, { action: "service.request.start", id: theirs.id }); const r2 = await post(S, { action: "service.request.pass", id: theirs.id, why: "Not ours" });
  check("another dealer's request can't be written up or passed on", r.status === 404 && r2.status === 404 && theirs.status === "new", JSON.stringify([r.body, r2.body]));

  // ---- Writing it up: the person goes in the shop's customers, and the estimate starts with what they wrote.
  const before = db.fittings_pos_customers.filter((c) => c.dealer_id === MCD).length;
  await K.evaluate(() => document.querySelector('button[aria-label="Write up SR-00001 as an estimate"]').click()); await sleep(400);
  check("someone not on the books is offered as a new customer", (await K.evaluate(() => { const s = document.querySelector(".svr-card select"); return s.options[s.selectedIndex].innerText.trim(); })) === "Add Ann Farmer as a new customer");
  await clickText("Write up the estimate", K); await sleep(1500);
  const job = db.fittings_service_orders.find((o) => o.dealer_id === MCD);
  const ann = db.fittings_pos_customers.find((c) => c.dealer_id === MCD && c.name === "Ann Farmer");
  check("the person is added to the shop's own customers, with nothing agreed to on their behalf", !!ann && db.fittings_pos_customers.filter((c) => c.dealer_id === MCD).length === before + 1 && ann.phone === "217-555-0100" && ann.zip === "62401" && !ann.ok_email && !ann.ok_text && !ann.ok_mail && !ann.ok_backroad, JSON.stringify(ann));
  check("the estimate starts with the machine, the hours and what they wrote", !!job && job.status === "estimate" && job.customer_id === ann.id && job.location_id === MSHOP && job.machine_make === "Case IH" && job.machine_model === "7120" && job.machine_year === 1989 && Number(job.hours_in) === 6120 && job.complaint === "Hydraulics slow when warm" && job.opened_by === "Kim", JSON.stringify(job));
  check("the shop's own note says where the job came from", job.note === "From service request SR-00001. Sent through Backroad Iron. Customer's ZIP code 62401, about 33 miles away. Machine is down. The machine can't be brought in: it needs someone to come out. 217-555-0100", job.note);
  check("the request is tied to its estimate and its customer", q.status === "started" && q.order_id === job.id && q.customer_id === ann.id && q.handled_by === "Kim");
  t = await sv(K);
  check("the job opens, ready for labor and parts", t.includes(`Work order MCD-W000${job.id}`) && t.includes("Estimate") && t.includes("The request is written up as an estimate. Call the customer, then add the labor and parts.") && t.includes("1989 Case IH 7120"), t.slice(0, 300));
  check("writing it up goes on the dealer's record", events("service_request_started").length === 1 && events("service_request_started")[0].detail.request === "SR-00001" && events("service_request_started")[0].user_name === "Kim" && events("service_opened").length === 1);
  r = await post(K, { action: "service.request.start", id: q.id });
  check("a request can't be answered twice", r.status === 409 && r.body.message === "Someone already answered this request." && db.fittings_service_orders.filter((o) => o.dealer_id === MCD).length === 1);

  // ---- Someone already on the books is matched by phone, and their machine isn't added twice.
  r = await sendForm(P, { ...ok, name: "Dale F", phone: "217 555 0177", email: "", machine_make: "case ih", machine_model: "7120", problem: "Won't start" });
  const third = requests()[3];
  await openSv(S);
  check("the manager's list counts what is still waiting", (await sv(S)).includes("Requests (2)"));
  await clickText("Requests (2)", S); await sleep(500);
  await S.evaluate((n) => document.querySelector(`button[aria-label="Write up ${n} as an estimate"]`).click(), `SR-0000${third.id}`); await sleep(400);
  check("a person with the same phone as a customer is matched to that customer", (await S.evaluate(() => { const s = document.querySelector(".svr-card select"); return s.options[s.selectedIndex].innerText.trim(); })) === "Dale Farmer (Farmer Farms): same phone or email");
  const machinesBefore = db.fittings_pos_customer_machines.filter((m) => m.customer_id === DALE).length;
  await clickText("Write up the estimate", S); await sleep(1500);
  const job2 = db.fittings_service_orders.find((o) => o.customer_id === DALE);
  check("the estimate goes to the customer already on the books, on the machine already on their record", !!job2 && third.status === "started" && third.customer_id === DALE && db.fittings_pos_customers.filter((c) => c.dealer_id === MCD).length === before + 1 && db.fittings_pos_customer_machines.filter((m) => m.customer_id === DALE).length === machinesBefore && job2.machine_id === db.fittings_pos_customer_machines.find((m) => m.customer_id === DALE).id, JSON.stringify(job2));

  // ---- Passing on one: a manager, with a reason.
  await openSv(S); await clickText("Requests (1)", S); await sleep(500);
  await S.evaluate(() => document.querySelector('button[aria-label="Pass on SR-00002"]').click()); await sleep(300);
  await clickText("Pass on this request", S); await sleep(600);
  check("passing on a request needs a reason", (await sv(S)).includes("Say why the shop is passing on this one, in a few words.") && second.status === "new");
  await byLabel(S, "Why is the shop passing on this one?", "We don't work on that make");
  await clickText("Pass on this request", S); await sleep(900);
  t = await sv(S);
  check("the request is passed on with the reason, and nothing is waiting", second.status === "passed" && second.pass_why === "We don't work on that make" && second.handled_by === "Doc" && t.includes("SR-00002 is passed on.") && t.includes("Requests (0)") && t.includes("No requests are waiting."), t.slice(0, 300));
  check("what was answered stays on the list for a while, with what happened", t.includes("Answered in the last two months (3)") && t.includes("Passed on by Doc: We don't work on that make") && t.includes("Written up by Kim"), t.slice(-500));
  check("passing goes on the dealer's record", events("service_request_passed").length === 1 && events("service_request_passed")[0].detail.why === "We don't work on that make");
  await S.evaluate(() => document.querySelector('button[aria-label="Open the job from SR-00001"]').click()); await sleep(900);
  check("an answered request opens its job", (await sv(S)).includes(`Work order MCD-W000${job.id}`));
  await S.goto("about:blank"); await S.goto(APP + "/dealer#home", { waitUntil: "networkidle0" }); await sleep(700);
  check("with nothing waiting, the Service tab has no number", (await S.evaluate(() => [...document.querySelectorAll(".po-tabs .tab")].map((b) => b.innerText.trim()).find((x) => x.startsWith("Service")))) === "Service");
  await clickText("Show the last 60", S); await sleep(700);
  t = await text(S);
  check("Who did what tells the story in plain words", t.includes("Doc set McCormick shop to take service requests on Backroad Iron") && t.includes("Kim wrote up service request SR-00001 from Ann Farmer as an estimate: 1989 Case IH 7120") && t.includes("Doc passed on service request SR-00002 from Bo Baker: We don't work on that make"), t.slice(t.indexOf("Doc passed"), t.indexOf("Doc passed") + 300));

  // ---- Practice requests are for test shops only.
  r = await post(S, { action: "service.request.practice" });
  check("a real shop can't send itself a practice request", r.status === 403 && r.body.message === "Practice requests are only for test shops." && requests().length === 4);
  db.fittings_dealers.find((d) => d.id === MCD).is_test = true;
  r = await post(S, { action: "service.request.practice" });
  const practice = requests()[4];
  check("a test shop can, and it lands in its own list", r.status === 200 && practice?.via === "practice" && practice.dealer_id === MCD && r.body.result.service.requests.list.some((x) => x.id === practice.id));
  r = await getShops(P, "zip=62565");
  check("while it is a test shop, the public is never offered it", r.status === 200 && r.body.shops.length === 1 && r.body.shops[0].dealer_name === "South Shop");
  db.fittings_dealers.find((d) => d.id === MCD).is_test = false;

  // ---- Backroad Iron's own staff see what happened, so a passed request can be followed up.
  await S.goto(APP + "/admin", { waitUntil: "networkidle0" });
  await S.type("#pw", "test-pass"); await S.keyboard.press("Enter"); await waitText("Inventory"); await sleep(500);
  await tab("Service requests"); await sleep(500);
  t = await text(S);
  check("the back office lists requests still waiting on a shop, and leaves practice ones out", /Waiting on the shop\s*1/.test(t) && /Shop passed on it\s*1/.test(t) && /Written up\s*2/.test(t), t.replace(/\s+/g, " ").slice(0, 500));
  check("with who asked and which shop they picked", t.includes("Cy South") && t.includes("Picked South Shop") && !t.includes("Practice Customer"));
  await clickHas("Shop passed on it"); await sleep(400);
  t = (await text(S)).replace(/\s+/g, " ");
  check("a passed request shows who to call and why the shop passed", t.includes("SR-00002 · Bo Baker") && t.includes("bo@example.com") && t.includes("Picked McCormick Diesel") && t.includes("Doc passed on it") && t.includes("We don't work on that make"), t.slice(0, 600));

  // ---- A dealer's own site offers only that dealer's shops that said yes there.
  await S.goto(APP + "/service?storefront=mccormick-diesel", { waitUntil: "networkidle0" }); await sleep(400);
  check("a dealer's own site has no request page until the dealer switches it on there", (await rq(S)).includes("No shop is taking service requests here yet."));
  mine.on_dealer_site = true;
  await S.goto(APP + "/service?storefront=mccormick-diesel", { waitUntil: "networkidle0" }); await sleep(400);
  await byLabel(S, "Your ZIP code", "62401", "main");
  await clickText("Find shops near me", S); await sleep(900);
  cards = await shopCards(S);
  check("on the dealer's own site only its own shop is offered", cards.length === 1 && cards[0].startsWith("McCormick Diesel Sullivan, IL · About 33 miles away") && (await rq(S)).includes("Our shops, closest to 62401 first."), JSON.stringify(cards));
  await pickShop(S, "McCormick Diesel");
  await byLabel(S, "What is wrong?", "Needs a tune-up", "main"); await byLabel(S, "Your name", "Eve Own", "main"); await byLabel(S, "Email", "eve@example.com", "main");
  await clickText("Send to McCormick Diesel", S); await waitText("Your request is sent"); await sleep(300);
  const own = requests()[requests().length - 1];
  check("a request from the dealer's own site says so", own.name === "Eve Own" && own.via === "dealer" && own.dealer_id === MCD && own.suggested.length === 1, JSON.stringify(own));

  // ---- The same site with requests switched off, the way it runs today: a directory, and nothing else.
  const before2 = requests().length;
  const D = await (await browser.createBrowserContext()).newPage(); pages.push(D);
  await D.setViewport({ width: 390, height: 900 });
  D.on("pageerror", (e) => console.log("[directory pageerror]", e.message));
  await D.goto(APP2 + "/service", { waitUntil: "networkidle0" }); await sleep(400);
  t = await rq(D);
  check("with requests off, the page is a directory and says who does what", t.includes("FIND A REPAIR SHOP") && t.includes("You call or email the shop yourself. Backroad Iron lists these shops; it does not take or pass along repair requests.") && !t.includes("Pick this shop") && !t.includes("Get a machine fixed"), t.slice(0, 300));
  cards = await shopCards(D);
  check("before a ZIP code is typed the shops are listed by name, each with how to reach it", cards.length === 2 && cards[0] === "McCormick Diesel Sullivan, IL Works on: Tractors, combines, diesel engines Has a service truck that goes up to 40 miles Call 217-555-0142" && cards[1] === "South Shop Effingham, IL Email the shop", JSON.stringify(cards));
  const links = await D.evaluate(() => [...document.querySelectorAll(".rq-reach a")].map((a) => a.getAttribute("href")));
  check("the phone can be tapped to call and the email to write", JSON.stringify(links) === JSON.stringify(["tel:+12175550142", "mailto:service@south.example"]), JSON.stringify(links));
  check("the directory asks for nothing about the person, and a test shop is not on it", (await D.evaluate(() => document.querySelectorAll("main textarea, main input[type=tel], main input[type=email], main input[type=file]").length)) === 0 && !t.includes("Test Shop") && (await D.evaluate(() => document.querySelector("main form").getAttribute("method"))) === "get");
  check("the directory can be found by search", !(await D.evaluate(() => document.querySelector('meta[name="robots"]')?.content.includes("noindex") ?? false)) && (await D.title()).startsWith("Find a repair shop"));
  await D.type("input[name=zip]", "62401");
  await D.evaluate(() => document.querySelector('input[name=move][value="0"]').click());
  await Promise.all([D.waitForNavigation({ waitUntil: "networkidle0" }), clickText("Show the closest shops first", D)]); await sleep(300);
  cards = await shopCards(D);
  t = await rq(D);
  check("with a ZIP code the shops are sorted by distance, trucks first for a machine that can't be moved", D.url().includes("zip=62401") && D.url().includes("move=0") && t.includes("Shops, closest to 62401 first") && t.includes("Shops whose service truck comes out to you are listed first.") && cards[0] === "McCormick Diesel Sullivan, IL · About 33 miles away Works on: Tractors, combines, diesel engines Their service truck comes out this far Call 217-555-0142" && cards[1] === "South Shop Closest Effingham, IL · About 2 miles away No service truck Email the shop", JSON.stringify(cards));
  check("what was typed stays in the box", (await D.evaluate(() => [document.querySelector("input[name=zip]").value, document.querySelector('input[name=move][value="0"]').checked])).join() === "62401,true");
  const fit2 = await D.evaluate(() => ({ wide: document.documentElement.scrollWidth <= document.documentElement.clientWidth, small: [...document.querySelectorAll("main .btn, main .field, main .rq-pick")].filter((el) => el.getBoundingClientRect().height < 48).map((el) => el.innerText || el.getAttribute("class")), font: parseFloat(getComputedStyle(document.querySelector("main")).fontSize) }));
  check("the directory fits a phone: nothing runs off the side, everything to tap is 48 pixels tall, and the words are 18 pixels", fit2.wide && fit2.small.length === 0 && fit2.font >= 18, JSON.stringify(fit2));
  await D.screenshot({ path: shotPath("service-directory"), fullPage: true });
  await D.goto(APP2 + "/service?zip=farm", { waitUntil: "networkidle0" });
  check("a ZIP code that isn't one is said plainly, and the shops still show", (await rq(D)).includes("Type your 5-digit ZIP code.") && (await shopCards(D)).length === 2);
  r = await sendForm(D, ok); const r3 = await getShops(D, "zip=62565");
  check("with requests off the site takes no request, whatever is sent to it", r.status === 503 && r.body.message === "Requests aren't taken through this site. Call or email the shop yourself." && r3.status === 503 && requests().length === before2, JSON.stringify([r, r3]));
  await D.goto(APP2 + "/", { waitUntil: "networkidle0" });
  check("the store links to the directory", await D.evaluate(() => [...document.querySelectorAll("header nav a")].find((a) => a.innerText.trim() === "Service")?.getAttribute("href") === "/service"));

  // The dealer's side with requests off: no inbox, and the switches only list the shop.
  await S.goto("about:blank"); await S.goto(APP2 + "/dealer#home", { waitUntil: "networkidle0" }); await sleep(700);
  check("requests that were waiting aren't counted or shown while requests are off", requests().some((x) => x.dealer_id === MCD && x.status === "new") && (await S.evaluate(() => [...document.querySelectorAll(".po-tabs .tab")].map((b) => b.innerText.trim()).find((x) => x.startsWith("Service")))) === "Service" && (await dtile(S, "Service requests to answer")) === "");
  await S.goto("about:blank"); await S.goto(APP2 + "/dealer#service", { waitUntil: "networkidle0" }); await sleep(900);
  t = await sv(S);
  check("the Service tab has no Requests list", t.includes("In the shop (") && !t.includes("Requests ("), t.slice(0, 200));
  await clickText("Service settings", S); await sleep(400);
  t = await sv(S);
  check("the settings are about being listed, not about taking requests", t.includes("Service page listing") && t.includes("List this shop on Backroad Iron") && t.includes("List this shop on your own website") && t.includes("They call or email you themselves.") && t.includes("Backroad Iron does not charge your shop to be listed.") && !t.includes("Take requests"), t.slice(-700));
  await byLabel(S, "Phone for service", "217-555-0199"); await byLabel(S, "Email for service", "service@mccormick");
  await clickText("Save the listing", S); await sleep(700);
  check("an email that isn't one is refused", (await sv(S)).includes("That email doesn't look right. Check it.") && mine.phone === "");
  await byLabel(S, "Email for service", "shop@mccormick.example");
  await clickText("Save the listing", S); await sleep(900);
  check("the shop's own phone and email for service are saved", mine.phone === "217-555-0199" && mine.email === "shop@mccormick.example" && mine.on_backroad === true && (await sv(S)).includes("McCormick shop is listed on the Service page."), JSON.stringify(mine));
  check("and the record says the shop was listed", events("service_listing").at(-1).detail.requests === false);
  await D.goto(APP2 + "/service", { waitUntil: "networkidle0" });
  cards = await shopCards(D);
  check("the directory shows the new phone and email at once", cards[0].endsWith("Call 217-555-0199 Email the shop") && (await D.evaluate(() => [...document.querySelectorAll(".rq-reach a")].map((a) => a.getAttribute("href")).slice(0, 2).join())) === "tel:+12175550199,mailto:shop@mccormick.example", JSON.stringify(cards));
  db.fittings_locations.find((l) => l.id === MSHOP).phone = "";
  r = await post(S, { action: "service.shops.save", location_id: MSHOP, on_backroad: true, on_dealer_site: true, phone: "", email: "", works_on: mine.works_on, truck: true, truck_miles: "40" });
  check("a shop can't be listed with no way to reach it", r.status === 409 && r.body.message === "Add a phone number or an email for the shop, so people can reach it." && mine.phone === "217-555-0199", JSON.stringify(r.body));
  r = await post(S, { action: "service.shops.save", location_id: MSHOP, on_backroad: false, on_dealer_site: false, phone: "", email: "", works_on: "", truck: false });
  check("switched off, it comes off the directory", r.status === 200 && mine.on_backroad === false && (await getCards()) === 1);
  db.fittings_locations.find((l) => l.id === MSHOP).phone = "217-555-0142";
  const waitingOne = requests().find((x) => x.dealer_id === MCD && x.status === "new");
  r = await post(S, { action: "service.request.practice" }); const r4 = await post(S, { action: "service.request.start", id: waitingOne.id }); const r5 = await post(S, { action: "service.request.pass", id: waitingOne.id, why: "Requests are off" });
  check("no request can be made or answered from the dealer's side either", [r, r4, r5].every((x) => x.status === 503 && x.body.message === "Requests aren't taken through this site. Call or email the shop yourself.") && waitingOne.status === "new" && requests().length === before2, JSON.stringify([r.status, r4.status, r5.status]));
  await S.goto(APP2 + "/admin#dealers", { waitUntil: "networkidle0" }); await sleep(700);
  check("the back office has no Service requests page while requests are off", (await S.evaluate(() => [...document.querySelectorAll(".nav-sub button")].map((b) => b.innerText.trim()).join("|"))) === "Dealers and locations|Dealer pay|Agreements");

  // ---- The address service.<something> opens straight on this page.
  const hop = (host) => new Promise((resolve) => { const req = http.request({ host: "127.0.0.1", port: 3100, path: "/", method: "GET", headers: { Host: host } }, (res) => { res.resume(); resolve({ status: res.statusCode, to: res.headers.location ?? "" }); }); req.end(); });
  r = await hop("service.backroadiron.example"); const plain = await hop("shop.backroadiron.example");
  check("an address that starts with service. opens on the request page, and other addresses don't", [307, 308, 302].includes(r.status) && r.to.endsWith("/service") && plain.status === 200, JSON.stringify([r, plain]));
} catch (e) { console.log("ERROR", e); failed++; }
finally {
  await browser.close();
  process.kill(-next.pid); process.kill(-next2.pid); supabase.close(); claude.close();
  console.log(failed ? `${failed} FAILED` : "ALL PASSED"); process.exit(failed ? 1 : 0);
}
