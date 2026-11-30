// Browser test: the dealer counter (sales, payments, overselling, cash drawers, statements, customer records) and the test shop notice.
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

try {
  const pos = (P) => P.evaluate(() => document.querySelector(".pos")?.innerText.replace(/\s+/g, " ").trim() ?? document.body.innerText.replace(/\s+/g, " ").trim());
  const openCounter = async (P) => { await P.goto("about:blank"); await P.goto(APP + "/dealer#counter", { waitUntil: "networkidle0" }); await sleep(900); };
  const fill = async (P, sel, v) => { await P.evaluate((sel) => document.querySelector(sel).select(), sel); await P.type(sel, v); };
  const byLabel = async (P, label, v) => { await P.evaluate((label) => { const l = [...document.querySelectorAll(".pos label")].find((x) => x.innerText.trim().startsWith(label)); const el = l.querySelector("input, select, textarea") ?? document.getElementById(l.htmlFor); el.focus(); if (el.select) el.select(); }, label); await P.keyboard.type(v); };
  const scan = async (P, code) => { await fill(P, "#pos-find", code); await P.keyboard.press("Enter"); await sleep(250); };
  let t, r;

  await sign(S, "doc@mccormick.example"); await S.setViewport({ width: 390, height: 844 });
  // ---- Before the database change has run, the counter says so and nothing breaks.
  await openCounter(S);
  check("there is a Counter tab", (await text(S)).includes("Counter"));
  check("before setup, the counter says it isn't switched on", (await text(S)).includes("The counter isn't switched on yet. Email Backroad Iron to finish setting it up."), (await text(S)).slice(0, 300));
  r = await post(S, { action: "pos.sale", location_id: MSHOP, lines: [{ product_id: "ring", qty: 1 }], taxed: false, exempt_reason: "farm", payments: [] });
  check("and refuses a sale", r.status === 503, JSON.stringify(r));

  posOn();
  await openCounter(S);
  t = await pos(S);
  check("the counter opens on a new sale", t.includes("New sale") && t.includes("Nothing rung up yet. Find a part to start the sale.") && t.includes("Counter settings"), t.slice(0, 300));
  // No rate yet: a taxed sale can't go through.
  await scan(S, "OR-5");
  t = await pos(S);
  check("scanning a part number adds the part", t.includes("O-ring") && t.includes("20 on shelf"), t.slice(0, 400));
  check("with no rate entered, the page says tax can't be charged yet", t.includes("This shop has no sales tax rate yet. A manager sets it under Counter settings."));
  r = await post(S, { action: "pos.sale", location_id: MSHOP, lines: [{ product_id: "ring", qty: 1 }], taxed: true, payments: [{ kind: "cash", amount_cents: 50 }] });
  check("and the server refuses a taxed sale", r.status === 409 && r.body.message.startsWith("This shop has no sales tax rate yet."), JSON.stringify(r));

  // ---- The manager sets the counter up.
  await clickText("Counter settings", S); await sleep(400);
  await clickText("Enter the rate", S); await sleep(300);
  await byLabel(S, "Rate, as a percent", "7.25");
  await clickText("Save rate", S); await sleep(700);
  check("a rate needs to say where it came from", (await pos(S)).includes("Say where the rate came from"), (await pos(S)).slice(0, 300));
  await byLabel(S, "Where the rate came from", "State rate finder, looked up today");
  await clickText("Save rate", S); await sleep(1000);
  t = await pos(S);
  check("the shop's rate is saved with its start day and who entered it", db.fittings_tax_rates.length === 1 && Number(db.fittings_tax_rates[0].rate) === 0.0725 && db.fittings_tax_rates[0].entered_by === "Doc" && t.includes("7.25% since") && t.includes("Entered by Doc"), t.slice(0, 500));
  r = await post(S, { action: "pos.rate.save", location_id: MAIN, rate_percent: "5", effective_from: "2026-01-01", source: "nope nope" });
  check("a rate can't be set for someone else's shop", r.status === 403);
  r = await post(S, { action: "pos.rate.save", location_id: MSHOP, rate_percent: "abc", effective_from: "2026-01-01", source: "state finder" });
  check("a rate must be a percent", r.status === 400 && r.body.message === "Enter the rate as a percent, like 7.25.");
  await byLabel(S, "Note printed at the bottom", "Thank you. Returns within 30 days with this receipt.");
  await clickText("Save settings", S); await sleep(900);
  check("the receipt note and settings are saved for this dealer", db.fittings_private_config.find((c) => c.key === "pos:" + MCD)?.value.invoice_footer.startsWith("Thank you.") && (await pos(S)).includes("The counter's settings are saved."));
  let fit = await S.evaluate(() => ({ wide: document.documentElement.scrollWidth > window.innerWidth + 1, tap: Math.min(...[...document.querySelectorAll(".pos .btn, .pos input:not([type=checkbox]), .pos select, .pos textarea, .pos .tab, .pos-check")].map((b) => b.getBoundingClientRect().height)), font: parseFloat(getComputedStyle(document.querySelector(".pos-step")).fontSize) }));
  check("settings fit a phone: 48px targets, 18px text, no sideways scroll", !fit.wide && fit.tap >= 48 && fit.font >= 18, JSON.stringify(fit));

  // ---- A worker rings up a cash sale with tax.
  const K = await (await browser.createBrowserContext()).newPage();
  await K.setViewport({ width: 390, height: 844 }); K.on("pageerror", (e) => console.log("[pageerror]", e.message));
  await sign(K, "kim@mccormick.example"); await openCounter(K);
  t = await pos(K);
  check("a worker sees the counter without the settings", t.includes("New sale") && !t.includes("Counter settings"));
  await scan(K, "H-1"); await scan(K, "H-1"); await scan(K, "N-8");
  await fill(K, "#pos-find", "ring"); await sleep(300);
  check("typing a name lists matching parts with shelf count and price", (await pos(K)).includes("O-ring · OR-5") && (await pos(K)).includes("20 on shelf · $0.50"), (await pos(K)).slice(0, 500));
  await K.evaluate(() => document.querySelector(".pos-found button").click()); await sleep(300);
  t = await pos(K);
  check("the sale shows parts, tax at the shop's rate, and the total", t.includes("Parts $20.00") && t.includes("Sales tax (7.25%) $1.45") && t.includes("Total $21.45"), t.slice(t.indexOf("Parts $"), t.indexOf("Parts $") + 120));
  check("a worker can't change a price", (await K.evaluate(() => document.querySelectorAll(".pos-price input").length)) === 0);
  r = await post(K, { action: "pos.sale", location_id: MSHOP, lines: [{ product_id: "ring", qty: 1, price_cents: 1 }], taxed: true, payments: [{ kind: "cash", amount_cents: 1 }] });
  check("the server refuses a worker's price change too", r.status === 403 && r.body.message === "Only a manager can change a price.", JSON.stringify(r));
  fit = await K.evaluate(() => ({ wide: document.documentElement.scrollWidth > window.innerWidth + 1, tap: Math.min(...[...document.querySelectorAll(".pos .btn, .pos input:not([type=checkbox]), .pos select, .pos .tab, .pos-check")].map((b) => b.getBoundingClientRect().height)) }));
  check("the sale screen fits a phone with 48px targets", !fit.wide && fit.tap >= 48, JSON.stringify(fit));
  await K.screenshot({ path: shotPath("pos-sale-phone"), fullPage: true });
  await clickText("Take payment", K); await sleep(400);
  t = await pos(K);
  check("payment offers the ways this counter takes", t.includes("Cash") && t.includes("Check") && t.includes("Card") && !t.includes("Other") && t.includes("Total $21.45"), t.slice(0, 400));
  await byLabel(K, "Cash handed over", "40"); await sleep(200);
  check("cash handed over shows the change", (await pos(K)).includes("Change due: $18.55"));
  await K.screenshot({ path: shotPath("pos-pay-phone"), fullPage: true });
  await clickText("Finish sale", K); await sleep(1500);
  t = await pos(K);
  let s1 = db.fittings_pos_sales[0];
  check("the sale is saved with tax, and the stock comes off the shelf", s1 && s1.subtotal_cents === 2000 && s1.tax_cents === 145 && s1.total_cents === 2145 && s1.rung_by_name === "Kim" && onhand("hose", MSHOP) === 1 && onhand("nut", MSHOP) === 6 && onhand("ring", MSHOP) === 19, JSON.stringify(s1).slice(0, 300));
  check("the receipt shows the number, lines, tax, payment, change and the shop's note", t.includes("Receipt MCD-000101") && t.includes("Hose end") && t.includes("Sales tax (7.25%) $1.45") && t.includes("Paid: Cash $21.45") && t.includes("Change due: $18.55") && t.includes("Thank you. Returns within 30 days") && t.includes("Rung up by: Kim"), t.slice(0, 700));
  check("a worker isn't offered a void", !t.includes("Void this sale"));
  check("it goes on the record in plain words", events("pos_sale").length === 1 && events("pos_sale")[0].user_name === "Kim" && events("pos_sale")[0].detail.total_cents === 2145);
  await K.screenshot({ path: shotPath("pos-receipt-phone"), fullPage: true });

  // ---- More than the shelf holds.
  await clickText("New sale", K); await sleep(400);
  await scan(K, "H-1"); await scan(K, "H-1");
  check("ringing more than the shelf count warns right away", (await pos(K)).includes("More than the shelf count."));
  await clickText("Take payment", K); await sleep(300); await clickText("Finish sale", K); await sleep(1100);
  check("and the sale is refused, with nothing saved", (await pos(K)).includes("Only 1 of hose on this shelf.") && db.fittings_pos_sales.length === 1 && onhand("hose", MSHOP) === 1, (await pos(K)).slice(0, 300));

  // ---- Customers: a worker adds one; a manager sets the account and tax setup.
  await clickText("Customers", K); await sleep(300);
  await clickText("Add a customer", K); await sleep(300);
  check("a worker isn't offered the account or tax setup", (await pos(K)).includes("A manager sets up pay-later accounts and sales tax for a customer.") && !(await pos(K)).includes("buy now and pay later"));
  await byLabel(K, "Name", "Dale Farmer"); await byLabel(K, "Phone", "217-555-0101");
  await clickText("Save customer", K); await sleep(1000);
  const DALE = db.fittings_pos_customers[0];
  check("a worker adds a customer", DALE?.name === "Dale Farmer" && DALE.dealer_id === MCD && DALE.on_account === false && (await pos(K)).includes("Dale Farmer is saved."));
  r = await post(K, { action: "pos.customer.save", id: DALE.id, customer: { name: "Dale Farmer", on_account: true } });
  check("a worker can't give a customer an account", r.status === 403 && DALE.on_account === false, JSON.stringify(r));
  await openCounter(S); await clickText("Customers", S); await sleep(300);
  await S.evaluate(() => document.querySelector(".pos-list button").click()); await sleep(300);
  await clickText("Change this customer", S); await sleep(300);
  await S.evaluate(() => [...document.querySelectorAll(".pos-check")].find((l) => l.innerText.includes("buy now and pay later")).querySelector("input").click()); await sleep(200);
  await S.select(".pos-pay select", "15");
  await byLabel(S, "Most they can owe", "100");
  await S.evaluate(() => [...document.querySelectorAll(".pos-check")].find((l) => l.innerText.includes("no sales tax")).querySelector("input").click()); await sleep(200);
  await clickText("Save customer", S); await sleep(900);
  check("a tax setup needs a reason", (await pos(S)).includes("Pick why this customer's sales have no sales tax."));
  await S.evaluate(() => { const sel = [...document.querySelectorAll(".pos-pay select")].find((x) => [...x.options].some((o) => o.value === "farm")); sel.value = "farm"; sel.dispatchEvent(new Event("change", { bubbles: true })); }); await sleep(200);
  await byLabel(S, "What the certificate covers", "Combine and planter parts");
  await clickText("Save customer", S); await sleep(1100);
  t = await pos(S);
  check("the manager sets the account terms, the limit and the tax setup", DALE.on_account === true && DALE.terms_days === 15 && DALE.credit_limit_cents === 10000 && DALE.tax_exempt === true && DALE.exempt_reason === "farm" && t.includes("Pay-later account: Due in 15 days, up to $100.00.") && t.includes("Sales start with no sales tax: Farm use, certificate on file."), t.slice(0, 500));

  // ---- A farm sale with no tax, part by check, the rest on account; the manager changes a price.
  await clickText("New sale", S); await sleep(400);
  await scan(S, "N-8"); await scan(S, "N-8"); await scan(S, "OR-5");
  await S.select("#pos-customer", DALE.id); await sleep(300);
  t = await pos(S);
  check("picking that customer starts the sale with no tax and the reason filled in", t.includes("Sales tax None") && (await S.evaluate(() => document.querySelector("#pos-reason").value)) === "farm" && (await S.evaluate(() => document.querySelector("#pos-why").value)) === "Combine and planter parts", t.slice(0, 600));
  await S.evaluate(() => { const i = document.querySelectorAll(".pos-price input")[0]; i.focus(); i.select(); }); await S.keyboard.type("1.25"); await sleep(200);
  check("a manager can change a price on the sale", (await pos(S)).includes("Total $3.00"), (await pos(S)).slice((await pos(S)).indexOf("Parts $"), (await pos(S)).indexOf("Parts $") + 100));
  await clickText("Take payment", S); await sleep(300);
  await S.evaluate(() => [...document.querySelectorAll(".pos-kinds button")].find((b) => b.innerText.trim() === "Check").click()); await sleep(150);
  await byLabel(S, "Amount", "1.00"); await byLabel(S, "Check number", "1042"); await sleep(250);
  t = await pos(S);
  check("what isn't paid now goes on the customer's account, with the due day", t.includes("$2.00 goes on Dale Farmer's account. Due "), t.slice(0, 600));
  await clickText("Finish sale", S); await sleep(1500);
  const s2 = db.fittings_pos_sales[1];
  t = await pos(S);
  check("the sale is an invoice: no tax, the reason kept, part paid, the rest owed", s2 && !s2.taxed && s2.tax_cents === 0 && s2.exempt_reason === "farm" && s2.total_cents === 300 && s2.terms_days === 15 && s2.due_on && s2.customer_name === "Dale Farmer" && t.includes("Invoice MCD-000102") && t.includes("No sales tax: Farm use, certificate on file") && t.includes("Paid: Check 1042 $1.00") && t.includes("Still owed") && t.includes("(Due in 15 days) $2.00"), t.slice(0, 700));
  check("the price change is on the record", events("pos_sale").at(-1).detail.price_changes?.[0]?.to === 125 && events("pos_sale").at(-1).detail.owed_cents === 200);
  r = await post(S, { action: "pos.sale", location_id: MSHOP, lines: [{ product_id: "hose", qty: 1 }], customer_id: DALE.id, taxed: false, exempt_reason: "farm", payments: [] });
  r = await post(S, { action: "pos.sale", location_id: MSHOP, lines: [{ product_id: "tee", qty: 2, price_cents: 9900 }], customer_id: DALE.id, taxed: false, exempt_reason: "farm", payments: [] });
  check("a sale past the customer's limit is refused in plain words", r.status === 400 && /over their \$100\.00 limit/.test(r.body.message), JSON.stringify(r));
  r = await post(S, { action: "pos.sale", location_id: MSHOP, lines: [{ product_id: "ring", qty: 1 }], taxed: true, payments: [] });
  check("a walk-in can't leave a balance", r.status === 400 && r.body.message === "To leave a balance, pick a customer who is set up for an account.");
  r = await post(S, { action: "pos.sale", location_id: MSHOP, lines: [{ product_id: "ring", qty: 1 }], taxed: false, exempt_reason: "", payments: [{ kind: "cash", amount_cents: 50 }] });
  check("a sale with no tax needs a reason", r.status === 400 && r.body.message === "Pick why there is no sales tax on this sale.");
  r = await post(S, { action: "pos.sale", location_id: MAIN, lines: [{ product_id: "ring", qty: 1 }], taxed: false, exempt_reason: "farm", payments: [{ kind: "cash", amount_cents: 50 }] });
  check("a dealer can't sell from another dealer's shop", r.status === 403);
  r = await post(S, { action: "pos.sale", location_id: MSHOP, lines: [{ product_id: "ring", qty: 1 }], taxed: true, payments: [{ kind: "other", amount_cents: 54 }] });
  check("a kind of payment the counter doesn't take is refused", r.status === 400 && r.body.message === "This counter doesn't take that kind of payment.");

  // ---- Paying on account.
  await openCounter(K); await clickText("Customers", K); await sleep(300);
  t = await pos(K);
  check("the customer list shows what each owes", t.includes("Dale Farmer") && t.includes("Owes $11.00"), t.slice(0, 300));
  await K.evaluate(() => document.querySelector(".pos-list button").click()); await sleep(300);
  t = await pos(K);
  check("a customer's page lists the open invoices, oldest first", t.includes("Owes now: $11.00") && t.indexOf("MCD-000102") < t.indexOf("MCD-000103") && t.includes("$2.00 owed"), t.slice(0, 500));
  await clickText("Take a payment", K); await sleep(300);
  await byLabel(K, "Amount", "5"); await clickText("Save payment", K); await sleep(1200);
  t = await pos(K);
  const paysOn = db.fittings_pos_payments.filter((p) => p.on_account);
  check("a payment clears the oldest invoice first, then the next", paysOn.length === 2 && paysOn[0].sale_id === s2.id && paysOn[0].amount_cents === 200 && paysOn[1].amount_cents === 300 && t.includes("Took $5.00 from Dale Farmer.") && t.includes("Owes now: $6.00"), JSON.stringify(paysOn.map((p) => [p.sale_id, p.amount_cents])) + t.slice(0, 200));
  r = await post(K, { action: "pos.pay", customer_id: DALE.id, kind: "cash", amount_cents: 99999 });
  check("more than is owed can't be taken", r.status === 409 && r.body.message === "That is more than this customer owes.");

  // ---- Voiding: managers only.
  r = await post(K, { action: "pos.void", sale_id: s1.id, reason: "Wrong part" });
  check("a worker can't void a sale", r.status === 403 && !s1.voided_at);
  await openCounter(S); await clickText("Sales", S); await sleep(300);
  t = await pos(S);
  check("the sales list shows each sale and whether it is paid", t.includes("MCD-000101") && t.includes("$21.45 · Paid") && t.includes("MCD-000103") && t.includes("Owes $6.00"), t.slice(0, 500));
  await S.evaluate(() => [...document.querySelectorAll(".pos-list button")].find((b) => b.innerText.includes("MCD-000101")).click()); await sleep(300);
  await clickText("Void this sale", S); await sleep(200);
  await clickText("Yes, void it", S); await sleep(700);
  check("a void needs a reason", (await pos(S)).includes("Say why this sale is being voided.") && !s1.voided_at);
  await byLabel(S, "Why is it being voided?", "Rang the wrong hose end");
  await clickText("Yes, void it", S); await sleep(1300);
  t = await pos(S);
  check("a void puts the parts back, writes the money handed back, and keeps the sale", s1.voided_at && s1.voided_by === "Doc" && onhand("hose", MSHOP) === 2 && onhand("nut", MSHOP) === 5 && db.fittings_pos_payments.filter((p) => p.sale_id === s1.id).reduce((n, p) => n + p.amount_cents, 0) === 0 && t.includes("VOID: Rang the wrong hose end (Doc)") && t.includes("Handed back: Cash -$21.45"), t.slice(0, 500) + onhand("nut", MSHOP));
  r = await post(S, { action: "pos.void", sale_id: s1.id, reason: "again please" });
  check("a sale can't be voided twice", r.status === 409 && r.body.message === "That sale is already void.");

  // ---- The report.
  await clickText("Report", S); await sleep(1500);
  t = await pos(S);
  check("the day's report adds up sales, tax, no-tax sales, accounts and money by kind", t.includes("Sales rung up 2") && t.includes("Sold, before tax $12.00") && t.includes("Sales tax was figured on $0.00") && !t.includes("Labor and other charges with no sales tax") && t.includes("No sales tax: Farm use, certificate on file (2) $12.00") && t.includes("Sales tax charged $0.00") && t.includes("Put on customers' accounts $11.00") && t.includes("Check $1.00") && t.includes("Cash ($5.00 of it paid on account) $5.00") && t.includes("All money taken $6.00"), t.slice(0, 900));
  check("it lists the voided sale and who owes", t.includes("Voided sales") && t.includes("Rang the wrong hose end (Doc)") && t.includes("Dale Farmer") && t.includes("$6.00"), t.slice(t.indexOf("Voided"), t.indexOf("Voided") + 300));
  fit = await S.evaluate(() => ({ wide: document.documentElement.scrollWidth > window.innerWidth + 1 }));
  check("the report fits a phone", !fit.wide);
  await S.screenshot({ path: shotPath("pos-report-phone"), fullPage: true });
  r = await post(K, { action: "pos.report", from: "2026-01-01", to: "2028-06-01" });
  check("a report covers up to a year", r.status === 400);

  // ---- Selling past the shelf count.
  // Before that database change has run, it still refuses, and says why.
  r = await post(K, { action: "pos.sale", location_id: MSHOP, lines: [{ product_id: "hose", qty: 5 }], taxed: false, exempt_reason: "other", exempt_note: "test", payments: [{ kind: "cash", amount_cents: 4500 }], oversold: [{ product_id: "hose", counted: 6 }] });
  check("before its setup, selling past the count is refused in plain words", r.status === 409 && r.body.message.startsWith("Selling past the shelf count isn't switched on yet."), JSON.stringify(r));
  oversellOn();
  await openCounter(K);
  await scan(K, "H-1"); await scan(K, "H-1"); await scan(K, "H-1"); await sleep(200);
  t = await pos(K);
  check("ringing more than the count asks the seller to count the shelf", t.includes("The count says 2. Count the shelf now, before you hand these over. How many are there, counting the ones you are selling?") && t.includes("Your count goes to a manager with your name."), t.slice(0, 700));
  await clickText("Take payment", K); await sleep(300);
  check("the sale can't go on without that count", (await pos(K)).includes("The count says 2 of Hose end. Count the shelf and enter what is really there."));
  await K.evaluate(() => { const i = document.querySelector(".pos-count input"); i.focus(); }); await K.keyboard.type("2"); await clickText("Take payment", K); await sleep(300);
  check("a count lower than the number sold is turned down", (await pos(K)).includes("You are selling 3 of Hose end but counted 2."));
  await K.evaluate(() => { const i = document.querySelector(".pos-count input"); i.focus(); i.select(); }); await K.keyboard.type("4"); await sleep(150);
  fit = await K.evaluate(() => ({ wide: document.documentElement.scrollWidth > window.innerWidth + 1, tap: document.querySelector(".pos-count input").getBoundingClientRect().height }));
  check("the count box fits a phone", !fit.wide && fit.tap >= 48, JSON.stringify(fit));
  await K.screenshot({ path: shotPath("pos-oversell-phone"), fullPage: true });
  await clickText("Take payment", K); await sleep(300); await clickText("Finish sale", K); await sleep(1500);
  const ov = db.fittings_pos_oversells[0];
  check("the sale goes through, the count goes to zero, and the shortfall is written down", (await pos(K)).includes("Receipt MCD-0001") && onhand("hose", MSHOP) === 0 && ov && ov.system_qty === 2 && ov.sold_qty === 3 && ov.counted_qty === 4 && ov.sold_by_name === "Kim" && !ov.settled_at, JSON.stringify(ov));
  check("each oversold part is its own line on the record", events("pos_oversell").length === 1 && events("pos_oversell")[0].user_name === "Kim" && events("pos_oversell")[0].detail.counted_qty === 4);
  await clickText("New sale", K); await sleep(500);
  t = await pos(K);
  check("the worker sees the part is waiting on a manager", t.includes("Sold past the shelf count: waiting on a manager") && t.includes("Kim sold 3 on sale MCD-0001") && t.includes("The count said 2. They counted 4 on the shelf before the sale. The count now shows -1.") && !t.includes("Set the count"), t.slice(0, 600));
  await scan(K, "H-1"); await sleep(200);
  t = await pos(K);
  check("the part shows a count below zero and can't be sold again", t.includes("-1 on shelf") && t.includes("Hose end was sold past its shelf count and is waiting for a manager to set the true count."), t.slice(0, 900));
  await clickText("Take payment", K); await sleep(300);
  check("the page stops the sale", (await pos(K)).includes("It can't be sold again until then.") && !(await pos(K)).includes("Finish sale"));
  r = await post(K, { action: "pos.sale", location_id: MSHOP, lines: [{ product_id: "hose", qty: 1 }], taxed: false, exempt_reason: "other", exempt_note: "test", payments: [{ kind: "cash", amount_cents: 900 }], oversold: [{ product_id: "hose", counted: 5 }] });
  check("and so does the server, even with a new count", r.status === 409 && /waiting for a manager to set the true count/.test(r.body.message), JSON.stringify(r));
  r = await post(K, { action: "pos.oversell.settle", id: ov.id, qty: 1 });
  check("a worker can't set the count", r.status === 403 && !ov.settled_at);
  await K.goto("about:blank"); await K.goto(APP + "/dealer#stock", { waitUntil: "networkidle0" }); await K.waitForSelector(".ds"); await sleep(600);
  await K.type(".ds input[type=search], .ds input", "H-1"); await sleep(600);
  check("the Stock tab shows the count below zero", (await text(K)).includes("On your shelf: -1. Sold past the count: a manager must set the true count"), (await text(K)).slice(0, 900));
  // The manager is told on Home, and settles it there.
  await S.goto("about:blank"); await S.goto(APP + "/dealer#home", { waitUntil: "networkidle0" }); await sleep(900);
  t = await text(S);
  check("the manager's Home shows a tile and the part to check", t.toUpperCase().includes("PART SOLD PAST ITS SHELF COUNT") && t.includes("Sold past the shelf count: set the true count".toUpperCase()) || (t.includes("Kim sold 3 on sale MCD-0001") && t.includes("By their count, 1 should be left.")), t.slice(0, 900));
  check("it says who, what the count said and what they counted", t.includes("Kim sold 3 on sale MCD-0001") && t.includes("The count said 2. They counted 4 on the shelf before the sale.") && t.includes("By their count, 1 should be left."), t.slice(0, 900));
  await S.evaluate(() => { const i = document.querySelector(".pos-over input"); i.focus(); i.select(); }); await S.keyboard.type("2");
  await S.evaluate(() => { const i = document.querySelectorAll(".pos-over input")[1]; i.focus(); }); await S.keyboard.type("Found one behind the bin");
  fit = await S.evaluate(() => ({ wide: document.documentElement.scrollWidth > window.innerWidth + 1, tap: Math.min(...[...document.querySelectorAll(".pos-over input, .pos-over .btn")].map((b) => b.getBoundingClientRect().height)) }));
  check("the manager's list fits a phone with 48px targets", !fit.wide && fit.tap >= 48, JSON.stringify(fit));
  await S.screenshot({ path: shotPath("pos-oversell-home"), fullPage: false });
  await clickText("Set the count", S); await sleep(1500);
  check("the manager sets the true count and the record keeps it", ov.settled_at && ov.settled_by === "Doc" && ov.settled_qty === 2 && ov.settle_note === "Found one behind the bin" && onhand("hose", MSHOP) === 2 && events("pos_oversell_settled").length === 1, JSON.stringify(ov));
  check("Home no longer lists it", !(await text(S)).includes("Kim sold 3 on sale"));
  r = await post(S, { action: "pos.oversell.settle", id: ov.id, qty: 9 });
  check("it can't be set twice", r.status === 409 && onhand("hose", MSHOP) === 2);
  r = await post(K, { action: "pos.sale", location_id: MSHOP, lines: [{ product_id: "hose", qty: 1 }], taxed: false, exempt_reason: "other", exempt_note: "test", payments: [{ kind: "cash", amount_cents: 900 }] });
  check("once set, the part sells again", r.status === 200 && onhand("hose", MSHOP) === 1, JSON.stringify(r).slice(0, 200));

  // ---- Cash drawers.
  await openCounter(K); await clickText("Cash drawer", K); await sleep(400);
  check("before their setup, cash drawers say they aren't switched on", (await pos(K)).includes("Cash drawers aren't switched on yet."), (await pos(K)).slice(0, 300));
  drawersOn();
  r = await post(S, { action: "pos.settings.save", settings: { ...db.fittings_private_config.find((c) => c.key === "pos:" + MCD).value, drawers_required: true } });
  check("the manager can require an open drawer for cash", r.status === 200 && db.fittings_private_config.find((c) => c.key === "pos:" + MCD).value.drawers_required === true);
  const cashSale = (P) => post(P, { action: "pos.sale", location_id: MSHOP, lines: [{ product_id: "ring", qty: 2 }], taxed: false, exempt_reason: "other", exempt_note: "test", payments: [{ kind: "cash", amount_cents: 100 }] });
  r = await cashSale(K);
  check("then cash is refused until a drawer is open", r.status === 409 && r.body.message.startsWith("Open a cash drawer first"), JSON.stringify(r));
  await openCounter(K); await clickText("Cash drawer", K); await sleep(400);
  await byLabel(K, "Cash you are starting with", "100"); await byLabel(K, "Name for this drawer", "Front counter");
  await clickText("Open my drawer", K); await sleep(1100);
  t = await pos(K);
  check("a worker opens a drawer with a counted start", db.fittings_pos_drawers.length === 1 && db.fittings_pos_drawers[0].start_cents === 10000 && db.fittings_pos_drawers[0].opened_by_name === "Kim" && t.includes("Your drawer is open with $100.00.") && t.includes("Front counter · yours") && t.includes("Should be in the drawer now $100.00") && !t.includes("Open my drawer"), t.slice(0, 500));
  r = await post(K, { action: "pos.drawer.open", location_id: MSHOP, start_cents: 5000 });
  check("a person has one open drawer per shop", r.status === 409 && /already have a drawer open/.test(r.body.message), JSON.stringify(r));
  r = await cashSale(K);
  r = await cashSale(S);
  check("cash from anyone goes into the shop's one open drawer", r.status === 200 && db.fittings_pos_payments.slice(-2).every((p) => p.drawer_id === db.fittings_pos_drawers[0].id), JSON.stringify(db.fittings_pos_payments.slice(-2)));
  await openCounter(K); await clickText("Cash drawer", K); await sleep(500);
  check("the drawer shows cash taken and what should be there", (await pos(K)).includes("Cash taken $2.00") && (await pos(K)).includes("Should be in the drawer now $102.00"), (await pos(K)).slice(0, 500));
  await clickText("Put cash in or take it out", K); await sleep(300);
  await byLabel(K, "Amount", "5"); await clickText("Save", K); await sleep(700);
  check("taking cash out needs a reason", (await pos(K)).includes("Say what the cash is for.") && db.fittings_pos_drawer_moves.length === 0);
  await byLabel(K, "What it is for", "Lunch for the crew"); await clickText("Save", K); await sleep(1100);
  t = await pos(K);
  check("cash paid out is written with its reason and comes off the drawer", db.fittings_pos_drawer_moves[0]?.kind === "paid_out" && db.fittings_pos_drawer_moves[0].amount_cents === 500 && t.includes("Cash paid out: $5.00.") && t.includes("Cash paid out: Lunch for the crew (Kim) -$5.00") && t.includes("Should be in the drawer now $97.00"), t.slice(0, 700));
  r = await post(K, { action: "pos.drawer.move", drawer_id: db.fittings_pos_drawers[0].id, kind: "drop", amount_cents: 999999, reason: "to the safe" });
  check("more than the drawer holds can't be taken out", r.status === 409 && /more cash than the drawer/.test(r.body.message));
  await clickText("Count and close", K); await sleep(300);
  await byLabel(K, "Cash in the drawer", "96"); await sleep(250);
  t = await pos(K);
  check("counting shows over or short before closing", t.includes("Counted $96.00. Should be $97.00. Short by $1.00."), t.slice(0, 900));
  await clickText("Close the drawer", K); await sleep(800);
  check("a count that is off needs a note", (await pos(K)).includes("The count doesn't match. Add a note saying why, or count again.") && !db.fittings_pos_drawers[0].closed_at);
  await K.evaluate(() => [...document.querySelectorAll(".pos-check")].find((l) => l.innerText.includes("Count by bills and coins")).querySelector("input").click()); await sleep(250);
  fit = await K.evaluate(() => ({ wide: document.documentElement.scrollWidth > window.innerWidth + 1, n: document.querySelectorAll(".pos-denoms input").length, tap: Math.min(...[...document.querySelectorAll(".pos-denoms input, .pos .btn")].map((b) => b.getBoundingClientRect().height)) }));
  check("counting by bills and coins fits a phone", !fit.wide && fit.n === 10 && fit.tap >= 48, JSON.stringify(fit));
  await byLabel(K, "$20 bills", "4"); await byLabel(K, "$10 bills", "1"); await byLabel(K, "$5 bills", "1"); await byLabel(K, "$1 bills", "1"); await sleep(250);
  check("bills and coins add up", (await pos(K)).includes("Counted $96.00. Should be $97.00. Short by $1.00."), (await pos(K)).slice(0, 900));
  await K.screenshot({ path: shotPath("pos-drawer-phone"), fullPage: true });
  await byLabel(K, "Why it is off", "Gave wrong change"); await clickText("Close the drawer", K); await sleep(1200);
  t = await pos(K);
  const dr = db.fittings_pos_drawers[0];
  check("the drawer closes with the count, the difference and the note", dr.closed_at && dr.expected_cents === 9700 && dr.counted_cents === 9600 && dr.close_note === "Gave wrong change" && t.includes("Drawer closed. Short by $1.00. A manager will check it.") && t.includes("Should be $97.00, counted $96.00.") && t.includes("Short by $1.00: Gave wrong change") && t.includes("Waiting for a manager's check.") && t.includes("Open my drawer"), t.slice(0, 900));
  r = await post(K, { action: "pos.drawer.check", drawer_id: dr.id });
  check("a worker can't check a close", r.status === 403 && !dr.checked_at);
  r = await cashSale(K);
  check("with the drawer closed, cash is refused again", r.status === 409);
  await S.goto("about:blank"); await S.goto(APP + "/dealer#home", { waitUntil: "networkidle0" }); await sleep(900);
  check("the manager's Home shows a closed drawer to check", (await text(S)).toUpperCase().includes("CLOSED CASH DRAWER TO CHECK"), (await text(S)).slice(0, 600));
  await openCounter(S); await clickText("Cash drawer", S); await sleep(500);
  await byLabel(S, "Note on your check", "Talked with Kim"); await clickText("Mark as checked", S); await sleep(1100);
  check("the manager checks the close", dr.checked_at && dr.checked_by === "Doc" && dr.check_note === "Talked with Kim" && (await pos(S)).includes("Checked by Doc: Talked with Kim"), (await pos(S)).slice(0, 600));
  r = await post(S, { action: "pos.settings.save", settings: { ...db.fittings_private_config.find((c) => c.key === "pos:" + MCD).value, drawers_required: false } });

  // ---- Statements.
  await clickText("Customers", S); await sleep(300);
  check("the customer list offers statements for everyone who owes", (await pos(S)).includes("Statements for everyone who owes"));
  await S.evaluate(() => [...document.querySelectorAll(".pos-list button")].find((b) => b.innerText.includes("Dale Farmer")).click()); await sleep(300);
  await clickText("Statement to print", S); await sleep(400);
  t = await pos(S);
  check("a statement lists each open invoice, how late it is, and the total owed", t.includes("Statement as of") && t.includes("For: Dale Farmer") && t.includes("MCD-000103") && t.includes("Total owed $6.00") && t.includes("Terms: Due in 15 days.") && t.includes("Thank you. Returns within 30 days") && !t.includes("MCD-000102"), t.slice(0, 900));
  fit = await S.evaluate(() => ({ wide: document.documentElement.scrollWidth > window.innerWidth + 1 }));
  check("the statement fits a phone", !fit.wide);
  await S.screenshot({ path: shotPath("pos-statement-phone"), fullPage: true });

  // ---- The fuller customer record: address, what they agreed to, people, machines, notes, history.
  await S.goto("about:blank"); await openCounter(S); await clickText("Customers", S); await sleep(300);
  await S.evaluate(() => [...document.querySelectorAll(".pos-list button")].find((b) => b.innerText.includes("Dale Farmer")).click()); await sleep(900);
  t = await pos(S);
  check("before their setup, the record still shows what they have bought", t.includes("Contacts, machines and notes aren't switched on yet.") && t.includes("What they have bought") && t.includes("in all, from") && t.includes("Has not agreed to be contacted about offers and news."), t.slice(t.indexOf("Contacts, machines"), t.indexOf("Contacts, machines") + 400));
  recordsOn();
  await clickText("Change this customer", S); await sleep(300);
  await byLabel(S, "Street or PO box", "12 County Road 900"); await byLabel(S, "City", "Sullivan"); await byLabel(S, "State", "il"); await byLabel(S, "ZIP", "61951");
  await S.evaluate(() => [...document.querySelectorAll(".pos-check")].find((l) => l.innerText.trim() === "By text").querySelector("input").click());
  await S.evaluate(() => [...document.querySelectorAll(".pos-check")].find((l) => l.innerText.trim() === "By mail").querySelector("input").click());
  await S.evaluate(() => [...document.querySelectorAll(".pos-check")].find((l) => l.innerText.includes("share their details with Backroad Iron")).querySelector("input").click());
  await byLabel(S, "How they agreed", "Said yes at the counter");
  fit = await S.evaluate(() => ({ wide: document.documentElement.scrollWidth > window.innerWidth + 1, tap: Math.min(...[...document.querySelectorAll(".pos .btn, .pos input:not([type=checkbox]), .pos select, .pos-check")].map((b) => b.getBoundingClientRect().height)) }));
  check("the customer form fits a phone with 48px targets", !fit.wide && fit.tap >= 48, JSON.stringify(fit));
  await clickText("Save customer", S); await sleep(1300);
  t = await pos(S);
  check("an address and what the customer agreed to are saved with the day and who recorded it", DALE.street === "12 County Road 900" && DALE.state === "IL" && DALE.zip === "61951" && DALE.ok_mail === true && DALE.ok_text === true && DALE.ok_email !== true && DALE.ok_backroad === true && DALE.consent_by === "Doc" && !!DALE.consent_on && t.includes("12 County Road 900, Sullivan, IL 61951") && t.includes("Agreed to offers and news by mail, text. They agreed their details may be shared with Backroad Iron, and nobody else. Recorded") && db.fittings_pos_consent_log.length === 1 && db.fittings_pos_consent_log[0].ok_backroad === true && db.fittings_pos_consent_log[0].by_name === "Doc" && db.fittings_pos_consent_log[0].wording.includes("Their details go to nobody else"), t.slice(0, 600) + JSON.stringify([DALE.ok_mail, DALE.ok_text, DALE.consent_by]));
  r = await post(K, { action: "pos.customer.save", id: DALE.id, customer: { name: "Dale Farmer", phone: "217-555-0101", ok_email: true } });
  check("email can't be ticked with no email on file", r.status === 400 && r.body.message === "Add their email, or untick email.", JSON.stringify(r));
  r = await post(S, { action: "pos.customer.save", id: DALE.id, customer: { name: "Dale Farmer", phone: "217-555-0101", ok_mail: true, ok_email: false, ok_text: true, ok_backroad: false, consent_how: "Called to take it back" } });
  check("taking a yes back is saved and written down too", r.status === 200 && DALE.ok_backroad === false && db.fittings_pos_consent_log.length === 2 && db.fittings_pos_consent_log[1].ok_backroad === false && db.fittings_pos_consent_log[1].how === "Called to take it back", JSON.stringify(db.fittings_pos_consent_log.at(-1)));
  r = await post(S, { action: "pos.customer.save", id: DALE.id, customer: { name: "Dale Farmer", phone: "217-555-0101", ok_mail: true, ok_email: false, ok_text: true, ok_backroad: false } });
  check("a save that changes nothing about consent adds nothing to the record", r.status === 200 && db.fittings_pos_consent_log.length === 2);
  await clickText("Add a person", S); await sleep(300);
  await byLabel(S, "Name", "Jo Farmer"); await byLabel(S, "Who they are", "Son");
  await S.evaluate(() => [...document.querySelectorAll(".pos-check")].find((l) => l.innerText.includes("May charge to this customer")).querySelector("input").click());
  await clickText("Save person", S); await sleep(1200);
  t = await pos(S);
  check("a manager adds a person who may charge to the account", db.fittings_pos_contacts[0]?.name === "Jo Farmer" && db.fittings_pos_contacts[0].can_charge === true && db.fittings_pos_contacts[0].dealer_id === MCD && t.includes("Jo Farmer · Son") && t.includes("May charge to the account"), t.slice(t.indexOf("People who"), t.indexOf("People who") + 300));
  r = await post(K, { action: "pos.contact.save", customer_id: DALE.id, contact: { name: "Hired Hand", can_charge: true } });
  const r6 = await post(K, { action: "pos.contact.save", customer_id: DALE.id, contact: { name: "Hired Hand" } });
  check("a worker adds a person but can't let them charge", r.status === 403 && r6.status === 200 && db.fittings_pos_contacts.length === 2 && db.fittings_pos_contacts[1].can_charge === false, JSON.stringify([r.status, r6.status]));
  await clickText("Add a machine", S); await sleep(300);
  await byLabel(S, "Make", "New Holland"); await byLabel(S, "Model", "TC33D"); await byLabel(S, "Year", "2003"); await byLabel(S, "Serial number", "g012345"); await byLabel(S, "What they call it", "Loader tractor"); await byLabel(S, "Hours on it today", "1850.5");
  await clickText("Save machine", S); await sleep(1200);
  t = await pos(S);
  const mach = db.fittings_pos_customer_machines[0];
  check("a machine is saved with its serial number and dated hours", mach?.model === "TC33D" && mach.year === 2003 && mach.serial === "G012345" && Number(mach.hours) === 1850.5 && !!mach.hours_on && t.includes("Loader tractor (2003 New Holland TC33D)") && t.includes("Serial G012345 · 1850.5 hours as of"), t.slice(t.indexOf("Machines they"), t.indexOf("Machines they") + 300));
  r = await post(K, { action: "pos.machine.save", customer_id: DALE.id, machine: { model: "X", year: 1492 } });
  check("a year that can't be right is turned down", r.status === 400 && /Enter the year as four digits/.test(r.body.message));
  await S.type("#pos-note-body", "Prefers a call before 7 am"); await clickText("Save note", S); await sleep(1200);
  t = await pos(S);
  check("a note is saved with who wrote it", db.fittings_pos_customer_notes[0]?.body === "Prefers a call before 7 am" && db.fittings_pos_customer_notes[0].by_name === "Doc" && t.includes("Prefers a call before 7 am") && t.includes("Doc, "), t.slice(t.indexOf("Notes"), t.indexOf("Notes") + 300));
  check("the record shows what they have bought", t.includes("What they have bought") && /\d+ sales?, \$\d+\.\d\d in all/.test(t) && t.includes("MCD-000103"), t.slice(t.indexOf("What they have"), t.indexOf("What they have") + 300));
  fit = await S.evaluate(() => ({ wide: document.documentElement.scrollWidth > window.innerWidth + 1, tap: Math.min(...[...document.querySelectorAll(".pos-records .btn, .pos-records textarea")].map((b) => b.getBoundingClientRect().height)) }));
  check("the record fits a phone with 48px targets", !fit.wide && fit.tap >= 48, JSON.stringify(fit));
  await S.screenshot({ path: shotPath("pos-record-phone"), fullPage: true });
  // A sale can say who picked it up.
  r = await post(S, { action: "pos.sale", location_id: MSHOP, lines: [{ product_id: "ring", qty: 1 }], customer_id: DALE.id, taxed: false, exempt_reason: "farm", payments: [{ kind: "check", amount_cents: 50, ref: "9" }], note: "Jo Farmer, PO 4471" });
  check("a sale keeps who picked it up or the PO number", r.status === 200 && db.fittings_pos_sales.at(-1).note === "Jo Farmer, PO 4471");

  // ---- Another dealer sees none of it.
  db.fittings_dealer_users.push({ ...db.fittings_dealer_users[0], id: crypto.randomUUID(), dealer_id: BRI, email: "bri@backroad.example", name: "Bea" });
  const B = await (await browser.createBrowserContext()).newPage(); B.on("pageerror", (e) => console.log("[pageerror]", e.message));
  await sign(B, "bri@backroad.example");
  r = await post(B, { action: "pos.load" });
  check("another dealer's counter shows none of this dealer's sales, customers or rates", r.body.result.pos.ready && r.body.result.pos.sales.length === 0 && r.body.result.pos.customers.length === 0 && r.body.result.pos.rates.length === 0, JSON.stringify(r.body.result.pos).slice(0, 300));
  r = await post(B, { action: "pos.pay", customer_id: DALE.id, kind: "cash", amount_cents: 100 });
  const r2 = await post(B, { action: "pos.void", sale_id: s2.id, reason: "not mine" });
  const r3 = await post(B, { action: "pos.customer.save", id: DALE.id, customer: { name: "Hacked" } });
  const r7 = await post(B, { action: "pos.customer.get", customer_id: DALE.id });
  const r8 = await post(B, { action: "pos.note.add", customer_id: DALE.id, body: "not mine" });
  const r9 = await post(B, { action: "pos.machine.save", customer_id: DALE.id, machine: { model: "X" } });
  check("nor read or add to its customers' records", r7.status === 404 && r8.status === 404 && r9.status === 404 && db.fittings_pos_customer_notes.length === 1, JSON.stringify([r7.status, r8.status, r9.status]));
  const r5 = await post(B, { action: "pos.drawer.move", drawer_id: 1, kind: "paid_in", amount_cents: 100, reason: "not mine" });
  check("nor touch its cash drawers", r5.status === 404 && (await post(B, { action: "pos.load" })).body.result.pos.drawers.length === 0, JSON.stringify(r5));
  const r4 = await post(B, { action: "pos.oversell.settle", id: 1, qty: 0 });
  check("nor settle its counts", r4.status === 403 || r4.status === 404, JSON.stringify(r4));
  check("and can't pay on, void or change them", r.status === 409 && r2.status === 404 && r3.status === 404 && DALE.name === "Dale Farmer" && !s2.voided_at, JSON.stringify([r.status, r2.status, r3.status]));

  await S.goto("about:blank"); await S.goto(APP + "/dealer#home", { waitUntil: "networkidle0" }); await sleep(600);
  await clickText("Show the last 60", S); await sleep(700);
  t = await text(S);
  check("Who did what tells the counter's story in plain words", t.includes("Kim rang up counter sale MCD-000101 for $21.45") && t.includes("Doc rang up counter sale MCD-000102 to Dale Farmer for $3.00, $2.00 on account, no sales tax") && t.includes("Kim took $5.00 on account from Dale Farmer") && t.includes("Doc voided counter sale MCD-000101: Rang the wrong hose end") && t.includes("Doc set the sales tax rate to 7.25% from") && t.includes("Kim sold 3 of Hose end past the shelf count on sale MCD-0001") && t.includes("the count said 2, Kim counted 4 on the shelf") && t.includes("Doc set the count of Hose end to 2 after it was sold past the shelf count by Kim: Found one behind the bin") && t.includes("Kim opened a cash drawer with $100.00") && t.includes("Kim paid $5.00 out of the cash drawer: Lunch for the crew") && t.includes("Kim closed a cash drawer: counted $96.00, short by $1.00 (Gave wrong change)") && t.includes("Doc checked Kim's closed cash drawer: Talked with Kim"), t.slice(t.indexOf("past the shelf"), t.indexOf("past the shelf") + 400));
  // ---- Labor and other charges at the counter (supabase/add-pos-charges.sql).
  {
    const before = db.fittings_pos_sales.length;
    await openCounter(S);
    check("before it is switched on, the counter offers no labor or charges", !(await pos(S)).includes("Add labor"));
    // (Before the SQL, the database has no sale that takes charges; the server's answer to that, CHARGES_NOT_SET_UP, is covered by the unit tests' wording and the live check.)
    check("and the page data says charges aren't switched on", (await post(S, { action: "pos.load" })).body.result.pos.charges.ready === false);
    // The fake database: the sale with charges, as add-pos-charges.sql writes it.
    rpcs.fittings_pos_charges_ready = () => true;
    const plain = rpcs.fittings_pos_sale;
    rpcs.fittings_pos_sale = (a) => {
      if (!a.p_charges) return plain(a);
      const parts = (a.p_lines ?? []).map((l) => { const p = db.fittings_products.find((x) => x.id === l.product_id); if (!p) throw new Error("no such part"); return { kind: "part", product_id: p.id, name: p.name, part_number: p.part_number ?? "", qty: l.qty, price_cents: l.price_cents, amount_cents: l.qty * l.price_cents, taxable: true, no_charge: false, tech_name: "" }; });
      const ch = a.p_charges.map((c) => { if (!["labor", "other"].includes(c.kind)) throw new Error("bad charge"); return { kind: c.kind, product_id: null, name: c.description, part_number: "", qty: c.qty, price_cents: c.price_cents, amount_cents: c.no_charge ? 0 : Math.round(c.qty * c.price_cents), taxable: c.taxable, no_charge: c.no_charge === true, tech_name: c.tech_name ?? "" }; });
      const lines = [...parts, ...ch];
      if (!lines.length) throw new Error("add at least one part");
      const sub = lines.reduce((n, l) => n + l.amount_cents, 0);
      let taxable = lines.filter((l) => l.taxable).reduce((n, l) => n + l.amount_cents, 0), rate = 0, tax = 0;
      if (a.p_taxed) { const r = db.fittings_tax_rates.filter((x) => x.location_id === a.p_location && x.effective_from <= a.p_day)[0]; if (!r) throw new Error("no tax rate"); rate = Number(r.rate); tax = Math.round(taxable * rate); } else taxable = 0;
      const total = sub + tax, paid = a.p_payments.reduce((n, p) => n + p.amount_cents, 0);
      if (paid > total) throw new Error("paid too much");
      if (total - paid > 0 && !a.p_customer) throw new Error("pick a customer for the account");
      for (const l of parts) { const o = db.fittings_onhand.find((x) => x.product_id === l.product_id && x.location_id === a.p_location); if ((o?.qty ?? 0) < l.qty) throw new Error(`only ${o?.qty ?? 0} of ${l.product_id} on this shelf`); o.qty -= l.qty; }
      const id = Math.max(0, ...db.fittings_pos_sales.map((x) => x.id)) + 1;
      db.fittings_pos_sales.push({ id, dealer_id: a.p_dealer, location_id: a.p_location, customer_id: a.p_customer, customer_name: "", lines, subtotal_cents: sub, taxed: a.p_taxed, tax_rate: rate, tax_cents: tax, total_cents: total, taxable_cents: a.p_taxed ? taxable : 0, exempt_reason: a.p_taxed ? "" : a.p_exempt_reason, exempt_note: "", terms_days: 0, due_on: null, sold_on: a.p_day, counter_sale_id: null, rung_by: a.p_by, rung_by_name: a.p_by_name, note: a.p_note, work_order_id: null, voided_at: null, voided_by: "", void_reason: "", created_at: NOW() });
      for (const p of a.p_payments) db.fittings_pos_payments.push({ id: Math.max(0, ...db.fittings_pos_payments.map((x) => x.id)) + 1, dealer_id: a.p_dealer, sale_id: id, kind: p.kind, amount_cents: p.amount_cents, ref: p.ref ?? "", on_account: false, taken_by: a.p_by, taken_by_name: a.p_by_name, drawer_id: null, created_at: NOW() });
      return { id, subtotal_cents: sub, tax_cents: tax, tax_rate: rate, total_cents: total, paid_cents: paid, owed_cents: total - paid, due_on: null, oversold: [] };
    };
    db.fittings_private_config.push({ key: `service:${MCD}`, value: { labor_rate_cents: 9500, tax_labor: true }, updated_at: NOW() });
    // (Saved before labor tax was taken out: the old switch is ignored.)
    await openCounter(S);
    t = await pos(S);
    check("once switched on, a new sale offers labor and another charge", t.includes("Add labor") && t.includes("Add another charge") && t.includes("Find a part to start the sale, or add labor or another charge."), t.slice(0, 400));
    const ringBefore = db.fittings_onhand.find((x) => x.product_id === "ring" && x.location_id === MSHOP).qty;
    await scan(S, "OR-5");
    await clickText("Add labor", S); await sleep(300);
    t = await pos(S);
    check("the labor form says the shop rate and that labor never has sales tax", t.includes("Rate for an hour, in dollars (blank: the shop rate, $95.00)") && t.includes("No sales tax is added to labor."), t.slice(-600));
    await clickText("Add this labor", S); await sleep(200);
    check("labor needs to say what the work was", (await pos(S)).includes("Say what the work was."));
    await byLabel(S, "What was the work?", "Hook up a trailer plug"); await byLabel(S, "Hours", "1.5");
    await clickText("Add this labor", S); await sleep(300);
    await clickText("Add another charge", S); await sleep(300);
    await byLabel(S, "What is it for?", "Shop supplies"); await byLabel(S, "Price of one, in dollars", "5");
    await S.evaluate(() => [...document.querySelectorAll(".pos .pos-check")].find((x) => x.innerText.includes("Figure sales tax on this charge")).querySelector("input").click());
    await clickText("Add this charge", S); await sleep(300);
    t = await pos(S);
    check("the charges are on the sale with what each comes to, and the tax only on the part and the supplies", t.includes("Labor: Hook up a trailer plug 1.5 hr at $95.00 an hour · no sales tax $142.50") && t.includes("Shop supplies 1 at $5.00 · taxed $5.00") && t.includes("Labor $142.50") && t.includes("Other charges $5.00") && t.includes("Sales tax (7.25% on $5.50) $0.40") && t.includes("Total $148.40"), t.slice(-700));
    await clickText("Take payment", S); await sleep(400);
    await clickText("Finish sale", S); await sleep(1200);
    const sale = db.fittings_pos_sales.at(-1);
    check("the sale goes through with the charges on it and the part off the shelf", db.fittings_pos_sales.length === before + 1 && sale.total_cents === 14840 && sale.taxable_cents === 550 && sale.lines.map((l) => l.kind).join() === "part,labor,other" && sale.lines[1].tech_name === "Doc" && sale.lines[1].price_cents === 9500 && db.fittings_onhand.find((x) => x.product_id === "ring" && x.location_id === MSHOP).qty === ringBefore - 1, JSON.stringify(sale.lines));
    t = await pos(S);
    check("the receipt lists the work and parts, with labor and other charges in the totals", t.includes("Work and parts") && t.includes("Labor: Hook up a trailer plug") && t.includes("Shop supplies") && t.includes("Labor $142.50") && t.includes("Other charges $5.00") && t.includes("Sales tax (7.25% on $5.50)"), t.slice(0, 700));
    check("ringing charges goes on the dealer's record", events("pos_sale").at(-1).detail.charges?.length === 2);
    // A worker: labor only at the shop rate, and no way to waive a charge.
    const K = await signIn("kim@mccormick.example", 390);
    r = await post(K, { action: "pos.sale", location_id: MSHOP, lines: [], charges: [{ kind: "labor", description: "Diagnose", qty: "0.5", price: "200", no_charge: true }], taxed: false, exempt_reason: "farm", payments: [{ kind: "cash", amount_cents: 4750 }], expect_total_cents: 4750 });
    const k = db.fittings_pos_sales.at(-1);
    check("a worker's labor goes on at the shop rate and can't be waived, whatever is sent", r.status === 200 && k.total_cents === 4750 && k.lines[0].price_cents === 9500 && k.lines[0].no_charge === false && k.lines[0].tech_name === "Kim", JSON.stringify(r.body?.message ?? k.lines));
    r = await post(K, { action: "pos.sale", location_id: MSHOP, lines: [], charges: [{ kind: "other", description: "", qty: "1", price: "5" }], taxed: false, exempt_reason: "farm", payments: [] });
    check("a charge with nothing written is refused in plain words", r.status === 400 && r.body.message === "Say what the charge is for.");
    db.fittings_private_config.find((c) => c.key === `service:${MCD}`).value.labor_rate_cents = 0;
    r = await post(K, { action: "pos.sale", location_id: MSHOP, lines: [], charges: [{ kind: "labor", description: "Diagnose", qty: "1" }], taxed: false, exempt_reason: "farm", payments: [] });
    check("with no labor rate set, a worker's labor is refused and says where a manager sets it", r.status === 400 && r.body.message === "A manager needs to set the shop's labor rate first, under Service, Service settings.", JSON.stringify(r.body));
    db.fittings_private_config.find((c) => c.key === `service:${MCD}`).value.labor_rate_cents = 9500;
    await K.close();
  }

  // ---- Test shops (supabase/add-test-shops.sql).
  const NOTICE = "This is a test shop. Nothing sold or counted here is real.";
  check("a real dealer's page carries no test shop notice", !(await text(S)).includes(NOTICE));
  db.fittings_dealers.find((d) => d.id === MCD).is_test = true;
  await S.goto("about:blank"); await S.goto(APP + "/dealer#home", { waitUntil: "networkidle0" }); await sleep(700);
  t = await text(S);
  check("a test shop says so at the top of the dealer page", t.includes(NOTICE) && t.indexOf(NOTICE) < t.toLowerCase().indexOf("mccormick diesel"), t.slice(0, 200));
  await openCounter(S);
  check("and on the counter", (await text(S)).includes(NOTICE) && (await text(S)).includes("New sale"));
  fit = await S.evaluate(() => { const e = document.querySelector(".po-test"); const c = getComputedStyle(e); return { size: parseFloat(c.fontSize), role: e.getAttribute("role") }; });
  check("the notice is readable text, marked as a note", fit.size >= 16 && fit.role === "note", JSON.stringify(fit));
  await S.screenshot({ path: shotPath("test-shop-notice") });
  r = await S.evaluate(async () => (await (await fetch("/api/dealer")).json()).data.dealer);
  check("the page data marks it as a test shop", r.test === true && r.name === "McCormick Diesel", JSON.stringify(r));
} catch (e) { console.log("ERROR", e); failed++; }
finally {
  await browser.close();
  process.kill(-next.pid); supabase.close(); claude.close();
  console.log(failed ? `${failed} FAILED` : "ALL PASSED"); process.exit(failed ? 1 : 0);
}
