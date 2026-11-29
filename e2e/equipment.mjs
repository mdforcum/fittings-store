// Browser test: a dealer's equipment inventory (supabase/add-equipment.sql): adding units, photos, hold, sold, where each unit shows, and the public equipment pages.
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

// ---- supabase/add-equipment.sql, as the fake database. The database's own rules
// (the record of changes, one serial number per lot) are checked by supabase/test-equipment.sql.
const DALE = crypto.randomUUID(), OTHER_UNIT = crypto.randomUUID();
const equipmentOn = () => {
  PKS.fittings_equipment = ["id"]; PKS.fittings_equipment_events = ["id"]; PKS.fittings_pos_customers = ["id"]; PKS.fittings_pos_customer_machines = ["id"];
  DEFAULTS.fittings_equipment = () => ({ id: crypto.randomUUID(), location_id: null, stock_number: "", make: "", year: null, serial: "", hours: null, condition: "used", price_cents: null, description: "", photos: [], status: "in_stock", held_for: "", show_dealer_site: false, show_backroad: false, sold_to: null, sold_on: null, sold_price_cents: null, removed_why: "", changed_by: "", created_at: NOW(), updated_at: NOW() });
  db.fittings_equipment = [{ ...DEFAULTS.fittings_equipment(), id: OTHER_UNIT, dealer_id: BRI, model: "Backroad's own loader", serial: "BRI-1" }];
  db.fittings_equipment_events = [];
  db.fittings_pos_customers = [{ id: DALE, dealer_id: MCD, name: "Dale Farmer", company: "Farmer Farms" }];
  db.fittings_pos_customer_machines = [];
  const unit = (a) => { const u = db.fittings_equipment.find((x) => x.id === a.p_id && x.dealer_id === a.p_dealer); if (!u) throw new Error("not your unit"); return u; };
  rpcs.fittings_equipment_sell = (a) => {
    const u = unit(a);
    if (!["in_stock", "on_hold"].includes(u.status)) throw new Error("this unit is not for sale");
    if (a.p_customer && !db.fittings_pos_customers.some((c) => c.id === a.p_customer && c.dealer_id === a.p_dealer)) throw new Error("not your customer");
    Object.assign(u, { status: "sold", held_for: "", sold_to: a.p_customer, sold_on: a.p_on, sold_price_cents: a.p_price_cents, changed_by: a.p_by, updated_at: NOW() });
    if (a.p_customer) {
      const m = db.fittings_pos_customer_machines.find((x) => x.equipment_id === u.id && x.customer_id === a.p_customer);
      if (m) m.active = true; else db.fittings_pos_customer_machines.push({ id: crypto.randomUUID(), dealer_id: a.p_dealer, customer_id: a.p_customer, make: u.make, model: u.model, year: u.year, serial: u.serial, hours: u.hours, note: "Bought here", equipment_id: u.id, active: true });
    }
    return { id: u.id };
  };
  rpcs.fittings_equipment_unsell = (a) => {
    const u = unit(a);
    if (u.status !== "sold") throw new Error("this unit is not marked sold");
    Object.assign(u, { status: "in_stock", sold_to: null, sold_on: null, sold_price_cents: null, changed_by: a.p_by, updated_at: NOW() });
    for (const m of db.fittings_pos_customer_machines) if (m.equipment_id === u.id) m.active = false;
    return { id: u.id };
  };
  rpcs.fittings_equipment_listed = (a) => db.fittings_equipment
    .filter((u) => ["in_stock", "on_hold"].includes(u.status) && !db.fittings_dealers.find((d) => d.id === u.dealer_id)?.is_test)
    .filter((u) => (a.p_channel === "dealer" ? a.p_dealer && u.dealer_id === a.p_dealer && u.show_dealer_site : a.p_channel === "backroad" && u.show_backroad && (!a.p_dealer || u.dealer_id === a.p_dealer)))
    .map((u) => { const l = db.fittings_locations.find((x) => x.dealer_id === u.dealer_id); return { id: u.id, dealer_id: u.dealer_id, dealer_name: db.fittings_dealers.find((d) => d.id === u.dealer_id).name, city: l?.city ?? "", state: l?.state ?? "", stock_number: u.stock_number, make: u.make, model: u.model, year: u.year, hours: u.hours, condition: u.condition, price_cents: u.price_cents, description: u.description, photos: u.photos, status: u.status, updated_at: u.updated_at }; });
};

