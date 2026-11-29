// Signs in to the live site as the test shop and uses the counter the way a
// dealer would: rings up one part for cash, voids the sale, saves a customer
// record, runs one practice unit through equipment (photo, hold, sold, back in
// stock), and checks what a worker can and can't see.
//
//   E2E_PASSWORD_FILE=<file> node scripts/live-check.mjs
//
// It only ever acts inside a dealer marked as a test shop
// (supabase/add-test-shops.sql): if the page doesn't say so after sign-in, it
// stops before touching anything. Each run leaves one voided sale on the test
// shop's record and puts the part back on its shelf. The practice unit is the
// same one every run; a test shop's units never show to the public.
//
// Settings (environment):
//   LIVE_URL             the site to check (default https://shop.backroadiron.com)
//   E2E_DEALER_PASSWORD  the test logins' password, or
//   E2E_PASSWORD_FILE    a file holding it (made by scripts/test-shop-setup.mjs)
//   E2E_MANAGER_EMAIL, E2E_WORKER_EMAIL   the two logins
//   CHROME_PATH          the browser to drive (default /usr/bin/google-chrome)
//   SHOTS_DIR            where screenshots go (default: a new folder in the temp directory)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import puppeteer from "puppeteer-core";
import { TEST_SHOP_NOTICE } from "../lib/test-shop.ts";

const SITE = (process.env.LIVE_URL ?? "https://shop.backroadiron.com").replace(/\/+$/, "");
const MANAGER = process.env.E2E_MANAGER_EMAIL ?? "test-manager@backroadiron.test";
const WORKER = process.env.E2E_WORKER_EMAIL ?? "test-worker@backroadiron.test";
const password = (process.env.E2E_DEALER_PASSWORD ?? (process.env.E2E_PASSWORD_FILE ? fs.readFileSync(process.env.E2E_PASSWORD_FILE, "utf8") : "")).trim();
if (!password) {
  console.error("No password. Set E2E_DEALER_PASSWORD or E2E_PASSWORD_FILE.");
  process.exit(2);
}
const shots = process.env.SHOTS_DIR ?? fs.mkdtempSync(path.join(os.tmpdir(), "live-check-"));
fs.mkdirSync(shots, { recursive: true });

let failed = 0;
const check = (name, ok, extra = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && extra ? `  (${extra})` : ""}`);
  if (!ok) failed++;
  return ok;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const proxy = process.env.HTTPS_PROXY ?? process.env.https_proxy;
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome",
  headless: true,
  args: ["--no-sandbox", "--disable-gpu", ...(proxy ? [`--proxy-server=${proxy}`] : [])],
});

const body = (P) => P.evaluate(() => document.body.innerText.replace(/\s+/g, " ").trim());
const waitText = async (P, t, ms = 20000) => {
  try {
    await P.waitForFunction((want) => document.body.innerText.replace(/\s+/g, " ").includes(want), { timeout: ms }, t);
    return true;
  } catch {
    return false;
  }
};
const clickText = (P, t) => P.evaluate((want) => {
  const b = [...document.querySelectorAll("button, a")].find((x) => x.innerText.trim() === want);
  b?.click();
  return !!b;
}, t);
// The dealer page's own API, called from the signed-in page so the session cookie goes with it.
const post = (P, payload) => P.evaluate(async (p) => {
  const r = await fetch("/api/dealer", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(p) });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}, payload);
const shot = (P, name) => P.screenshot({ path: path.join(shots, `${name}.png`), fullPage: true });

async function signIn(email, width) {
  const P = await (await browser.createBrowserContext()).newPage();
  await P.setViewport({ width, height: 900 });
  P.on("pageerror", (e) => check(`no script errors on the page (${email})`, false, e.message));
  await P.goto(`${SITE}/dealer`, { waitUntil: "networkidle2", timeout: 60000 });
  await P.waitForSelector("#de", { timeout: 30000 });
  await P.type("#de", email);
  await P.type("#dp", password);
  await P.keyboard.press("Enter");
  const inside = await P.waitForSelector(".po-tabs", { timeout: 30000 }).then(() => true, () => false);
  return { P, inside };
}
const openCounter = async (P) => {
  await P.goto("about:blank");
  await P.goto(`${SITE}/dealer#counter`, { waitUntil: "networkidle2", timeout: 60000 });
  await P.waitForSelector(".pos", { timeout: 30000 }).catch(() => {});
  await sleep(800);
};

