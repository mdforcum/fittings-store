// Browser test: a dealership owner manages the dealership's own logins.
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
// What supabase/add-dealer-owners.sql adds, mirrored for the fake database (the database's own rules are checked in its SQL test).
function applyOwners() {
  for (const u of db.fittings_dealer_users) u.is_owner = u.name === "Doc";
  const was = DEFAULTS.fittings_dealer_users;
  DEFAULTS.fittings_dealer_users = () => ({ id: crypto.randomUUID(), name: "", role: "worker", disabled: false, failed_logins: 0, locked_until: null, created_at: NOW(), last_login_at: null, ...(was ? was() : {}), is_owner: false });
  PKS.fittings_dealer_users = ["id"];
}
const person = (name) => db.fittings_dealer_users.find((u) => u.name === name);
const ev = (action) => db.fittings_dealer_events.filter((e) => e.action === action);
const freshQ = async (w = 1000, h = 950) => { const P = await (await browser.createBrowserContext()).newPage(); await P.setViewport({ width: w, height: h }); P.on("pageerror", (e) => console.log("[pageerror]", e.message)); return P; };
const sign = async (P, email, pw = "green-tractor-77") => { await P.goto("about:blank"); await P.goto(APP + "/dealer", { waitUntil: "networkidle0" }); await P.waitForSelector("#de"); await P.type("#de", email); await P.type("#dp", pw); await P.keyboard.press("Enter"); await sleep(1600); };
const reloadHome = async (P) => { await P.goto("about:blank"); await P.goto(APP + "/dealer#home", { waitUntil: "networkidle0" }); await sleep(900); };
const post = (P, body) => P.evaluate(async (b) => { const r = await fetch("/api/dealer", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) }); const j = await r.json(); return { status: r.status, message: j.message, raw: JSON.stringify(j) }; }, body);
const getStatus = (P) => P.evaluate(async () => (await fetch("/api/dealer", { cache: "no-store" })).status);
const teamText = (P) => P.evaluate(() => document.querySelector("#dh-team")?.closest("section")?.innerText.replace(/\s+/g, " ").trim() ?? "");
const rowsOf = (P) => P.evaluate(() => [...document.querySelectorAll(".dt-list li")].map((li) => `${li.querySelector(".dt-who").innerText.replace(/\s+/g, " ").trim()} [${[...li.querySelectorAll(".dt-acts button")].map((b) => b.innerText.trim()).join(",")}]`));
const inRowQ = async (P, name, label) => { await P.evaluate((n, l) => [...document.querySelectorAll(".dt-list li")].find((li) => li.querySelector(".dt-who b").innerText.trim() === n)?.querySelectorAll("button").forEach((b) => { if (b.innerText.trim() === l) b.click(); }), name, label); await sleep(1100); };
const roleOf = async (P, name, role) => { await P.evaluate((n, r) => { const s = [...document.querySelectorAll(".dt-list li")].find((li) => li.querySelector(".dt-who b").innerText.trim() === n).querySelector("select"); s.value = r; s.dispatchEvent(new Event("change", { bubbles: true })); }, name, role); await sleep(1100); };
const noteOf = (P) => P.evaluate(() => document.querySelector(".dt > .err, .dt > .ok")?.innerText.trim() ?? "");
const who = (P) => P.evaluate(() => document.querySelector(".po-who")?.innerText.replace(/\s+/g, " ").trim() ?? "");
const addPerson = async (P, email, name, pw, role) => { for (const [id, v] of [["dt-email", email], ["dt-name", name], ["dt-pw", pw]]) { await P.evaluate((id) => { const el = document.getElementById(id); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, ""); el.dispatchEvent(new Event("input", { bubbles: true })); }, id); await P.type(`#${id}`, v); } await P.select("#dt-role", role); await clickText("Add this person", P); await sleep(1300); };