try {
  const openEq = async (P) => { await P.goto("about:blank"); await P.goto(APP + "/dealer#equipment", { waitUntil: "networkidle0" }); await sleep(900); };
  const eq = (P) => P.evaluate(() => document.querySelector(".eq")?.innerText.replace(/\s+/g, " ").trim() ?? document.body.innerText.replace(/\s+/g, " ").trim());
  const byLabel = async (P, label, v) => { await P.evaluate((label) => { const l = [...document.querySelectorAll(".eq label")].find((x) => x.innerText.trim().startsWith(label)); const el = l.querySelector("input, select, textarea"); el.focus(); if (el.select) el.select(); }, label); if (v) await P.keyboard.type(v); else await P.keyboard.press("Backspace"); };
  const pick = (P, label, value) => P.evaluate((label, value) => { const l = [...document.querySelectorAll(".eq label")].find((x) => x.innerText.trim().startsWith(label)); const el = l.querySelector("select"); const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set; set.call(el, value); el.dispatchEvent(new Event("change", { bubbles: true })); }, label, value);
  const toggle = (P, label) => P.evaluate((label) => [...document.querySelectorAll(".eq .pos-check")].find((x) => x.innerText.trim() === label).querySelector("input").click(), label);
  const mine = () => db.fittings_equipment.filter((u) => u.dealer_id === MCD);
  const page = async (path, host) => { const r = await fetch(APP + path, host ? { headers: { "x-forwarded-host": host } } : {}); return { status: r.status, html: await r.text() }; };
  const HOST = "parts.mccormickdiesel.example";
  db.fittings_storefronts[0].live = true;
  db.fittings_storefronts[0].email = "parts@mccormickdiesel.example";
  db.fittings_settings[0].email = "store@backroadiron.example";
  let t, r, u, fit;

  await sign(S, "doc@mccormick.example");
  const K = await signIn("kim@mccormick.example", 390);

  // ---- Before the database change: the tab is there and says so plainly.
  check("both a manager and a worker have an Equipment tab", (await tabs(S)).includes("Equipment") && (await tabs(K)).includes("Equipment"), await tabs(K));
  await openEq(K);
  check("before it is switched on the tab says so and gives the support email", (await eq(K)).includes("Equipment isn't switched on for this shop yet") && (await eq(K)).includes("Email store@backroadiron.example"), (await eq(K)).slice(0, 200));
  r = await page("/equipment");
  check("the public equipment page works before then, with nothing listed", r.status === 200 && r.html.includes("No equipment is listed right now"), String(r.status));

  equipmentOn();

  // ---- A worker adds a unit.
  await openEq(K);
  t = await eq(K);
  check("an empty lot says what to do next, and that nothing is public yet", t.includes("On the lot (0)") && t.includes("No units on the lot yet") && t.includes("Nothing shows to the public until you turn it on"), t.slice(0, 300));
  check("another dealer's unit is not on the list", !t.includes("Backroad's own loader"));
  await clickText("Add a unit", K); await sleep(300);
  t = await eq(K);
  check("a worker's form has no price box and says who sets it", !t.includes("Asking price in dollars") && t.includes("A manager sets the asking price"), t.slice(0, 400));
  await clickText("Add this unit", K); await sleep(500);
  check("a unit with no model is refused in plain words", (await eq(K)).includes("Type the model. A make and year help too.") && mine().length === 0);
  await byLabel(K, "Make", "Case IH"); await byLabel(K, "Model", "7120"); await byLabel(K, "Year", "89");
  await clickText("Add this unit", K); await sleep(500);
  check("a two-digit year is refused in plain words", (await eq(K)).includes("Type the year as four numbers") && mine().length === 0);
  await byLabel(K, "Year", "1989"); await byLabel(K, "Serial number", "jja0012345"); await byLabel(K, "Hours", "6,120.5"); await byLabel(K, "Your stock number", "U-100"); await byLabel(K, "Description", "New rear tires.");
  await clickText("Add this unit", K); await sleep(900);
  u = mine()[0];
  check("the unit is saved to this dealer, under the worker's name", mine().length === 1 && u.dealer_id === MCD && u.make === "Case IH" && u.model === "7120" && u.year === 1989 && u.serial === "JJA0012345" && Number(u.hours) === 6120.5 && u.stock_number === "U-100" && u.changed_by === "Kim", JSON.stringify(u));
  check("a new unit has no price and shows nowhere", u.price_cents === null && u.show_dealer_site === false && u.show_backroad === false && u.status === "in_stock");
  t = await eq(K);
  check("after adding, the unit opens and says what to do next", t.includes("Unit added. Add photos next, then choose where it shows.") && t.includes("1989 Case IH 7120") && t.includes("Call for price") && t.includes("6,120.5 hours") && t.includes("JJA0012345"), t.slice(0, 400));
  check("adding goes on the dealer's record", events("equip_added").length === 1 && events("equip_added")[0].user_name === "Kim" && events("equip_added")[0].detail.unit === "1989 Case IH 7120");
  check("a worker is told a manager chooses where it shows, with no switches", t.includes("Not shown to the public. A manager chooses where a unit shows.") && (await K.evaluate(() => document.querySelectorAll(".eq .pos-check").length)) === 0);
  check("a worker has no Mark sold or Remove buttons", !t.includes("Mark sold") && !t.includes("Remove from equipment") && t.includes("Put on hold"));

  // ---- What a worker can't do, even by asking the server directly.
  r = await post(K, { action: "equip.show", id: u.id, show_dealer_site: true, show_backroad: true });
  check("a worker can't switch a unit on for the public", r.status === 403 && r.body.message === "That is a manager's call. Ask your manager." && !u.show_dealer_site && !u.show_backroad, JSON.stringify(r));
  r = await post(K, { action: "equip.sell", id: u.id, customer_id: DALE, price: "100", sold_on: "2026-11-20" });
  const r2 = await post(K, { action: "equip.remove", id: u.id, why: "x" });
  check("a worker can't mark a unit sold or remove it", r.status === 403 && r2.status === 403 && u.status === "in_stock");
  r = await post(K, { action: "equip.save", id: u.id, unit: { make: "Case IH", model: "7120", year: "1989", serial: "JJA0012345", hours: "6125", condition: "used", description: "New rear tires.", stock_number: "U-100", location_id: "", price: "1", show_dealer_site: true, show_backroad: true } });
  check("a worker's save changes the details but never the price or the switches", r.status === 200 && Number(u.hours) === 6125 && u.price_cents === null && !u.show_dealer_site && !u.show_backroad, JSON.stringify([u.hours, u.price_cents]));
  r = await post(K, { action: "equip.hold", id: OTHER_UNIT, held_for: "me" });
  check("another dealer's unit can't be touched", r.status === 404 && db.fittings_equipment.find((x) => x.id === OTHER_UNIT).status === "in_stock", JSON.stringify(r));

  // ---- Photos.
  const jpegPath = await K.evaluate(() => { const c = document.createElement("canvas"); c.width = 320; c.height = 240; const g = c.getContext("2d"); g.fillStyle = "#b3121a"; g.fillRect(0, 0, 320, 240); return c.toDataURL("image/jpeg", 0.8); });
  const fs = await import("node:fs");
  const photoFile = shotPath("equipment-test-photo").replace(/\.png$/, ".jpg");
  fs.writeFileSync(photoFile, Buffer.from(jpegPath.split(",")[1], "base64"));
  const input = await K.$('.eq input[type="file"]');
  await input.uploadFile(photoFile); await sleep(1800);
  t = await eq(K);
  check("a photo added from the phone is saved on the unit", u.photos.length === 1 && u.photos[0].startsWith(`equipment/${MCD}/${u.id}/`) && u.photos[0].endsWith(".jpg") && t.includes("1 photo added.") && t.includes("Photos (1 of 12)"), JSON.stringify(u.photos) + t.slice(0, 200));
  check("the stored photo is a JPEG", files.get(`fittings-photos/${u.photos[0]}`)?.type === "image/jpeg" && files.get(`fittings-photos/${u.photos[0]}`).bytes[0] === 0xff);
  // A photo that still carries where it was taken: sent straight to the server, as an older phone or another app might.
  r = await K.evaluate(async (id) => {
    const seg = (m, body) => [0xff, m, ((body.length + 2) >> 8) & 0xff, (body.length + 2) & 0xff, ...body];
    const a = (s) => [...s].map((c) => c.charCodeAt(0));
    const bytes = Uint8Array.from([0xff, 0xd8, ...seg(0xe0, a("JFIF\0")), ...seg(0xe1, a("Exif\0\0GPSLatitude 39.59 N")), ...seg(0xdb, [0, 1, 2, 3]), 0xff, 0xda, 0, 2, 9, 8, 7, 0xff, 0xd9]);
    const res = await fetch(`/api/dealer/equipment-photo?id=${id}`, { method: "POST", headers: { "Content-Type": "image/jpeg" }, body: bytes });
    return { status: res.status, body: await res.json() };
  }, u.id);
  const stored = Buffer.from(files.get(`fittings-photos/${u.photos[1]}`)?.bytes ?? []).toString("latin1");
  check("where a photo was taken is removed before it is stored", r.status === 200 && u.photos.length === 2 && stored.includes("JFIF") && !stored.includes("GPS") && !stored.includes("Exif"), JSON.stringify(r.body).slice(0, 200));
  r = await K.evaluate(async (id) => { const res = await fetch(`/api/dealer/equipment-photo?id=${id}`, { method: "POST", headers: { "Content-Type": "image/png" }, body: new Uint8Array([1, 2, 3]) }); return { status: res.status, body: await res.json() }; }, u.id);
  const r3 = await K.evaluate(async (id) => { const res = await fetch(`/api/dealer/equipment-photo?id=${id}`, { method: "POST", headers: { "Content-Type": "image/jpeg" }, body: new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff]) }); return { status: res.status, body: await res.json() }; }, u.id);
  const r4 = await K.evaluate(async (id) => { const res = await fetch(`/api/dealer/equipment-photo?id=${id}`, { method: "POST", headers: { "Content-Type": "image/jpeg" }, body: new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 2, 1, 0xff, 0xd9]) }); return { status: res.status, body: await res.json() }; }, OTHER_UNIT);
  check("a file that isn't a readable JPEG is refused, and so is another dealer's unit", r.status === 400 && r.body.message === "Use a JPG photo." && r3.status === 400 && r3.body.message === "That photo could not be read. Try another one." && r4.status === 404 && u.photos.length === 2, JSON.stringify([r, r3, r4]));
  await openEq(K); await clickText("Open", K); await sleep(500);
  const second = u.photos[1];
  await clickText("Make main", K); await sleep(800);
  check("any photo can be made the main one", u.photos[0] === second && (await eq(K)).includes("That is the main photo now."), JSON.stringify(u.photos));
  const gone = u.photos[1];
  await K.evaluate(() => [...document.querySelectorAll(".eq-photo-acts button")].filter((b) => b.innerText.trim() === "Remove")[1].click()); await sleep(800);
  check("a removed photo is deleted, not just hidden", u.photos.length === 1 && !files.has(`fittings-photos/${gone}`) && files.has(`fittings-photos/${u.photos[0]}`) && (await eq(K)).includes("Photo removed."), JSON.stringify(u.photos));
  await K.screenshot({ path: shotPath("equipment-unit-phone"), fullPage: true });

  // ---- On hold, and off again.
  await clickText("Put on hold", K); await sleep(300);
  await clickText("Put it on hold", K); await sleep(600);
  check("a hold needs to say who it is for", (await eq(K)).includes("Say who it is held for, so the next person knows.") && u.status === "in_stock");
  await byLabel(K, "Who is it held for", "Dale, until Friday");
  await clickText("Put it on hold", K); await sleep(800);
  t = await eq(K);
  check("a worker can put a unit on hold", u.status === "on_hold" && u.held_for === "Dale, until Friday" && t.includes("It is on hold.") && t.includes("On hold for Dale, until Friday") && events("equip_hold").length === 1, t.slice(0, 300));
  await clickText("Take off hold", K); await sleep(800);
  check("and take it off hold", u.status === "in_stock" && (await eq(K)).includes("It is off hold and back in stock.") && events("equip_release").length === 1);
  fit = await K.evaluate(() => ({ wide: document.documentElement.scrollWidth > window.innerWidth + 1, small: [...document.querySelectorAll(".eq button, .eq input:not([type=checkbox]), .eq select")].filter((e) => e.offsetParent && e.getBoundingClientRect().height < 47.5).map((e) => (e.innerText || e.type || e.tagName).trim()), size: parseFloat(getComputedStyle(document.querySelector(".eq")).fontSize) }));
  check("the unit screen fits a phone, with big targets and 18px text", !fit.wide && fit.small.length === 0 && fit.size >= 18, JSON.stringify(fit));

  // ---- The manager sets the price and says where it shows.
  await openEq(S);
  t = await eq(S);
  check("the manager's list shows the unit, its price state and that it is not public", t.includes("On the lot (1)") && t.includes("1989 Case IH 7120") && t.includes("Stock no. U-100") && t.includes("Call for price") && t.includes("Not shown to the public"), t.slice(0, 400));
  await clickText("Open", S); await sleep(500);
  await clickText("Change the details", S); await sleep(300);
  await byLabel(S, "Asking price in dollars", "forty");
  await clickText("Save changes", S); await sleep(600);
  check("a price that isn't a number is refused in plain words", (await eq(S)).includes("Type the asking price in dollars, like 42500") && u.price_cents === null);
  await byLabel(S, "Asking price in dollars", "42,500");
  await clickText("Save changes", S); await sleep(900);
  t = await eq(S);
  check("the manager sets the asking price", u.price_cents === 4250000 && u.changed_by === "Doc" && t.includes("Saved.") && t.includes("$42,500"), String(u.price_cents));
  check("a price change goes on the dealer's record with both prices", events("equip_price").length === 1 && events("equip_price")[0].detail.was === null && events("equip_price")[0].detail.now === 4250000);
  r = await page("/equipment", HOST); const h0 = await page("/equipment");
  check("with both switches off the unit is on neither public page", !r.html.includes("7120") && !h0.html.includes("7120"));

  await toggle(S, "Show on our own site"); await sleep(900);
  check("switching on the dealer's own site saves at once and says so", u.show_dealer_site === true && u.show_backroad === false && (await eq(S)).includes("It now shows on your own site."), JSON.stringify([u.show_dealer_site, u.show_backroad]));
  r = await page("/equipment", HOST); const h1 = await page("/equipment");
  check("it is then on the dealer's site and not on Backroad Iron", r.status === 200 && r.html.includes("1989 Case IH 7120") && r.html.includes("$42,500") && !h1.html.includes("7120"), String(r.status));
  check("the public page never carries the serial number", !r.html.includes("JJA0012345") && !r.html.toLowerCase().includes("serial"));
  await toggle(S, "Show on our own site"); await sleep(700); await toggle(S, "Show on Backroad Iron"); await sleep(900);
  r = await page("/equipment", HOST); const h2 = await page("/equipment");
  check("Backroad Iron only: on Backroad Iron with the dealer's name and town, not on the dealer's site", u.show_backroad && !u.show_dealer_site && !r.html.includes("7120") && h2.html.includes("1989 Case IH 7120") && h2.html.includes("McCormick Diesel") && h2.html.includes("Sullivan, IL"), JSON.stringify([u.show_dealer_site, u.show_backroad]));
  await toggle(S, "Show on our own site"); await sleep(900);
  r = await page("/equipment", HOST); const h3 = await page("/equipment");
  check("both switches on: it is on both", r.html.includes("7120") && h3.html.includes("7120") && (await eq(S)).includes("It now shows on your own site."));
  check("each change of where it shows goes on the dealer's record", events("equip_shown").length === 4 && events("equip_shown")[3].detail.dealer_site === true && events("equip_shown")[3].detail.backroad === true, String(events("equip_shown").length));

  // ---- The unit's own public page.
  r = await page(`/equipment/${u.id}`, HOST);
  check("the unit has its own page on the dealer's site, with a way to ask about it", r.status === 200 && r.html.includes("<h1>1989 Case IH 7120</h1>") && r.html.includes("$42,500") && r.html.includes("6,125 hours") && r.html.includes("New rear tires.") && r.html.includes("mailto:parts@mccormickdiesel.example?subject=1989%20Case%20IH%207120%20(stock%20no.%20U-100)") && r.html.includes("Email about this unit"), String(r.status));
  check("and never its serial number or who it was held for", !r.html.includes("JJA0012345") && !r.html.includes("Dale"));
  r = await page(`/equipment/${u.id}`);
  check("on Backroad Iron the page says who offers it and sends questions to Backroad Iron", r.status === 200 && r.html.includes("Offered by") && r.html.includes("McCormick Diesel") && r.html.includes("mailto:store@backroadiron.example?subject=1989%20Case%20IH%207120%20(stock%20no.%20U-100)%20at%20McCormick%20Diesel"), String(r.status));
  r = await page(`/equipment/${OTHER_UNIT}`); const nf = await page(`/equipment/${u.id}`, "parts.someoneelse.example");
  check("a unit that isn't listed has no page", r.status === 404, String(r.status));
  r = await page("/"); const hd = await page("/", HOST);
  check("each store's front page links to its equipment once something is listed", r.html.includes('href="/equipment"') && hd.html.includes('href="/equipment"'));
  r = await page("/sitemap.xml");
  check("listed units are in the sitemap", r.html.includes("/equipment</loc>") && r.html.includes(`/equipment/${u.id}</loc>`), r.html.slice(0, 200));
  const E = await browser.newPage(); await E.setViewport({ width: 390, height: 844 });
  await E.goto(APP + `/equipment/${u.id}`, { waitUntil: "networkidle0" });
  fit = await E.evaluate(() => ({ wide: document.documentElement.scrollWidth > window.innerWidth + 1, btn: document.querySelector(".part-info > .btn").getBoundingClientRect().height, size: parseFloat(getComputedStyle(document.querySelector(".eqp")).fontSize), alt: document.querySelector(".part-photos img")?.alt }));
  check("the public unit page fits a phone, with readable text and a described photo", !fit.wide && fit.btn >= 48 && fit.size >= 18 && fit.alt === "1989 Case IH 7120, photo 1 of 1", JSON.stringify(fit));
  await E.screenshot({ path: shotPath("equipment-public-phone"), fullPage: true });
  await E.goto(APP + "/equipment", { waitUntil: "networkidle0" });
  fit = await E.evaluate(() => ({ wide: document.documentElement.scrollWidth > window.innerWidth + 1, cards: document.querySelectorAll(".eqp-card").length }));
  check("the public list fits a phone", !fit.wide && fit.cards === 1, JSON.stringify(fit));
  await E.close();

  // ---- On hold still shows, marked; a test shop never shows.
  await post(S, { action: "equip.hold", id: u.id, held_for: "Dale" });
  r = await page(`/equipment/${u.id}`);
  check("a unit on hold still shows, marked on hold, without saying who for", r.status === 200 && r.html.includes("On hold") && !r.html.includes("Dale"));
  await post(S, { action: "equip.release", id: u.id });
  db.fittings_dealers.find((d) => d.id === MCD).is_test = true;
  r = await page("/equipment"); const tp = await page(`/equipment/${u.id}`);
  check("a test shop's units are never public", !r.html.includes("7120") && tp.status === 404);
  db.fittings_dealers.find((d) => d.id === MCD).is_test = false;

  // ---- Sold.
  await openEq(S); await clickText("Open", S); await sleep(500);
  await clickText("Mark sold", S); await sleep(300);
  t = await eq(S);
  check("marking sold offers the dealer's customers and says what it does and doesn't do", t.includes("Dale Farmer (Farmer Farms)") && t.includes("Not on our customer list") && t.includes("A sold unit stops showing to the public right away") && t.includes("it does not take a payment or make an invoice"), t.slice(-500));
  await pick(S, "Who bought it", DALE); await byLabel(S, "What it sold for", "39000");
  await S.evaluate(() => { const l = [...document.querySelectorAll(".eq label")].find((x) => x.innerText.trim().startsWith("The day it sold")); const el = l.querySelector("input"); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, "2026-11-20"); el.dispatchEvent(new Event("input", { bubbles: true })); });
  await clickText("Mark it sold", S); await sleep(1000);
  t = await eq(S);
  check("the manager marks it sold to a customer", u.status === "sold" && u.sold_to === DALE && u.sold_price_cents === 3900000 && u.sold_on === "2026-11-20" && t.includes("Marked sold.") && t.includes("Sold Nov 20, 2026 to Dale Farmer for $39,000"), JSON.stringify([u.status, u.sold_on, u.sold_price_cents]) + t.slice(0, 300));
  check("the machine goes on the buyer's record", db.fittings_pos_customer_machines.length === 1 && db.fittings_pos_customer_machines[0].customer_id === DALE && db.fittings_pos_customer_machines[0].serial === "JJA0012345" && db.fittings_pos_customer_machines[0].equipment_id === u.id);
  check("a sold unit's details and photos can't be changed", !t.includes("Change the details") && !t.includes("Add photos") && !t.includes("Mark sold") && t.includes("Not shown: it is sold"));
  r = await page("/equipment", HOST); const hs = await page(`/equipment/${u.id}`);
  check("a sold unit leaves both public pages at once", !r.html.includes("7120") && hs.status === 404);
  check("the sale goes on the dealer's record", events("equip_sold").length === 1 && events("equip_sold")[0].detail.customer === "Dale Farmer" && events("equip_sold")[0].detail.price_cents === 3900000);
  await clickText("Back to all equipment", S); await sleep(400);
  t = await eq(S);
  check("the list moves it from the lot to sold", t.includes("On the lot (0)") && t.includes("Sold (1)"), t.slice(0, 200));
  await clickText("Sold (1)", S); await sleep(300); await clickText("Open", S); await sleep(400);
  await clickText("The sale fell through: put it back in stock", S); await sleep(900);
  check("a sale that fell through goes back in stock, off the buyer's record", u.status === "in_stock" && u.sold_to === null && db.fittings_pos_customer_machines[0].active === false && (await eq(S)).includes("It is back in stock.") && events("equip_unsold").length === 1);
  r = await page("/equipment");
  check("and shows again where the dealer had it shown", r.html.includes("7120"));

  // ---- Removed, and put back.
  await clickText("Remove from equipment", S); await sleep(300);
  await clickText("Remove it", S); await sleep(600);
  check("removing needs a reason", (await eq(S)).includes("Say why it is being removed") && u.status === "in_stock");
  await byLabel(S, "Why is it being removed?", "Traded to another dealer");
  await clickText("Remove it", S); await sleep(900);
  t = await eq(S);
  check("a removed unit is kept on the record with its reason", u.status === "removed" && u.removed_why === "Traded to another dealer" && t.includes("Removed. It is kept on the record.") && t.includes("Removed: Traded to another dealer") && db.fittings_equipment.some((x) => x.id === u.id), t.slice(0, 300));
  r = await page("/equipment");
  check("and is not public", !r.html.includes("7120"));
  await clickText("Put it back in stock", S); await sleep(900);
  check("the manager can put it back", u.status === "in_stock" && events("equip_removed").length === 1 && events("equip_restored").length === 1);

  // ---- History, and the dealer's own record in plain words.
  db.fittings_equipment_events.push({ id: 1, equipment_id: u.id, dealer_id: MCD, kind: "added", detail: {}, by_name: "Kim", created_at: NOW() }, { id: 2, equipment_id: u.id, dealer_id: MCD, kind: "price", detail: { was: null, now: 4250000 }, by_name: "Doc", created_at: NOW() }, { id: 3, equipment_id: OTHER_UNIT, dealer_id: BRI, kind: "added", detail: {}, by_name: "Someone else", created_at: NOW() });
  await clickText("Show this unit's history", S); await sleep(700);
  t = await eq(S);
  check("a unit's history reads in plain words, newest first, and only its own", t.includes("Doc changed the asking price from call for price to $42,500") && t.includes("Kim added it") && t.indexOf("Doc changed the asking price") < t.indexOf("Kim added it") && !t.includes("Someone else"), t.slice(-300));
  await S.goto("about:blank"); await S.goto(APP + "/dealer#home", { waitUntil: "networkidle0" }); await sleep(600);
  await clickText("Show the last 60", S); await sleep(700);
  t = await text(S);
  check("Who did what tells the equipment story in plain words", t.includes("Kim added a unit to equipment: 1989 Case IH 7120 (U-100)") && t.includes("Doc changed the asking price of 1989 Case IH 7120 from call for price to $42,500") && t.includes("Doc marked 1989 Case IH 7120 sold to Dale Farmer for $39,000") && t.includes("Doc put 1989 Case IH 7120 back in stock: the sale did not go through") && t.includes("Doc removed 1989 Case IH 7120 from equipment: Traded to another dealer") && t.includes("it now shows on your site and on Backroad Iron"), t.slice(t.indexOf("Doc removed"), t.indexOf("Doc removed") + 300));
} catch (e) { console.log("ERROR", e); failed++; }
finally {
  await browser.close();
  process.kill(-next.pid); supabase.close(); claude.close();
  console.log(failed ? `${failed} FAILED` : "ALL PASSED"); process.exit(failed ? 1 : 0);
}