try {
  // ---- Manager -------------------------------------------------------------
  const m = await signIn(MANAGER, 1100);
  if (!check("the manager can sign in", m.inside, (await body(m.P)).slice(0, 200))) throw new Error("stop");
  const M = m.P;
  const first = await M.evaluate(async () => {
    const r = await fetch("/api/dealer");
    return { status: r.status, body: await r.json().catch(() => ({})) };
  });
  const isTest = first.body?.data?.dealer?.test === true && (await body(M)).includes(TEST_SHOP_NOTICE);
  // Nothing below runs anywhere but a test shop.
  if (!check("this is a test shop, and the page says so", isTest, JSON.stringify(first.body?.data?.dealer ?? first.body).slice(0, 200))) throw new Error("stop");
  await shot(M, "manager-home");

  const stock0 = (await post(M, { action: "stock.load" })).body?.result?.stock;
  const pos0 = (await post(M, { action: "pos.load" })).body?.result?.pos;
  const shop = pos0?.locations?.[0];
  check("the counter is switched on and has a shop", pos0?.ready === true && !!shop, JSON.stringify(pos0 ?? {}).slice(0, 200));
  const part = (stock0?.products ?? []).find((p) => (p.price_cents ?? 0) > 0 && (stock0.onhand?.[p.id]?.[shop?.id] ?? 0) >= 2);
  if (!check("the test shop has a priced part on the shelf", !!part, `${stock0?.products?.length ?? 0} parts`)) throw new Error("stop");
  const before = stock0.onhand[part.id][shop.id];

  // Ring up one, for cash.
  await openCounter(M);
  check("the counter opens on a new sale", (await body(M)).includes("New sale"));
  await M.focus("#pos-find");
  await M.keyboard.type(part.part_number, { delay: 5 });
  await M.keyboard.press("Enter");
  await sleep(600);
  check("the part is on the sale with a total", /Total \$\d/.test(await body(M)), (await body(M)).slice(0, 300));
  await clickText(M, "Take payment");
  await sleep(600);
  await clickText(M, "Finish sale");
  const rung = await waitText(M, `Receipt ${shop.code}-`);
  const receipt = (await body(M)).match(new RegExp(`Receipt (${shop.code}-\\d+)`))?.[1] ?? "";
  check("the sale goes through and shows a receipt", rung && !!receipt, (await body(M)).slice(0, 300));
  await shot(M, "manager-receipt");
  const after = (await post(M, { action: "stock.load" })).body?.result?.stock?.onhand?.[part.id]?.[shop.id];
  check("the part comes off the shelf", after === before - 1, `${before} -> ${after}`);

  // Void it, so the shelf is back where it started.
  if (receipt) {
    await openCounter(M);
    await clickText(M, "Sales");
    await sleep(600);
    await M.evaluate((n) => [...document.querySelectorAll(".pos-list button")].find((b) => b.innerText.includes(n))?.click(), receipt);
    await sleep(600);
    await clickText(M, "Void this sale");
    await sleep(400);
    await M.evaluate(() => {
      const l = [...document.querySelectorAll(".pos label")].find((x) => x.innerText.trim().startsWith("Why is it being voided?"));
      (l?.querySelector("input, textarea") ?? document.getElementById(l?.htmlFor ?? ""))?.focus();
    });
    await M.keyboard.type("Live check");
    await clickText(M, "Yes, void it");
    await sleep(2500);
    const back = (await post(M, { action: "stock.load" })).body?.result?.stock?.onhand?.[part.id]?.[shop.id];
    check("a void puts the part back", back === before, `${before} -> ${back}`);
  }

  // A customer record: address, a contact, a machine and a note are all there to use.
  const pat = ((await post(M, { action: "pos.load" })).body?.result?.pos?.customers ?? [])[0];
  if (check("the test shop has a customer", !!pat)) {
    const phone = `217-555-${String(Date.now() % 10000).padStart(4, "0")}`;
    const saved = await post(M, { action: "pos.customer.save", id: pat.id, customer: { name: pat.name, company: pat.company, phone, email: pat.email, street: "1 Example Road", city: "Sullivan", state: "IL", zip: "61951" } });
    const rec = await post(M, { action: "pos.customer.get", customer_id: pat.id });
    const again = (saved.body?.result?.pos?.customers ?? []).find((c) => c.id === pat.id) ?? {};
    check("a customer's phone and mailing address save", saved.status === 200 && again.phone === phone && again.city === "Sullivan" && again.zip === "61951", JSON.stringify(saved.body).slice(0, 300));
    const record = rec.body?.result?.record;
    check("the customer's record opens with contacts, machines and notes", rec.status === 200 && record?.ready === true && Array.isArray(record?.contacts) && Array.isArray(record?.machines) && Array.isArray(record?.notes), JSON.stringify(rec.body).slice(0, 300));
  }
  // Equipment: one practice unit, kept from run to run (a unit is never deleted).
  const eq0 = (await post(M, { action: "equip.load" })).body?.result?.equipment;
  if (check("equipment is switched on", eq0?.ready === true, JSON.stringify(eq0 ?? {}).slice(0, 200))) {
    const STOCK = "LIVE-CHECK";
    const details = { stock_number: STOCK, make: "Practice", model: "Tractor", year: "2000", serial: "LIVECHECK1", hours: String(1000 + (Date.now() % 9000)), condition: "used", description: "Used by the live check. Not a real machine.", location_id: "", price: "12345", show_dealer_site: true, show_backroad: true };
    let unit = eq0.units.find((x) => x.stock_number === STOCK && x.status !== "removed");
    if (unit?.status === "sold") await post(M, { action: "equip.unsell", id: unit.id });
    const saved = await post(M, { action: "equip.save", id: unit?.id ?? null, unit: details });
    const units = () => saved.body?.result?.equipment?.units ?? [];
    unit = units().find((x) => x.stock_number === STOCK && x.status !== "removed");
    check("a unit saves with its price and both switches on", saved.status === 200 && unit?.price_cents === 1234500 && unit?.show_dealer_site === true && unit?.show_backroad === true && String(unit?.hours) === details.hours, JSON.stringify(saved.body).slice(0, 300));
    if (unit) {
      if (unit.photos.length === 0) {
        const up = await M.evaluate(async (id) => {
          const c = document.createElement("canvas");
          c.width = 640; c.height = 480;
          const g = c.getContext("2d");
          g.fillStyle = "#2b4a5c"; g.fillRect(0, 0, 640, 480);
          g.fillStyle = "#fff"; g.font = "48px sans-serif"; g.fillText("Live check", 180, 250);
          const blob = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.85));
          const r = await fetch(`/api/dealer/equipment-photo?id=${id}`, { method: "POST", headers: { "Content-Type": "image/jpeg" }, body: blob });
          return { status: r.status, body: await r.json().catch(() => ({})) };
        }, unit.id);
        unit = (up.body?.result?.equipment?.units ?? []).find((x) => x.id === unit.id) ?? unit;
        check("a photo uploads to the unit", up.status === 200 && unit.photos.length === 1, JSON.stringify(up.body).slice(0, 200));
      }
      // A test shop's unit must never reach the public, even with both switches on.
      const pub = await M.evaluate(async (id) => {
        const list = await fetch("/equipment");
        const one = await fetch(`/equipment/${id}`);
        return { list: list.status, has: (await list.text()).includes("LIVE-CHECK"), one: one.status };
      }, unit.id);
      check("the public equipment page loads, and a test shop's unit is never on it", pub.list === 200 && pub.has === false && pub.one === 404, JSON.stringify(pub));
      const held = await post(M, { action: "equip.hold", id: unit.id, held_for: "Live check" });
      const freed = await post(M, { action: "equip.release", id: unit.id });
      check("a unit goes on hold and comes off", held.status === 200 && freed.status === 200, `${held.status} ${freed.status}`);
      if (pat) {
        const day = new Date().toISOString().slice(0, 10);
        const sold = await post(M, { action: "equip.sell", id: unit.id, customer_id: pat.id, price: "12000", sold_on: day });
        const soldUnit = (sold.body?.result?.equipment?.units ?? []).find((x) => x.id === unit.id);
        const rec = (await post(M, { action: "pos.customer.get", customer_id: pat.id })).body?.result?.record;
        check("marking it sold puts the machine on the buyer's record", sold.status === 200 && soldUnit?.status === "sold" && soldUnit?.sold_price_cents === 1200000 && (rec?.machines ?? []).some((m) => m.serial === "LIVECHECK1" && m.active), JSON.stringify(sold.body).slice(0, 300));
        const back = await post(M, { action: "equip.unsell", id: unit.id });
        const backUnit = (back.body?.result?.equipment?.units ?? []).find((x) => x.id === unit.id);
        check("a sale that fell through goes back in stock", back.status === 200 && backUnit?.status === "in_stock" && backUnit?.sold_to === null, JSON.stringify(back.body).slice(0, 200));
      }
      const hist = (await post(M, { action: "equip.history", id: unit.id })).body?.result?.events ?? [];
      check("the database wrote the unit's history itself", hist.some((e) => e.kind === "added") && hist.some((e) => e.kind === "status" && e.detail?.now === "sold") && hist.some((e) => e.kind === "status" && e.detail?.was === "sold"), `${hist.length} lines`);
      await M.goto("about:blank");
      await M.goto(`${SITE}/dealer#equipment`, { waitUntil: "networkidle2", timeout: 60000 });
      await waitText(M, "On the lot");
      // Give the photo a moment to arrive, then make sure it is a picture the browser can draw.
      await M.waitForFunction(() => document.querySelector(".eq-card img")?.complete === true, { timeout: 20000 }).catch(() => {});
      const photoOk = await M.evaluate(() => {
        const i = document.querySelector(".eq-card img");
        return i ? i.complete && i.naturalWidth > 0 : null;
      });
      check("the Equipment tab lists the unit with its photo", (await body(M)).includes("2000 Practice Tractor") && photoOk === true, `photo: ${photoOk}`);
      await shot(M, "manager-equipment");
    }
  }
  await post(M, { action: "logout" });

  // ---- Worker, on a phone --------------------------------------------------
  const w = await signIn(WORKER, 390);
  if (check("the worker can sign in", w.inside, (await body(w.P)).slice(0, 200))) {
    const W = w.P;
    check("the worker sees the test shop notice", (await body(W)).includes(TEST_SHOP_NOTICE));
    await openCounter(W);
    const t = await body(W);
    check("a worker sees the counter without its settings", t.includes("New sale") && !t.includes("Counter settings"), t.slice(0, 200));
    const noShow = await post(W, { action: "equip.show", id: "00000000-0000-0000-0000-000000000000", show_dealer_site: true, show_backroad: true });
    check("a worker can't reach a unit that isn't theirs", noShow.status === 404 || noShow.status === 403, `${noShow.status}`);
    const refused = await post(W, { action: "pos.void", sale_id: "00000000-0000-0000-0000-000000000000", reason: "Live check" });
    check("a worker can't void a sale", refused.status === 403, `${refused.status}`);
    const wide = await W.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    check("the counter fits a phone", !wide);
    await shot(W, "worker-counter-phone");
    await post(W, { action: "logout" });
  }
} catch (e) {
  if (e.message !== "stop") check("the check ran to the end", false, e.message);
} finally {
  await browser.close();
}

console.log(`\n${failed ? `${failed} FAILED` : "ALL PASSED"}  (${SITE})  screenshots: ${shots}`);
process.exit(failed ? 1 : 0);
