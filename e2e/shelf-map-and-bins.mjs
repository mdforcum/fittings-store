// Browser test: counting, put-away and the dealer's own shelf map, with each shop keeping its own bin for a part (supabase/add-part-bins.sql).
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import http from "node:http";
import puppeteer from "puppeteer-core";
import { supabase, db, rpcs, PKS, log } from "./fake.mjs";
import { ROOT, CHROME, shotPath, qrVideo } from "./fake.mjs";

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

try {
  const K = await (await browser.createBrowserContext()).newPage();
  await K.setViewport({ width: 390, height: 844 }); K.on("pageerror", (e) => console.log("[pageerror]", e.message));
  await sign(K, "kim@mccormick.example");
  await K.goto(APP + "/dealer#stock", { waitUntil: "networkidle0" }); await K.waitForSelector(".ds"); await sleep(500);
  check("the Stock tab offers Count bin by bin", (await text(K)).includes("Count bin by bin"));
  await clickText("Count bin by bin", K); await K.waitForSelector(".dc-progress"); await sleep(300);
  let t = await dc(K);
  check("it opens with how far the shop has got", t.includes("0 of 5 bins counted in the last 30 days."), t.slice(0, 400));
  check("it names the first bin to count", t.includes("Start with: M-1 · Aisle M, Bin 1") && (await K.evaluate(() => [...document.querySelectorAll(".dc-next button")].map((b) => b.innerText.trim()).join("|"))) === "Count bin M-1", t.slice(0, 400));
  check("a worker isn't offered the how-often setting", (await K.$("#dc-days")) === null);
  await K.evaluate(() => document.querySelector(".dc-all summary").click()); await sleep(200);
  const rows = await K.evaluate(() => [...document.querySelectorAll(".dc-all li")].map((li) => li.querySelector("span").innerText.replace(/\s+/g, " ").trim()));
  check("all bins are listed in walking order, then the parts with no bin", rows.join(" | ") === "M-1 · Aisle M, Bin 1 · 1 part Not counted yet | M-2 · Aisle M, Bin 2 · 2 parts Not counted yet | M-3 · Aisle M, Bin 3 · 0 parts Not counted yet | M-4 · Aisle M, Bin 4 · 0 parts Not counted yet | No bin · Parts with no bin yet · 2 parts Not counted yet", rows.join(" | "));
  check("another dealer's bins aren't in the walk", !t.includes("A-3"));

  // ---- Scan a bin.
  await scanCode(K, "Q-9");
  check("a code that isn't a bin says so", (await dc(K)).includes("No bin on your shelf map has the code Q-9. Check the label, or tap the bin in the list."));
  await scanCode(K, "m-2");
  t = await dc(K);
  check("scanning a bin's code opens that bin", t.toUpperCase().startsWith("COUNTING BIN M-2") && t.includes("Aisle M, Bin 2"), t.slice(0, 200));
  check("its parts are listed with empty boxes and no old numbers", (await partsShown(K)).join("|") === "N-8 Tube nut=|OR-5 O-ring=" && !/\b(20|7)\b/.test(await K.evaluate(() => document.querySelector(".dc-parts").innerText)), (await partsShown(K)).join("|"));
  check("the page says the count is a fresh one", t.includes("The old number isn't shown, so your count is a fresh one. Leave a box blank to skip that part; type 0 if there are none."));
  check("the first box is ready to type in", (await active(K)) === "dc-c-nut", await active(K));
  await K.keyboard.type("7"); await K.keyboard.press("Enter"); await sleep(100);
  check("Enter moves to the next part", (await active(K)) === "dc-c-ring", await active(K));
  await K.keyboard.type("18"); await K.keyboard.press("Enter"); await sleep(100);
  check("after the last part, Enter lands on Save", (await active(K)) === "dc-save" && (await K.evaluate(() => document.querySelector("#dc-save").innerText.trim())) === "Save this bin (2 of 2 counted)", await active(K));
  let fit = await K.evaluate(() => ({ wide: document.documentElement.scrollWidth > window.innerWidth + 1, tap: Math.min(...[...document.querySelectorAll(".dc .btn, .dc input")].map((b) => b.getBoundingClientRect().height)), font: parseFloat(getComputedStyle(document.querySelector(".dc-parts input")).fontSize) }));
  check("the count screen fits a phone with big boxes", !fit.wide && fit.tap >= 48 && fit.font >= 18, JSON.stringify(fit));
  await K.screenshot({ path: shotPath("count-bin-phone") });
  await K.keyboard.press("Enter"); await K.waitForSelector(".dc-done"); await sleep(300);
  t = await dc(K);
  check("saving says what matched and what changed", t.includes("Bin M-2 saved. 1 count matched, 1 count changed.") && t.includes("O-ring: was 20, now 18"), t.slice(0, 500));
  check("the shelf count is updated", onhand("ring", MSHOP) === 18 && onhand("nut", MSHOP) === 7);
  check("the bin goes on the record as counted, under Kim's name", events("bin_counted").length === 1 && events("bin_counted")[0].user_name === "Kim" && JSON.stringify(events("bin_counted")[0].detail) === JSON.stringify({ bin_id: MB2, bin: "M-2", parts: 2, changed: 1, held: 0 }) && events("bin_counted")[0].location_id === MSHOP, JSON.stringify(events("bin_counted")[0]));
  check("the change itself is on the record too", events("count").some((e) => e.detail.name === "O-ring" && e.detail.from === 20 && e.detail.to === 18 && e.user_name === "Kim"));
  check("progress moves on and the next bin is named", t.includes("1 of 5 bins counted in the last 30 days.") && t.includes("Next: M-3 · Aisle M, Bin 3"), t.slice(0, 600));
  await K.screenshot({ path: shotPath("count-list-phone") });

  // ---- An empty bin, with something in it that isn't on the list.
  await clickText("Count bin M-3", K); await sleep(300);
  t = await dc(K);
  check("an empty bin says so and offers to save it as empty", t.includes("No part is kept in this bin on your shelf map.") && (await K.evaluate(() => document.querySelector("#dc-save").innerText.trim())) === "Save as counted: empty", t.slice(0, 300));
  await scanCode(K, "H-1");
  check("scanning a part that isn't on the list adds it", (await partsShown(K)).join("|") === "H-1 Hose end · not on this bin's list=" && (await dc(K)).includes("Hose end isn't on the list for this bin. It's added below: type how many are here.") && (await active(K)) === "dc-c-hose", (await partsShown(K)).join("|"));
  check("it says the part's own bin doesn't move", (await dc(K)).includes("A part added here keeps its own bin on the shelf map. To move it for good, change its bin in Shop layout."));
  await K.keyboard.type("3"); await clickHas("Save this bin", K); await K.waitForSelector(".dc-done"); await sleep(300);
  check("a matching count of an added part saves the bin", (await dc(K)).includes("Bin M-3 saved. 1 count matched.") && onhand("hose", MSHOP) === 3 && events("bin_counted").at(-1).detail.bin === "M-3");
  await clickText("Count bin M-4", K); await sleep(300);
  await clickText("Save as counted: empty", K); await K.waitForSelector(".dc-done"); await sleep(300);
  check("an empty bin is saved as counted", (await dc(K)).includes("Bin M-4 saved. Nothing to count here.") && JSON.stringify(events("bin_counted").at(-1).detail) === JSON.stringify({ bin_id: MB4, bin: "M-4", parts: 0, changed: 0, held: 0 }));

  // ---- Parts with no bin; a worker's big change waits for a manager.
  t = await dc(K);
  check("after the last bin, the parts with no bin are next", t.includes("Next: Parts with no bin") && (await K.evaluate(() => document.querySelector(".dc-next button").innerText.trim())) === "Count them", t.slice(0, 500));
  await clickText("Count them", K); await sleep(300);
  check("they are listed in part number order", (await partsShown(K)).join("|") === "2603-08 JIC tee=|H-1 Hose end=" && (await dc(K)).toUpperCase().startsWith("COUNTING PARTS WITH NO BIN"), (await partsShown(K)).join("|"));
  await typeCount(K, "hose", "40");
  check("a blank box shows in the tally", (await K.evaluate(() => document.querySelector("#dc-save").innerText.trim())) === "Save this bin (1 of 2 counted)");
  await clickHas("Save this bin", K); await K.waitForSelector(".dc-done"); await sleep(300);
  t = await dc(K);
  check("a worker's big change waits for a manager, and the page says why", t.includes("Parts with no bin saved. 1 count is waiting for a manager, 1 part was left as it was.") && t.includes("Hose end: you counted 40. It stays at 3 until a manager says yes, because the change is more than 5."), t.slice(0, 600));
  check("the shelf is untouched until then", onhand("hose", MSHOP) === 3 && onhand("tee", MSHOP) === 2 && db.fittings_count_requests.some((r) => r.product_id === "hose" && r.status === "pending" && r.to_qty === 40 && r.asked_name === "Kim"));
  check("the record shows the held count", JSON.stringify(events("bin_counted").at(-1).detail) === JSON.stringify({ bin_id: `loose:${MSHOP}`, bin: "", parts: 1, changed: 0, held: 1 }));

  // ---- Inside a bin: wrong labels, jumping to a part, leaving.
  await clickText("Count bin M-1", K); await sleep(300);
  await scanCode(K, "M-2");
  check("another bin's label inside a bin is called out", (await dc(K)).includes("That's Bin M-2. Save or leave Bin M-1 first.") && (await dc(K)).toUpperCase().startsWith("COUNTING BIN M-1"));
  await scanCode(K, "M-1");
  check("this bin's own label is fine", (await dc(K)).includes("You're already counting Bin M-1."));
  await scanCode(K, "IK-2");
  check("scanning a part on the list jumps to its box", (await active(K)) === "dc-c-kit" && (await partsShown(K)).join("|") === "IK-2 Injector seal kit=");
  await scanCode(K, "NOPE-77");
  check("a part nobody knows is turned down", (await dc(K)).includes("No part matches that. Check the number."));
  await typeCount(K, "kit", "4x.5");
  check("the count box takes numbers only", (await K.evaluate(() => document.querySelector("#dc-c-kit").value)) === "45");
  const before = events("bin_counted").length;
  await clickText("Leave without saving", K); await sleep(300);
  t = await dc(K);
  check("leaving saves nothing", onhand("kit", MSHOP) === 10 && events("bin_counted").length === before && t.includes("4 of 5 bins counted in the last 30 days."), t.slice(0, 300));
  check("the one bin left is next", t.includes("M-1 · Aisle M, Bin 1"));

  // ---- It is all still there after a reload, from the record.
  await openCount(K);
  t = await dc(K);
  check("progress comes back from the record", t.includes("4 of 5 bins counted in the last 30 days.") && t.includes("Start with: M-1"), t.slice(0, 400));
  await K.evaluate(() => document.querySelector(".dc-all summary").click()); await sleep(200);
  const after = await K.evaluate(() => [...document.querySelectorAll(".dc-all li")].map((li) => li.querySelector("span").innerText.replace(/\s+/g, " ").trim()));
  check("each bin says when it was counted and by whom", after[0].endsWith("Not counted yet") && after[1].endsWith("Counted today by Kim") && after[4].endsWith("Counted today by Kim"), after.join(" | "));
  await clickText("Back to my stock", K); await sleep(400);
  check("back on the Stock list, the new count shows", (await text(K)).includes("On your shelf: 18"));

  // ---- What a count can't do.
  let r = await post(K, { action: "stock.count", location_id: MSHOP, bin_id: BIN, lines: [] });
  check("a bin at someone else's shop can't be marked counted", r.status === 403 && r.body.message === "That bin isn't on this location's shelf map.", JSON.stringify(r));
  r = await post(K, { action: "stock.count", location_id: MAIN, bin_id: BIN, lines: [] });
  check("nor can a count be saved at someone else's location", r.status === 403, JSON.stringify(r));
  r = await post(K, { action: "stock.count", location_id: MSHOP, bin_id: `loose:${MAIN}`, lines: [] });
  check("nor the no-bin stop of another location", r.status === 403 && events("bin_counted").length === before, JSON.stringify(r));
  r = await post(K, { action: "stock.count", location_id: MSHOP, lines: [] });
  check("an empty save with no bin is still turned down", r.status === 400 && r.body.message === "There's nothing to save.");
  r = await post(K, { action: "count.days.save", days: 7 });
  check("a worker can't change how often bins are counted", r.status === 403 && config(`count_days:${MCD}`) === undefined, JSON.stringify(r));

  // ---- The manager: counts never wait, and sets how often.
  await S.setViewport({ width: 1000, height: 900 });
  await sign(S, "doc@mccormick.example");
  await openCount(S);
  check("a manager is offered the how-often setting", (await S.evaluate(() => [...document.querySelector("#dc-days").options].map((o) => o.text).join("|"))) === "7 days|30 days|60 days|90 days|180 days|365 days" && (await S.evaluate(() => document.querySelector("#dc-days").value)) === "30");
  await clickText("Count bin M-1"); await sleep(300);
  await typeCount(S, "kit", "0"); await clickHas("Save this bin"); await S.waitForSelector(".dc-done"); await sleep(300);
  t = await dc(S);
  check("a manager's big change saves right away", t.includes("Bin M-1 saved. 1 count changed.") && t.includes("Injector seal kit: was 10, now 0") && onhand("kit", MSHOP) === 0, t.slice(0, 400));
  check("with every bin done, nothing is due", t.includes("5 of 5 bins counted in the last 30 days.") && t.includes("Every bin here has been counted in the last 30 days. Nothing is due."), t.slice(0, 600));
  // M-2 was really counted ten days ago.
  for (const e of events("bin_counted")) if (e.detail.bin === "M-2") e.created_at = new Date(Date.now() - 10 * 86400_000).toISOString();
  await openCount(S);
  await S.select("#dc-days", "7"); await sleep(700);
  t = await dc(S);
  check("the manager sets how often, kept for this dealer", JSON.stringify(config(`count_days:${MCD}`)) === JSON.stringify({ days: 7 }) && t.includes("Every bin is now due once every 7 days."), JSON.stringify(config(`count_days:${MCD}`)));
  check("a bin counted longer ago than that is due again", t.includes("4 of 5 bins counted in the last 7 days.") && t.includes("Start with: M-2"), t.slice(0, 500));
  await S.evaluate(() => document.querySelector(".dc-all summary").click()); await sleep(200);
  check("and the list says so", (await S.evaluate(() => [...document.querySelectorAll(".dc-all li")].map((li) => li.innerText.replace(/\s+/g, " ")).join(" | "))).includes("Counted 10 days ago by Kim, due again"));
  await S.goto(APP + "/dealer#home", { waitUntil: "networkidle0" }); await sleep(500);
  await clickText("Show the last 60"); await sleep(600);
  t = await text();
  check("Who did what lists the bin counts in plain words", t.includes("Kim counted bin M-2: 2 parts, 1 changed") && t.includes("Kim counted bin M-4: empty") && t.includes("Kim counted the parts with no bin: 1 part, 1 waiting for a manager") && t.includes("Doc counted bin M-1: 1 part, 1 changed"), t.slice(t.toUpperCase().indexOf("WHO DID WHAT"), t.toUpperCase().indexOf("WHO DID WHAT") + 500));
  check("the held count is waiting for the manager on Home", t.includes("Kim counted 40 (it was 3)"));

  // ---- Put parts in bins by scan.
  const spotOf = (id) => binAt(id, MSHOP);
  const pa = (P) => P.evaluate(() => document.querySelector("#pa-title")?.closest("section").innerText.replace(/\s+/g, " ").trim() ?? "");
  const paScan = async (P, code) => { await P.focus("#pa-code"); await P.keyboard.type(code, { delay: 2 }); await P.keyboard.press("Enter"); await sleep(900); };
  await K.goto("about:blank"); await K.goto(APP + "/dealer#stock", { waitUntil: "networkidle0" }); await K.waitForSelector(".ds"); await sleep(500);
  await clickText("Put parts in bins", K); await K.waitForSelector("#pa-code"); await sleep(300);
  t = await pa(K);
  check("the Stock tab opens Put parts in bins, with no bin picked", t.includes("No bin picked yet.") && t.includes("This sets where a part lives; it doesn't change any count.") && t.includes("Tap a bin instead (4)"), t.slice(0, 400));
  const before2 = { hose: onhand("hose", MSHOP), ring: onhand("ring", MSHOP) };
  await paScan(K, "H-1");
  check("a part scanned before a bin asks for the bin first", (await pa(K)).includes("Scan or tap a bin first, then the part.") && spotOf("hose") === null);
  await paScan(K, "m-3");
  check("scanning a bin's label picks the bin to fill", (await pa(K)).includes("Now filling bin M-3. Scan each part that lives here.") && (await pa(K)).includes("Filling bin M-3"));
  await paScan(K, "H-1");
  check("scanning a part gives it that bin", spotOf("hose") === MB3 && (await pa(K)).includes("Hose end is now in bin M-3."), await pa(K));
  check("it goes on the record under Kim's name", events("put_away").length === 1 && events("put_away")[0].user_name === "Kim" && events("put_away")[0].detail.bin === "M-3" && events("put_away")[0].detail.was === null && events("put_away")[0].location_id === MSHOP, JSON.stringify(events("put_away")[0]));
  await paScan(K, "OR-5");
  check("a part moved from another bin says where it was", spotOf("ring") === MB3 && (await pa(K)).includes("O-ring is now in bin M-3 (it was in M-2)."));
  await paScan(K, "OR-5");
  check("scanning it again changes nothing and isn't recorded twice", (await pa(K)).includes("O-ring was already in bin M-3.") && events("put_away").length === 2);
  await paScan(K, "2603-08");
  check("a part binned at another shop gets its own bin here too", spotOf("tee") === MB3 && (await pa(K)).includes("JIC tee is now in bin M-3.") && !(await pa(K)).includes("another shop"), await pa(K));
  check("and its bin at the other shop is left alone", binAt("tee", MAIN) === BIN && db.fittings_products.find((p) => p.id === "tee").spot_id === BIN);
  check("the record says it had no bin here before", events("put_away").at(-1).detail.product_id === "tee" && events("put_away").at(-1).detail.was === null && events("put_away").at(-1).location_id === MSHOP, JSON.stringify(events("put_away").at(-1)));
  await paScan(K, "NOPE-77");
  check("a code nobody knows is turned down", (await pa(K)).includes("Nothing here has the code NOPE-77."));
  await paScan(K, "M-4");
  await paScan(K, "N-8");
  check("scanning the next bin moves on, and parts go there", spotOf("nut") === MB4 && (await pa(K)).includes("Tube nut is now in bin M-4 (it was in M-2)."));
  check("putting parts away never changes a count", onhand("hose", MSHOP) === before2.hose && onhand("ring", MSHOP) === before2.ring);
  r = await post(K, { action: "bin.assign", product_id: "hose", bin_id: BIN });
  check("a part can't be put in another dealer's bin", r.status === 403 && r.body.message === "That bin isn't on your shelf map." && spotOf("hose") === MB3, JSON.stringify(r));
  fit = await K.evaluate(() => ({ wide: document.documentElement.scrollWidth > window.innerWidth + 1, tap: Math.min(...[...document.querySelectorAll(".dc .btn, .dc input")].map((b) => b.getBoundingClientRect().height)) }));
  check("put-away fits a phone with 48px targets", !fit.wide && fit.tap >= 48, JSON.stringify(fit));
  await K.screenshot({ path: shotPath("putaway-phone") });
  await clickText("Back to my stock", K); await sleep(300); await clickText("Count bin by bin", K); await K.waitForSelector(".dc-progress"); await sleep(300);
  await K.evaluate(() => document.querySelector(".dc-all summary").click()); await sleep(200);
  const walk = await K.evaluate(() => [...document.querySelectorAll(".dc-all li")].map((li) => li.querySelector("span").innerText.replace(/\s+/g, " ").trim().split(" Counted")[0].split(" Not counted")[0]));
  check("the count walk follows the new bins", walk.includes("M-3 · Aisle M, Bin 3 · 3 parts") && walk.includes("M-4 · Aisle M, Bin 4 · 1 part") && walk.includes("M-2 · Aisle M, Bin 2 · 0 parts"), walk.join(" | "));

  // ---- Each shop's own bin shows where that shop works.
  await K.goto("about:blank"); await K.goto(APP + "/dealer", { waitUntil: "networkidle0" }); await K.waitForSelector(".po-tabs"); await sleep(600);
  r = await post(K, { action: "lookup.index" });
  const idxBins = (r.body.result?.index ?? r.body.result)?.bins ?? [];
  check("the dealer's part finder knows its own bin for the tee, and nobody else's", idxBins.some((b) => b.code === "M-3" && b.product_ids.includes("tee")) && !idxBins.some((b) => b.code === "A-3"), JSON.stringify(idxBins).slice(0, 300));
  // An order for a tee filled from McCormick's shelf: the pull list shows McCormick's bin.
  order(5050, { paidHoursAgo: 1, items: [tee(1)], from: MSHOP });
  await K.goto("about:blank"); await K.goto(APP + "/dealer#open", { waitUntil: "networkidle0" }); await K.waitForSelector(".po-card"); await sleep(700);
  t = await card(K, 5050);
  check("a pull list shows the bin at the shop filling the order", t.includes("M-3") && !t.includes("A-3"), t.slice(0, 400));

  // ---- "Find it in our shop" means the shop whose store it is.
  const shelfOf = async (path, host) => { const html = await (await fetch(APP + path, host ? { headers: { "x-forwarded-host": host } } : {})).text(); return { main: html.includes("A-3"), mcd: html.includes("M-3") }; };
  let seen = await shelfOf("/part/tee");
  check("the main store's part page shows Backroad Iron's bin, never a dealer's", seen.main && !seen.mcd, JSON.stringify(seen));
  Object.assign(db.fittings_storefronts[0], { live: true, stock_scope: "network" });
  seen = await shelfOf("/part/tee", "parts.mccormickdiesel.example");
  Object.assign(db.fittings_storefronts[0], { live: false, stock_scope: "own" });
  check("a dealer's storefront shows that dealer's own bin", seen.mcd && !seen.main, JSON.stringify(seen) + " " + log.filter((l) => /dealer_bins|storefronts|dealer_stock|pool_stock/.test(l)).slice(-6).join(" ; "));

  // ---- Back office: the shelf map places a part once per shop.
  const A = await browser.newPage(); await A.setViewport({ width: 1280, height: 900 }); A.on("pageerror", (e) => console.log("[pageerror]", e.message));
  await A.goto(APP + "/admin", { waitUntil: "networkidle0" }); await A.waitForSelector("#pw"); await A.type("#pw", "test-pass"); await A.keyboard.press("Enter"); await sleep(1900);
  const spotsApi = (body) => A.evaluate(async (b) => { const r = b ? await fetch("/api/spots", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) }) : await fetch("/api/spots", { cache: "no-store" }); return { status: r.status, ...(await r.json()) }; }, body);
  let sp = await spotsApi();
  check("the back office sees one bin per shop for the tee", sp.per_shop === true && sp.placed.filter((p) => p.id === "tee").map((p) => p.spot_id).sort().join() === [BIN, MB3].sort().join(), JSON.stringify(sp.placed));
  await A.goto("about:blank"); await A.goto(APP + "/admin#spots", { waitUntil: "networkidle0" }); await sleep(1500);
  if (!(await A.$("#sp-find"))) { await A.evaluate(() => [...document.querySelectorAll("a, button")].find((b) => /shelf map|where parts sit|spots/i.test(b.innerText))?.click()); await sleep(1500); }
  await A.waitForSelector("#sp-find");
  check("the shelf map page asks which shop's map", (await A.$("#sp-map")) !== null && (await A.evaluate(() => document.querySelector("#sp-map").closest(".panel").innerText)).includes("Each shop has its own bin for an item."));
  await A.type("#sp-find", "2603"); await sleep(400);
  const sel = () => A.evaluate(() => { const s = document.querySelector(".panel .hs-list select"); return { value: s.value, options: [...s.options].map((o) => o.innerText.trim()), hint: s.closest("li").querySelector(".hint")?.innerText ?? "" }; });
  let st = await sel();
  check("on the first shelf map the tee shows that shop's bin, and only that shop's bins to pick from", st.value === BIN && st.options.every((o) => !o.startsWith("M")) && st.options[0] === "Not placed on this shelf map" && st.hint.includes("Also kept at: M-3"), JSON.stringify(st));
  await A.select("#sp-map", MTOP); await sleep(300);
  st = await sel();
  check("switching the shelf map shows the other shop's bin for the same part", st.value === MB3 && st.options.slice(1).every((o) => o.startsWith("M")) && st.hint.includes("Also kept at: A-3"), JSON.stringify(st));
  await A.select(".panel .hs-list select", MB4); await sleep(1200);
  check("moving it on one shelf map leaves the other shop's bin alone", binAt("tee", MSHOP) === MB4 && binAt("tee", MAIN) === BIN && (await sel()).value === MB4);
  await A.select(".panel .hs-list select", ""); await sleep(1200);
  check("taking it off one shelf map leaves the other", binAt("tee", MSHOP) === null && binAt("tee", MAIN) === BIN && db.fittings_products.find((p) => p.id === "tee").spot_id === BIN);
  sp = await spotsApi({ action: "spot.delete", id: BIN });
  check("a bin with a part in it can't be removed", sp.status === 400 && /2 items sit here/.test(sp.message), JSON.stringify(sp));
  fit = await A.evaluate(() => Math.min(...[...document.querySelectorAll("#sp-map, #sp-find, .panel .hs-list select")].map((b) => b.getBoundingClientRect().height)));
  check("the shelf map controls are 48px tall", fit >= 48, String(fit));
  await A.screenshot({ path: shotPath("spots-per-shop"), fullPage: true });
  await A.close();

  // ---- My shelf map: the dealer manages its own aisles and bins.
  const dm = (P) => P.evaluate(() => document.querySelector(".dm")?.innerText.replace(/\s+/g, " ").trim() ?? "");
  const openMap = async (P, label) => { await P.goto("about:blank"); await P.goto(APP + "/dealer#stock", { waitUntil: "networkidle0" }); await P.waitForSelector(".ds"); await sleep(400); await clickText(label, P); await P.waitForSelector(".dm"); await sleep(600); };
  const rowBtn = async (P, code, label) => { await P.evaluate((code, label) => { const li = [...document.querySelectorAll(".dm-tree li")].find((l) => l.querySelector(".mono").innerText.trim() === code); [...li.querySelectorAll("button")].find((b) => b.innerText.trim() === label).click(); }, code, label); await sleep(500); };
  const fill = async (P, sel, v) => { await P.evaluate((sel) => document.querySelector(sel).select(), sel); await P.type(sel, v); };
  const under = (parent) => db.fittings_shelf_spots.filter((x) => x.parent_id === parent).map((x) => x.code).sort((a, b) => Number(a) - Number(b)).join(",");
  await openMap(K, "See my shelf map");
  t = await dm(K);
  check("a worker can look at the shelf map but not change it", t.includes("A manager can change it.") && t.includes("M-1") && !t.includes("Add inside") && !t.includes("A-3"), t.slice(0, 300));
  r = await post(K, { action: "map.save", parent_id: MTOP, level: "Bin", code: "9", label: "" });
  check("a worker's change is refused", r.status === 403 && r.body.message === "Only a manager can change the shelf map.", JSON.stringify(r));

  await S.setViewport({ width: 390, height: 844 });
  await openMap(S, "Set up my shelf map");
  t = await dm(S);
  check("the manager sees only this dealer's own shelf map, with part counts", t.includes("Add, rename, move or remove") && t.includes("M-3") && t.includes("2 parts") && !t.includes("A-3"), t.slice(0, 400));
  await rowBtn(S, "M", "Add inside");
  await fill(S, "#dm-code", "10"); await fill(S, "#dm-count", "3"); await sleep(200);
  check("a row of bins says what it will add before saving", (await dm(S)).includes("This adds 3: 10 to 12."), (await dm(S)).slice(0, 500));
  await clickText("Save", S); await sleep(1200);
  t = await dm(S);
  check("a row of bins is added in one go", under(MTOP) === "1,2,3,4,10,11,12" && t.includes("Added 3 spots: M-10 to M-12. Print labels for them."), under(MTOP) + " " + t.slice(0, 300));
  check("it goes on the record under the manager's name", events("map_added").length === 1 && events("map_added")[0].user_name === "Doc" && events("map_added")[0].detail.n === 3 && events("map_added")[0].location_id === MSHOP, JSON.stringify(events("map_added")));
  await rowBtn(S, "M", "Add inside");
  await fill(S, "#dm-code", "12"); await clickText("Save", S); await sleep(900);
  check("a code already used there is refused in plain words", (await dm(S)).includes("Code 12 is already used there. Pick another.") && under(MTOP) === "1,2,3,4,10,11,12");
  await clickText("Cancel", S); await sleep(200);
  await rowBtn(S, "M-10", "Change");
  await fill(S, "#dm-code", "20"); await fill(S, "#dm-label", "Hose ends"); await sleep(200);
  check("a change shows how the label will read", (await dm(S)).includes("Shows as: Aisle M, Hose ends · Code M-20"), (await dm(S)).slice(0, 600));
  await clickText("Save", S); await sleep(1200);
  t = await dm(S);
  check("a bin can be renamed and recoded", under(MTOP) === "1,2,3,4,11,12,20" && t.includes("Saved as M-20. Print a new label if the code changed.") && t.includes("Hose ends M-20"), t.slice(0, 300));
  await rowBtn(S, "M-3", "Remove");
  check("removing asks first", (await dm(S)).includes("Remove M-3 for good?"));
  await clickText("Yes, remove it", S); await sleep(1000);
  check("a bin with parts in it can't be removed", (await dm(S)).includes("2 parts sit here. Move them to another bin first.") && under(MTOP).includes("3"), (await dm(S)).slice(0, 300));
  await rowBtn(S, "M-11", "Remove"); await clickText("Yes, remove it", S); await sleep(1100);
  check("an empty bin is removed", under(MTOP) === "1,2,3,4,12,20" && (await dm(S)).includes("Removed M-11."), under(MTOP));
  r = await post(S, { action: "map.save", parent_id: AISLE, level: "Bin", code: "9", label: "" });
  const r2 = await post(S, { action: "map.remove", id: BIN });
  const r3 = await post(S, { action: "map.save", id: BIN, level: "Bin", code: "9", label: "" });
  check("another shop's shelf map can't be added to, changed or removed from", [r, r2, r3].every((x) => x.status === 403 && x.body.message === "That spot isn't on your shelf map.") && db.fittings_shelf_spots.some((x) => x.id === BIN && x.code === "3"), JSON.stringify([r, r2, r3]));
  // A second shop with no shelf map yet.
  const MEAST = crypto.randomUUID();
  db.fittings_locations.push(loc(MEAST, "McCormick east", "MCE", MCD));
  r = await post(S, { action: "map.load" });
  check("a shop with no shelf map is offered a code to start with", r.body.result.starts[MEAST] === "MCE" && !r.body.result.starts[MSHOP], JSON.stringify(r.body.result.starts));
  r = await post(S, { action: "map.save", location_id: MEAST, level: "Location", code: "MCE", label: "McCormick east" });
  check("the manager starts that shop's shelf map", r.status === 200 && db.fittings_shelf_spots.some((x) => x.location_id === MEAST && !x.parent_id && x.code === "MCE"), JSON.stringify(r).slice(0, 200));
  r = await post(S, { action: "map.save", location_id: MEAST, level: "Location", code: "MC2", label: "" });
  check("a shop has one shelf map", r.status === 400 && r.body.message === "That shop already has a shelf map. Add inside it.", JSON.stringify(r).slice(0, 200));
  r = await post(S, { action: "map.save", location_id: MAIN, level: "Location", code: "ZZ", label: "" });
  check("a map can't be started for someone else's shop", r.status === 403 && r.body.message === "Pick one of your shops.", JSON.stringify(r).slice(0, 200));
  db.fittings_shelf_spots = db.fittings_shelf_spots.filter((x) => x.location_id !== MEAST); db.fittings_locations = db.fittings_locations.filter((l) => l.id !== MEAST);
  fit = await S.evaluate(() => ({ wide: document.documentElement.scrollWidth > window.innerWidth + 1, tap: Math.min(...[...document.querySelectorAll(".dm .btn, .dm input, .dm select")].map((b) => b.getBoundingClientRect().height)), font: parseFloat(getComputedStyle(document.querySelector(".dm .hs-head strong")).fontSize) }));
  check("the shelf map fits a phone with 48px targets", !fit.wide && fit.tap >= 48, JSON.stringify(fit));
  await rowBtn(S, "M", "Add inside"); await sleep(200);
  fit = await S.evaluate(() => Math.min(...[...document.querySelectorAll(".dm .panel .btn, .dm .panel input")].map((b) => b.getBoundingClientRect().height)));
  check("so does its form", fit >= 48, String(fit));
  await S.screenshot({ path: shotPath("dealer-map-phone"), fullPage: true });
  await clickText("Cancel", S);
  r = await post(K, { action: "count.load" });
  check("new bins show up for counting and put-away right away", r.body.result.bins.some((b) => b.code === "M-12") && r.body.result.bins.some((b) => b.code === "M-20") && !r.body.result.bins.some((b) => b.code === "M-11"), r.body.result.bins.map((b) => b.code).join(","));
  await S.goto("about:blank"); await S.goto(APP + "/dealer#home", { waitUntil: "networkidle0" }); await sleep(600);
  await clickText("Show the last 60", S); await sleep(700);
  t = await text();
  check("Who did what tells the shelf map changes in plain words", t.includes("Doc added 3 spots to the shelf map: M-10 to M-12") && t.includes("Doc changed M-10 on the shelf map: it is now M-20") && t.includes("Doc removed M-11 from the shelf map"), t.slice(t.indexOf("Doc added"), t.indexOf("Doc added") + 300));

  // ---- The camera reads a bin's QR label on the count list.
  const cam = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ["--no-sandbox", "--disable-gpu", "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", `--use-file-for-fake-video-capture=${qrVideo("M-2")}`] });
  try {
    const C = await cam.newPage(); await C.setViewport({ width: 390, height: 844 }); C.on("pageerror", (e) => console.log("[pageerror]", e.message));
    await sign(C, "kim@mccormick.example"); await openCount(C);
    await clickText("Scan with camera", C);
    let opened = false; for (let i = 0; i < 60 && !opened; i++) { await sleep(250); opened = (await dc(C)).toUpperCase().startsWith("COUNTING BIN M-2"); }
    check("the camera reads a bin's QR label and opens that bin", opened && (await C.evaluate(() => !document.querySelector(".ls video"))), (await dc(C)).slice(0, 120));
  } finally { await cam.close(); }
} catch (e) { console.log("ERROR", e); failed++; }
finally {
  await browser.close();
  process.kill(-next.pid); supabase.close(); claude.close();
  console.log(failed ? `${failed} FAILED` : "ALL PASSED"); process.exit(failed ? 1 : 0);
}