try {
  // ---- Before the database change: nobody is an owner and the page is as it was.
  const D = await freshQ();
  await sign(D, "doc@mccormick.example");
  check("before the change there is no People section", (await teamText(D)) === "" && (await who(D)).startsWith("Signed in as Doc (manager)."), await who(D));
  let r = await post(D, { action: "team.add", email: "ann@mccormick.example", name: "Ann", password: "orange-baler-55", role: "worker" });
  check("and nobody can manage logins from the dealer page", r.status === 403 && r.message === "Only the dealership's owner can manage logins." && !person("Ann"), JSON.stringify(r).slice(0, 200));

  applyOwners();
  db.fittings_dealer_users.push({ id: crypto.randomUUID(), dealer_id: BRI, email: "zed@bri.example", name: "Zed", role: "manager", is_owner: true, password_hash: hashOf, disabled: false, failed_logins: 0, locked_until: null, created_at: NOW(), last_login_at: null });
  await reloadHome(D);
  check("the owner's header says owner", (await who(D)).startsWith("Signed in as Doc (owner)."), await who(D));
  let t = await teamText(D);
  check("the owner's Home has People and logins, with what each role means", t.toUpperCase().startsWith("PEOPLE AND LOGINS") && t.includes("An owner is a manager who can also manage these logins. The dealership always keeps at least one owner switched on."), t.slice(0, 300));
  let rows = await rowsOf(D);
  check("it lists the dealership's own people, and nobody else's", rows.length === 3 && rows[0].startsWith("Doc (you) doc@mccormick.example Owner · manager") && rows[1].startsWith("Kim kim@mccormick.example worker") && rows[2].startsWith("Lee lee@mccormick.example worker") && !t.includes("Zed"), rows.join(" | "));
  check("the owner can't turn off or reset their own login here", rows[0].endsWith("[Remove owner]") && rows[1].endsWith("[New password,Turn off]"), rows.join(" | "));
  const page = await D.evaluate(async () => await (await fetch("/api/dealer", { cache: "no-store" })).text());
  check("no password or PIN hash reaches the page", !page.includes("scrypt") && !page.includes("password_hash") && JSON.parse(page).data.team.length === 3);

  // ---- Add a person.
  await addPerson(D, "ann@mccormick.example", "Ann", "short", "worker");
  check("a short password is turned down", (await noteOf(D)) === "Use at least 10 characters." && !person("Ann"), await noteOf(D));
  await addPerson(D, "Ann@McCormick.example", "Ann", "orange-baler-55", "worker");
  check("the owner adds a worker", person("Ann")?.role === "worker" && person("Ann").email === "ann@mccormick.example" && person("Ann").dealer_id === MCD && person("Ann").is_owner === false && /^scrypt\$/.test(person("Ann").password_hash) && (await noteOf(D)).startsWith("Login added for Ann."), JSON.stringify(person("Ann") ?? {}).slice(0, 200));
  check("adding a person is on the record", ev("team_added").length === 1 && ev("team_added")[0].user_name === "Doc" && JSON.stringify(ev("team_added")[0].detail) === JSON.stringify({ whose: "Ann", role: "worker" }));
  const A = await freshQ(390, 844);
  await sign(A, "ann@mccormick.example", "orange-baler-55");
  check("the new person signs in as a worker, with no People section", (await who(A)).startsWith("Signed in as Ann (worker).") && (await teamText(A)) === "");
  r = await post(A, { action: "team.role", user_id: person("Ann").id, role: "manager" });
  check("a worker can't make herself a manager", r.status === 403 && person("Ann").role === "worker");

  // ---- Roles and owners.
  await roleOf(D, "Kim", "manager");
  check("the owner makes Kim a manager", person("Kim").role === "manager" && (await noteOf(D)) === "Kim is now a manager." && ev("team_role").at(-1).detail.whose === "Kim");
  const K = await freshQ();
  await sign(K, "kim@mccormick.example");
  r = await post(K, { action: "team.disable", user_id: person("Lee").id, disabled: true });
  check("a manager who isn't an owner can't manage logins", r.status === 403 && r.message === "Only the dealership's owner can manage logins." && (await teamText(K)) === "" && person("Lee").disabled === false);
  await inRowQ(D, "Doc", "Remove owner");
  check("the only owner can't have owner removed", (await noteOf(D)) === "This is the dealership's only owner. Make another manager an owner first." && person("Doc").is_owner === true, await noteOf(D));
  await roleOf(D, "Doc", "worker");
  check("nor be made a worker", (await noteOf(D)) === "An owner has to be a manager. Remove owner from them first." && person("Doc").role === "manager");
  r = await post(D, { action: "team.disable", user_id: person("Doc").id, disabled: true });
  check("nor turn off their own login", r.status === 400 && r.message === "You can't turn off your own login. Another owner can." && person("Doc").disabled === false);
  r = await post(D, { action: "team.owner", user_id: person("Lee").id, owner: true });
  check("a worker can't be made an owner", r.status === 400 && r.message === "Make Lee a manager first." && person("Lee").is_owner === false);
  await reloadHome(D);
  await inRowQ(D, "Kim", "Make an owner");
  check("the owner makes another manager an owner too", person("Kim").is_owner === true && (await noteOf(D)) === "Kim is now an owner too." && ev("team_owner").at(-1).detail.owner === true);
  await reloadHome(K);
  check("the new owner gets People and logins", (await who(K)).startsWith("Signed in as Kim (owner).") && (await teamText(K)).toUpperCase().startsWith("PEOPLE AND LOGINS"));
  r = await post(K, { action: "team.disable", user_id: person("Doc").id, disabled: true });
  check("with two owners, one can turn the other off", r.status === 200 && person("Doc").disabled === true);
  check("and the one turned off is signed out at once", (await getStatus(D)) === 401);
  r = await post(K, { action: "team.owner", user_id: person("Kim").id, owner: false });
  check("the owner left can't step down: she is the last one switched on", r.status === 400 && r.message === "This is the dealership's only owner. Make another manager an owner first." && person("Kim").is_owner === true, JSON.stringify(r).slice(0, 160));
  r = await post(K, { action: "team.disable", user_id: person("Doc").id, disabled: false });
  check("turning Doc back on doesn't bring his old session back", r.status === 200 && person("Doc").disabled === false && (await getStatus(D)) === 401);
  await sign(D, "doc@mccormick.example");
  check("he signs in again with his password and is still an owner", (await who(D)).startsWith("Signed in as Doc (owner).") && (await getStatus(D)) === 200);
  r = await post(D, { action: "team.owner", user_id: person("Kim").id, owner: false });
  check("owner can be removed from Kim while Doc is on", r.status === 200 && person("Kim").is_owner === false && person("Kim").role === "manager");

  // ---- Turn a login off and on; a new password.
  const L = await freshQ();
  await sign(L, "lee@mccormick.example");
  await reloadHome(D);
  await inRowQ(D, "Lee", "Turn off");
  check("the owner turns Lee's login off", person("Lee").disabled === true && (await noteOf(D)) === "Lee is signed out and can't sign in." && ev("team_off").at(-1).detail.whose === "Lee");
  check("Lee's open page stops working", (await getStatus(L)) === 401);
  await sign(L, "lee@mccormick.example");
  check("and Lee can't sign in", (await L.$(".po-tabs")) === null);
  check("the list shows the login as turned off", (await rowsOf(D)).some((x) => x.startsWith("Lee lee@mccormick.example worker · turned off") && x.endsWith("[New password,Turn on]")), (await rowsOf(D)).join(" | "));
  await inRowQ(D, "Lee", "Turn on");
  check("turning Lee back on doesn't revive the old session either", (await getStatus(L)) === 401);
  await sign(L, "lee@mccormick.example");
  check("turned back on, Lee signs in again", person("Lee").disabled === false && (await who(L)).startsWith("Signed in as Lee (worker).") && ev("team_on").at(-1).detail.whose === "Lee");
  await inRowQ(D, "Lee", "New password");
  await D.type(`#dt-pw-${person("Lee").id}`, "purple-planter-88"); await clickText("Save new password", D); await sleep(1300);
  check("the owner sets a new password for Lee", (await noteOf(D)).startsWith("New password set for Lee. It signs them out everywhere.") && ev("team_password").at(-1).detail.whose === "Lee" && !JSON.stringify(db.fittings_dealer_events).includes("purple-planter"));
  check("it signs Lee out everywhere", (await getStatus(L)) === 401);
  await sign(L, "lee@mccormick.example");
  check("the old password no longer works", (await L.$(".po-tabs")) === null);
  await sign(L, "lee@mccormick.example", "purple-planter-88");
  check("the new one does", (await who(L)).startsWith("Signed in as Lee (worker)."));
  r = await post(D, { action: "team.password", user_id: person("Doc").id, password: "yellow-swather-99" });
  check("an owner's own password isn't changed here", r.status === 400 && r.message === "To change your own password, ask another owner or Backroad Iron.");

  // ---- Anyone changes their own password.
  await reloadHome(L);
  await clickText("Change my password", L); await L.waitForSelector("#dh-pw-cur");
  await L.type("#dh-pw-cur", "not-the-password-1"); await L.type("#dh-pw-new", "silver-auger-12"); await clickText("Save new password", L); await sleep(1300);
  const pwNote = () => L.evaluate(() => document.querySelector("#dh-password").closest("section").querySelector(".err, .ok")?.innerText.trim() ?? "");
  check("a wrong current password changes nothing", (await pwNote()) === "That isn't your current password.", await pwNote());
  await L.evaluate(() => { const el = document.querySelector("#dh-pw-cur"); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, ""); el.dispatchEvent(new Event("input", { bubbles: true })); });
  await L.type("#dh-pw-cur", "purple-planter-88"); await clickText("Save new password", L); await sleep(1500);
  check("Lee changes his own password and stays signed in on this device", (await pwNote()).startsWith("Password changed. Other devices are signed out; this one stays signed in.") && (await getStatus(L)) === 200, await pwNote());
  check("it is on the record with no password in it", ev("password_changed").at(-1)?.user_name === "Lee" && !JSON.stringify(db.fittings_dealer_events).includes("silver-auger"));
  const L2 = await freshQ();
  await sign(L2, "lee@mccormick.example", "purple-planter-88");
  check("the old password no longer signs in", (await L2.$(".po-tabs")) === null);
  await sign(L2, "lee@mccormick.example", "silver-auger-12");
  check("the new one does", (await who(L2)).startsWith("Signed in as Lee (worker)."));

  // ---- Another dealership's people are out of reach.
  for (const [action, extra] of [["team.disable", { disabled: true }], ["team.role", { role: "worker" }], ["team.owner", { owner: false }], ["team.password", { password: "yellow-swather-99" }]]) {
    r = await post(D, { action, user_id: person("Zed").id, ...extra });
    check(`${action} can't touch another dealership's login`, r.status === 404 && r.message === "That person isn't on this dealership's list.", JSON.stringify(r).slice(0, 160));
  }
  check("Zed is untouched", person("Zed").disabled === false && person("Zed").role === "manager" && person("Zed").is_owner === true && person("Zed").password_hash === hashOf);

  // ---- The record, and a phone.
  await reloadHome(D);
  await clickText("Show the last 60", D); await sleep(800);
  t = await text(D);
  check("Who did what lists the changes in plain words", t.includes("Doc added a login for Ann (worker)") && t.includes("Doc made Kim a manager") && t.includes("Doc made Kim an owner") && t.includes("Doc turned Lee's login off") && t.includes("Doc turned Lee's login back on") && t.includes("Doc set a new password for Lee") && t.includes("Kim turned Doc's login off"), t.slice(t.toUpperCase().indexOf("WHO DID WHAT"), t.toUpperCase().indexOf("WHO DID WHAT") + 500));
  await D.setViewport({ width: 390, height: 844 }); await sleep(400);
  const fit = await D.evaluate(() => ({ wide: document.documentElement.scrollWidth > window.innerWidth + 1, tap: Math.min(...[...document.querySelectorAll(".dt .btn, .dt select, .dt input")].map((b) => b.getBoundingClientRect().height)) }));
  check("People and logins fits a phone with 48px targets", !fit.wide && fit.tap >= 48, JSON.stringify(fit));
  await D.evaluate(() => document.querySelector("#dh-team").scrollIntoView()); await D.screenshot({ path: shotPath("team-phone") });

  // ---- The back office sees and sets owners too.
  await S.goto(APP + "/admin", { waitUntil: "networkidle0" }); await S.type("#pw", "test-pass"); await S.keyboard.press("Enter"); await sleep(1600);
  const admin = (b) => S.evaluate(async (b) => { const r = await fetch("/api/admin", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) }); const j = await r.json(); return { ok: j.ok, message: j.message, result: j.result }; }, b);
  r = await admin({ action: "dealer_user.list", dealer_id: MCD });
  check("the back office sees who the owner is", r.result.owners === true && r.result.users.filter((u) => u.owner).map((u) => u.name).join(",") === "Doc" && !JSON.stringify(r.result).includes("scrypt"), JSON.stringify(r.result.users.map((u) => [u.name, u.owner])));
  r = await admin({ action: "dealer_user.owner", user_id: person("Lee").id, owner: true });
  check("the back office can't make a worker an owner", !r.ok && r.message === "Make them a manager first.");
  r = await admin({ action: "dealer_user.owner", user_id: person("Kim").id, owner: true });
  check("the back office can make a manager an owner", r.ok === true && person("Kim").is_owner === true);

  // ---- The dealer agreement and the staff notice (supabase/add-terms.sql).
  {
    const pg = async (email) => { const P = await (await browser.createBrowserContext()).newPage(); await P.setViewport({ width: 390, height: 900 }); await sign(P, email); await P.waitForSelector(".po-tabs, .po-terms"); await sleep(500); return P; };
    const txt = (P) => P.evaluate(() => document.body.innerText.replace(/\s+/g, " ").trim());
    r = await admin({ action: "terms.draft.save", kind: "dealer_agreement", title: "Dealer agreement", body: "x" });
    check("before it is switched on, the back office says so", !r.ok, JSON.stringify(r));
    // The fake database, as add-terms.sql writes it.
    Object.assign(PKS, { fittings_terms: ["id"], fittings_terms_accepted: ["id"], fittings_alerts: ["id"] });
    DEFAULTS.fittings_alerts = () => ({ id: Math.max(0, ...db.fittings_alerts.map((x) => x.id)) + 1, order_id: null, status: "queued", error: "", created_at: NOW(), sent_at: null });
    db.fittings_terms = []; db.fittings_terms_accepted = []; let tid = 0, aid = 0;
    DEFAULTS.fittings_terms = () => ({ id: ++tid, version: null, summary: "", written_by: "", created_at: NOW(), updated_at: NOW(), published_at: null, published_by: "" });
    rpcs.fittings_terms_publish = ({ p_kind, p_by_name, p_days = 30 }) => {
      const d = db.fittings_terms.find((t) => t.kind === p_kind && !t.published_at); if (!d) throw new Error("no draft"); if (!d.body.trim()) throw new Error("nothing written");
      if (!Number.isInteger(p_days) || p_days < 0 || p_days > 365) throw new Error("days out of range");
      const v = Math.max(0, ...db.fittings_terms.filter((t) => t.kind === p_kind && t.version).map((t) => t.version)) + 1;
      const at = new Date();
      Object.assign(d, { version: v, published_at: at.toISOString(), published_by: p_by_name, accept_by: p_kind === "dealer_agreement" ? new Date(at.getTime() + p_days * 86400000).toISOString() : null }); return v;
    };
    rpcs.fittings_terms_accept = ({ p_kind, p_version, p_user }) => {
      const t = db.fittings_terms.filter((x) => x.kind === p_kind && x.version).sort((a, b) => b.version - a.version)[0]; if (!t) throw new Error("nothing published");
      if (t.version !== p_version) throw new Error("newer version");
      const u = db.fittings_dealer_users.find((x) => x.id === p_user); if (!u || u.disabled) throw new Error("not a login");
      if (p_kind === "dealer_agreement" && !u.is_owner) throw new Error("owner only");
      const had = db.fittings_terms_accepted.find((a) => a.terms_id === t.id && a.user_id === p_user); if (had) return had.id;
      db.fittings_terms_accepted.push({ id: ++aid, terms_id: t.id, dealer_id: u.dealer_id, user_id: u.id, user_name: u.name, user_email: u.email, as_owner: p_kind === "dealer_agreement", accepted_at: NOW() });
      return aid;
    };
    // Earlier steps turned logins off and changed passwords: start these three from a known state.
    for (const n of ["Doc", "Kim", "Lee"]) Object.assign(person(n), { password_hash: hashOf, disabled: false, failed_logins: 0, locked_until: null });
    const O = await pg("doc@mccormick.example");
    check("with nothing published, the dealer page asks nothing", !(await txt(O)).includes("Please read"));
    r = await admin({ action: "terms.publish", kind: "dealer_agreement" });
    check("there is nothing to publish without a draft", !r.ok && r.message === "There is no draft to publish.");
    r = await admin({ action: "terms.draft.save", kind: "dealer_agreement", title: "Dealer agreement", body: "" });
    r = await admin({ action: "terms.publish", kind: "dealer_agreement" });
    check("an empty draft can be saved but not published", !r.ok && r.message === "Write the words before publishing." && db.fittings_terms.length === 1);
    await S.goto("about:blank"); await S.goto(APP + "/admin#terms", { waitUntil: "networkidle0" }); await sleep(900);
    let t = await txt(S);
    check("the back office Agreements page says the words are the attorney's and nothing is filled in", t.includes("AGREEMENTS") && t.includes("Write each version with your attorney's words; nothing is filled in for you.") && !/dealer agreement/i.test(t) && t.includes("A dealership's owner accepts them for the dealership.") && t.includes("The terms of service can be amended from time to time") && t.includes("Each person with a dealer login says they have read it."), t.slice(0, 600));
    await S.evaluate(() => { const ta = document.querySelector(".terms-kind textarea"); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(ta, "Attorney's words go here.\n\nSection 2."); ta.dispatchEvent(new Event("input", { bubbles: true })); });
    await S.evaluate(() => [...document.querySelector(".terms-kind").querySelectorAll("button")].find((b) => b.innerText.trim() === "Save the draft").click()); await sleep(900);
    check("the owner saves the draft from the page", db.fittings_terms[0].body === "Attorney's words go here.\n\nSection 2." && !db.fittings_terms[0].published_at && db.fittings_terms[0].written_by === "Owner");
    await S.evaluate(() => [...document.querySelector(".terms-kind").querySelectorAll("button")].find((b) => b.innerText.trim() === "Publish this as version 1").click()); await sleep(300);
    t = await txt(S);
    check("the first publish says every dealer is locked until an owner accepts, and asks for no days", t.includes("Once published, version 1 can never be changed or taken back. No dealership has accepted terms of service before, so every dealer's page locks until an owner of that dealership accepts them.") && t.includes("Has your attorney approved these exact words?") && !t.includes("Days dealers have to accept"), t.slice(t.indexOf("Once published"), t.indexOf("Once published") + 300));
    await S.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.innerText.trim() === "Yes, publish it").click()); await sleep(900);
    check("published as version 1", db.fittings_terms[0].version === 1 && !!db.fittings_terms[0].published_at && db.fittings_terms[0].published_by === "Owner");
    const mail1 = db.fittings_alerts.filter((x) => x.subject === "Backroad Iron terms of service: version 1");
    check("publishing sends each dealer an email, to its owners too, that the page stays locked until an owner accepts", mail1.some((x) => x.dealer_id === MCD && x.send_to === "doc@mccormick.example" && x.body.includes("The dealer page stays locked until an owner does.")) && mail1.some((x) => x.dealer_id === MCD && x.send_to === "kim@mccormick.example") && !mail1.some((x) => x.send_to === "lee@mccormick.example"), JSON.stringify(mail1.map((x) => [x.send_to, x.channel])));
    r = await admin({ action: "terms.draft.save", kind: "staff_notice", title: "Staff notice", body: "How we keep customer details." });
    r = await admin({ action: "terms.publish", kind: "staff_notice" });
    check("the staff notice is published too, and sends nothing", r.ok && db.fittings_terms.find((x) => x.kind === "staff_notice").version === 1 && db.fittings_terms.find((x) => x.kind === "staff_notice").accept_by === null && !db.fittings_alerts.some((x) => x.subject.includes("Staff notice")));

    // Never accepted: the dealer page does nothing until an owner accepts.
    await O.reload({ waitUntil: "networkidle0" }); await sleep(700);
    t = await txt(O);
    check("an owner sees only the terms of service, with the words as published, until they accept", t.includes("Before McCormick Diesel can use the dealer page, an owner needs to accept Backroad Iron's terms of service.") && t.includes("The dealer page opens once you accept.") && t.includes("Attorney's words go here. Section 2.") && t.includes("Your name, the version and the time are kept on the record.") && !t.includes("To pull") && !t.includes("Please read the staff notice"), t.slice(0, 600));
    const W = await pg("lee@mccormick.example");
    t = await txt(W);
    check("a worker is told to ask an owner, and sees nothing else", t.includes("Ask your owner to sign in and accept them") && t.includes("Only an owner of McCormick Diesel can accept them.") && !t.includes("To pull") && !t.includes("I accept these terms"), t.slice(0, 400));
    r = await post(W, { action: "map.load" });
    check("the server refuses a worker's work while the terms aren't accepted", r.status === 423 && r.message.startsWith("The dealer page opens once an owner"), JSON.stringify(r));
    r = await post(O, { action: "pos.customer.find", q: "Dale" });
    check("and an owner's too, until they accept", r.status === 423);
    r = await post(W, { action: "terms.accept", kind: "dealer_agreement", version: 1 });
    check("a worker can't accept for the dealership", r.status === 403 && r.message === "Only an owner of the dealership can accept the terms of service.");
    await O.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.innerText.trim() === "I accept these terms for McCormick Diesel").click()); await sleep(1200);
    const acc = db.fittings_terms_accepted.find((a) => a.as_owner);
    check("the owner's acceptance is kept with who, which version and when", !!acc && acc.user_name === "Doc" && acc.dealer_id === MCD && acc.terms_id === db.fittings_terms[0].id && ev("terms_accepted").at(-1)?.detail.kind === "dealer_agreement");
    t = await txt(O);
    check("once accepted, the dealer page opens and asks only about the staff notice", !t.includes("Backroad Iron's terms of service") && t.includes("To pull") && t.includes("Please read the staff notice"), t.slice(0, 400));
    r = await post(W, { action: "map.load" });
    check("and the worker's work goes through again", r.status !== 423, JSON.stringify(r).slice(0, 200));
    await W.reload({ waitUntil: "networkidle0" }); await sleep(700);
    check("a worker's page opens, asking only about the staff notice", (await txt(W)).includes("To pull") && (await txt(W)).includes("Please read the staff notice") && !(await txt(W)).includes("terms of service"));
    const K2 = await pg("kim@mccormick.example");
    check("another owner of the same dealership isn't asked again", !(await txt(K2)).includes("terms of service"));
    await W.evaluate(() => document.querySelector(".po-terms button").click()); await sleep(300);
    await W.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.innerText.trim() === "I have read this").click()); await sleep(1200);
    check("a worker says they read the notice, and isn't asked again", db.fittings_terms_accepted.some((a) => a.user_id === person("Lee").id && !a.as_owner) && !(await txt(W)).includes("Please read the staff notice"));

    // An amendment: time to accept, a popup and an email, then a lock once the date passes.
    r = await admin({ action: "terms.draft.save", kind: "dealer_agreement", title: "Terms of service", body: "New words.", summary: "Section 2 changed." });
    r = await admin({ action: "terms.publish", kind: "dealer_agreement", days: "400" });
    check("more than a year to accept is refused", !r.ok && r.message === "Pick from 0 to 365 days.");
    await S.goto("about:blank"); await S.goto(APP + "/admin#terms", { waitUntil: "networkidle0" }); await sleep(900);
    await S.evaluate(() => [...document.querySelector(".terms-kind").querySelectorAll("button")].find((b) => b.innerText.trim() === "Publish this as version 2").click()); await sleep(300);
    await S.evaluate(() => { const l = [...document.querySelectorAll(".terms-kind label")].find((x) => x.innerText.trim().startsWith("Days dealers have to accept")); const el = l.querySelector("input"); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, "14"); el.dispatchEvent(new Event("input", { bubbles: true })); });
    await sleep(200);
    t = await txt(S);
    check("an amendment asks how many days dealers get, and says what happens", t.includes("Every dealer gets a popup, an email and a text. Dealers who accepted an earlier version keep working for 14 days, then their page locks until an owner accepts."), t.slice(t.indexOf("Days dealers"), t.indexOf("Days dealers") + 400));
    await S.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.innerText.trim() === "Yes, publish it").click()); await sleep(1200);
    const v2 = db.fittings_terms.find((x) => x.kind === "dealer_agreement" && x.version === 2);
    check("version 2 is published with 14 days to accept", !!v2 && Math.abs(Date.parse(v2.accept_by) - Date.parse(v2.published_at) - 14 * 86400000) < 5000, JSON.stringify(v2));
    const mail2 = db.fittings_alerts.filter((x) => x.subject === "Backroad Iron terms of service: version 2" && x.dealer_id === MCD);
    check("dealers are emailed what changed and the date to accept by", mail2.some((x) => x.send_to === "doc@mccormick.example" && x.body.includes("What changed: Section 2 changed.") && x.body.includes("If they aren't accepted by then, the dealer page locks until an owner accepts them.")), JSON.stringify(mail2.map((x) => x.body)).slice(0, 400));
    r = await post(O, { action: "terms.accept", kind: "dealer_agreement", version: 1 });
    check("accepting an old version after a new one came out is refused", r.status === 409 && r.message.startsWith("A newer version came out while you were reading."));
    await O.goto("about:blank"); await O.goto(APP + "/dealer", { waitUntil: "networkidle0" }); await sleep(900);
    t = await txt(O);
    check("before the date, the owner gets a popup and the page keeps working", (await O.evaluate(() => !!document.querySelector("dialog[open]"))) && t.includes("Backroad Iron has updated its terms of service. Please read and accept them for McCormick Diesel by") && t.includes("What changed: Section 2 changed.") && t.includes("To pull"), t.slice(0, 500));
    await O.evaluate(() => [...document.querySelectorAll("dialog button")].find((b) => b.innerText.trim() === "Remind me later").click()); await sleep(300);
    check("the popup closes, and a notice stays above the tabs", !(await O.evaluate(() => !!document.querySelector("dialog[open]"))) && (await txt(O)).includes("Read them"));
    await O.reload({ waitUntil: "networkidle0" }); await sleep(800);
    check("the popup shows once a session", !(await O.evaluate(() => !!document.querySelector("dialog[open]"))));
    r = await post(W, { action: "map.load" });
    check("a worker's work still goes through before the date", r.status !== 423);
    await W.reload({ waitUntil: "networkidle0" }); await sleep(800);
    t = await txt(W);
    check("a worker is told an owner needs to accept by the date", t.includes("An owner of McCormick Diesel needs to accept them by") && !t.includes("Read and accept now"), t.slice(0, 400));
    // The date passes without an owner accepting.
    v2.accept_by = new Date(Date.now() - 60000).toISOString();
    r = await post(W, { action: "map.load" });
    check("once the date passes, the server refuses the dealer's work", r.status === 423);
    await O.reload({ waitUntil: "networkidle0" }); await sleep(800);
    t = await txt(O);
    check("and the owner's page is locked until they accept", t.includes("The date to accept the new terms of service") && t.includes("has passed, so the dealer page is locked until an owner of McCormick Diesel accepts them.") && !t.includes("To pull") && t.includes("What changed: Section 2 changed."), t.slice(0, 500));
    await S.goto("about:blank"); await S.goto(APP + "/admin#terms", { waitUntil: "networkidle0" }); await sleep(900);
    t = await txt(S);
    check("the back office shows where each dealer stands", t.includes("Where they stand") && t.includes("Version 1 accepted by Doc") && t.includes("Locked: the date to accept the newest has passed.") && /Who has read version 1.*McCormick Diesel 1 of \d/.test(t), t.slice(t.indexOf("Who has"), t.indexOf("Who has") + 500));
    await O.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.innerText.trim() === "I accept these terms for McCormick Diesel").click()); await sleep(1200);
    check("an owner accepts and the page opens again", (await txt(O)).includes("To pull") && db.fittings_terms_accepted.some((a) => a.terms_id === v2.id && a.as_owner));
    r = await admin({ action: "terms.draft.save", kind: "staff_notice", title: "Staff notice", body: "Draft two." });
    r = await admin({ action: "terms.draft.delete", kind: "staff_notice" });
    check("a draft can be thrown away; published versions stay", r.ok && db.fittings_terms.filter((x) => x.kind === "staff_notice").length === 1 && db.fittings_terms.filter((x) => x.kind === "dealer_agreement").length === 2);
    await O.close(); await W.close(); await K2.close();
  }
} catch (e) { console.log("ERROR", e); failed++; }
finally {
  await browser.close();
  process.kill(-next.pid); supabase.close(); claude.close();
  console.log(failed ? `${failed} FAILED` : "ALL PASSED"); process.exit(failed ? 1 : 0);
}
