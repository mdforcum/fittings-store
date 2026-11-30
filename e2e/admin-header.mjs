// Browser test: the grouped back-office header.
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import puppeteer from "puppeteer-core";
import { supabase, db, PKS } from "./fake.mjs";
import { ROOT, CHROME, shotPath } from "./fake.mjs";

const APP = "http://localhost:3100";
const NOW = () => new Date().toISOString();
Object.assign(PKS, { fittings_dealers: ["id"], fittings_onhand: ["product_id", "location_id"], fittings_storefronts: ["id"], fittings_settlements: ["id"], fittings_zip_points: ["zip"] });
const BRI = crypto.randomUUID(), MCD = crypto.randomUUID(), MAIN = crypto.randomUUID(), MSHOP = crypto.randomUUID();
const loc = (id, name, code, dealer_id, zip, city) => ({ id, name, kind: "store", dealer_id, code, city, state: "IL", zip, ships: true, pickup: true, active: true, sort: 0, takes_routed: false, street1: "", street2: "", phone: "", created_at: NOW() });
Object.assign(db, {
  fittings_categories: [], fittings_xrefs: [], fittings_fitment: [], fittings_machines: [], fittings_machine_serials: [], fittings_documents: [], fittings_stock: [], fittings_surcharges: [], fittings_order_charges: [], fittings_core_returns: [], fittings_quote_requests: [], fittings_kit_items: [], fittings_shelf_spots: [], fittings_product_costs: [], fittings_holds: [], fittings_stock_moves: [], fittings_allocations: [], fittings_storefronts: [], fittings_settlements: [], fittings_alerts: [], fittings_shipments: [], fittings_returns: [], fittings_counter_sales: [], fittings_dealer_users: [],
  fittings_dealers: [{ id: BRI, name: "Backroad Iron", slug: "backroad-iron", created_at: NOW() }, { id: MCD, name: "McCormick Diesel", slug: "mccormick-diesel", created_at: NOW() }],
  fittings_locations: [loc(MAIN, "Main shop", "MAIN", BRI, "62565", "Shelbyville"), loc(MSHOP, "McCormick shop", "MCD", MCD, "61951", "Sullivan")],
});
Object.assign(db.fittings_settings[0], { default_location_id: MAIN, house_dealer_id: BRI, route_orders: false, route_cut_bps: 600, network_fee_bps: 200, storefront_fee_bps: 0 });
db.fittings_products = []; db.fittings_onhand = [];
await new Promise((r) => supabase.listen(54321, "127.0.0.1", r));
const BASE = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/proxy/i.test(k)));
const ENV = { ...BASE, NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321", NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test", SUPABASE_SECRET_KEY: "sb_secret_test", ADMIN_PASSWORD: "test-pass", NEXT_TELEMETRY_DISABLED: "1", NO_PROXY: "127.0.0.1,localhost", no_proxy: "127.0.0.1,localhost" };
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
const waitText = async (s, ms = 15000) => { try { await S.waitForFunction((t) => document.body.innerText.toLowerCase().includes(t.toLowerCase()), { timeout: ms }, s); return true; } catch { return false; } };
const groups = () => S.evaluate(() => [...document.querySelectorAll(".nav-groups button")].map((b) => b.innerText.replace(/\s+/g, " ").trim()));
const subs = () => S.evaluate(() => [...document.querySelectorAll(".nav-sub button")].map((b) => b.innerText.trim()));
const openGroup = () => S.evaluate(() => document.querySelector(".nav-groups [aria-current]")?.innerText.replace(/\s+/g, " ").trim() ?? "");
const openPage = () => S.evaluate(() => document.querySelector('.nav-sub [aria-current="page"]')?.innerText.trim() ?? "");
const h1 = () => S.evaluate(() => document.querySelector("main h1")?.innerText.trim().toLowerCase() ?? "");
const clickGroup = async (n) => { await S.evaluate((n) => [...document.querySelectorAll(".nav-groups button")].find((b) => b.innerText.trim().startsWith(n)).click(), n); await sleep(500); };
const clickSub = async (n) => { await S.evaluate((n) => [...document.querySelectorAll(".nav-sub button")].find((b) => b.innerText.trim().startsWith(n)).click(), n); await sleep(500); };
db.fittings_orders = db.fittings_orders ?? [];

try {
  await S.goto(APP + "/admin", { waitUntil: "networkidle0" });
  await S.type("#pw", "test-pass"); await S.keyboard.press("Enter"); await waitText("Inventory"); await sleep(500);
  const g = await groups();
  check("the header shows Home and five groups", g.join("|") === "Home|Sell|Stock|Catalog|Dealers|Settings", g.join("|"));
  check("it opens on Home, with no second row", (await openGroup()) === "Home" && (await subs()).length === 0 && (await h1()) === "home");
  await clickGroup("Stock");
  check("Stock opens on Inventory", (await openGroup()) === "Stock" && (await openPage()) === "Inventory" && (await h1()) === "inventory");
  check("only the open group's pages show on the second row", (await subs()).join("|") === "Inventory|Running low|Shelf map|Space mapper|Survey", (await subs()).join("|"));
  check("View shop and Sign out are still there", await S.evaluate(() => [...document.querySelectorAll(".nav-util a, .nav-util button")].map((b) => b.innerText.trim()).join("|") === "View shop|Sign out"));
  const rows = await S.evaluate(() => document.querySelector("header.top").getBoundingClientRect().height);
  check("the header is two rows tall on a desktop", rows < 135, `${rows}px`);
  await S.screenshot({ path: shotPath("nav-desktop"), clip: { x: 0, y: 0, width: 1100, height: 320 } });

  await clickGroup("Sell");
  check("Sell opens on Orders", (await openPage()).startsWith("Orders") && (await subs()).map((s) => s.replace(/ \(\d+\)/, "")).join("|") === "Orders|Counter sale|Quotes|Hoses" && (await h1()).includes("orders"), `${await openPage()} / ${await h1()}`);
  check("the address names the page", (await S.evaluate(() => location.hash)) === "#orders");
  await clickSub("Counter sale");
  check("Counter sale opens", (await openPage()) === "Counter sale" && (await S.evaluate(() => location.hash)) === "#counter");
  await clickGroup("Stock");
  check("going back to Stock returns to Inventory", (await openPage()) === "Inventory");
  await clickGroup("Sell");
  check("a group remembers the page last open in it", (await openPage()) === "Counter sale");
  await S.goBack(); await sleep(400);
  check("the browser's Back button goes to the page before", (await openPage()) === "Inventory" && (await openGroup()) === "Stock");

  await clickGroup("Dealers");
  check("Dealers opens Dealers and locations", (await openPage()) === "Dealers and locations" && (await subs()).join("|") === "Dealers and locations|Dealer pay|Service requests" && (await h1()) === "dealers" && await waitText("McCormick Diesel"));
  check("order routing and real mileage are on that page", await waitText("Real mileage") && await waitText("Backroad Iron orders filled by dealers"));
  await S.reload({ waitUntil: "networkidle0" }); await sleep(900);
  check("a reload stays on the same page", (await openPage()) === "Dealers and locations" && (await openGroup()) === "Dealers");
  await clickSub("Dealer pay");
  check("Dealer pay is in the Dealers group", (await openPage()) === "Dealer pay" && (await S.evaluate(() => location.hash)) === "#statements");

  await clickGroup("Catalog");
  check("Catalog holds Machines and Supplier photos", (await subs()).join("|") === "Machines|Supplier photos" && (await openPage()) === "Machines");
  await clickGroup("Settings");
  check("Settings has no second row", (await subs()).length === 0 && (await h1()) === "settings");
  check("Settings points to the dealer page instead of holding it", await waitText("now have their own page under Dealers") && !(await S.evaluate(() => document.body.innerText.includes("Add a dealer"))));
  await S.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.innerText.trim() === "Open Dealers and locations").click()); await sleep(500);
  check("its button opens Dealers and locations", (await openPage()) === "Dealers and locations");

  // Orders waiting to ship show as a number on Sell.
  db.fittings_orders.push({ id: crypto.randomUUID(), number: 1001, status: "paid", email: "a@b.example", name: "Pat", items: [], subtotal_cents: 1000, shipping_cents: 0, tax_cents: 0, total_cents: 1000, created_at: NOW(), ship_to: null, tracking: "", refunded_cents: 0 });
  await S.reload({ waitUntil: "networkidle0" }); await sleep(900);
  const badge = await S.evaluate(() => { const c = document.querySelector(".nav-groups .count"); return c ? `${c.innerText}|${c.getAttribute("aria-label")}|${c.closest("button").innerText.replace(/\s+/g, " ").trim()}` : ""; });
  check("orders to ship show as a count on Sell", badge === "1|1 order to ship|Sell 1", badge);

  // Keyboard: Tab reaches the groups, Enter opens one.
  await S.goto(APP + "/admin#inventory", { waitUntil: "networkidle0" }); await sleep(600);
  await S.evaluate(() => document.querySelectorAll(".nav-groups button")[1].focus());
  await S.keyboard.press("Enter"); await sleep(400);
  check("a group opens from the keyboard", (await openGroup()).startsWith("Sell"));
  const ring = await S.evaluate(() => { const b = document.querySelector(".nav-groups button"); b.focus(); return getComputedStyle(b).outlineStyle; });
  check("a bad address falls back to Home", await (async () => { await S.goto(APP + "/admin#nope", { waitUntil: "networkidle0" }); await sleep(600); return (await h1()) === "home"; })());

  // Phone.
  await S.setViewport({ width: 390, height: 844 }); await S.goto(APP + "/admin#spacemap", { waitUntil: "networkidle0" }); await sleep(900);
  const m = await S.evaluate(() => {
    const tabs = [...document.querySelectorAll(".admin-top .tab, .admin-top .nav-util a")].map((b) => b.getBoundingClientRect().height);
    const head = document.querySelector("header.top").getBoundingClientRect().height;
    const cur = document.querySelector('.nav-sub [aria-current="page"]').getBoundingClientRect();
    const oneLine = new Set([...document.querySelectorAll(".nav-sub button")].map((b) => Math.round(b.getBoundingClientRect().top))).size === 1;
    const groupsOneLine = new Set([...document.querySelectorAll(".nav-groups button")].map((b) => Math.round(b.getBoundingClientRect().top))).size === 1;
    return { min: Math.min(...tabs), head, inView: cur.left >= 0 && cur.right <= window.innerWidth + 1, oneLine, groupsOneLine, wide: document.documentElement.scrollWidth > window.innerWidth + 1 };
  });
  check("every header button is a 48px tap target on a phone", m.min >= 48, `${m.min}px`);
  check("the phone header is three short rows", m.groupsOneLine && m.oneLine && m.head <= 175, `${m.head}px`);
  check("the open page is slid into view", m.inView && (await openPage()) === "Space mapper");
  check("no sideways scroll on a phone", !m.wide);
  await S.screenshot({ path: shotPath("nav-phone"), clip: { x: 0, y: 0, width: 390, height: 420 } });
  // 200% zoom on a small laptop is about a 640px-wide page.
  await S.setViewport({ width: 640, height: 700 }); await sleep(400);
  check("at 200% zoom nothing runs off the side", !(await S.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)));
} catch (e) { console.log("ERROR", e); failed++; }
finally {
  await browser.close(); process.kill(-next.pid); supabase.close();
  console.log(failed ? `${failed} FAILED` : "ALL PASSED"); process.exit(failed ? 1 : 0);
}
