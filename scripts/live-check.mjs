// Signs in to the live site as the test shop and uses the counter the way a
// dealer would: rings up one part for cash, voids the sale, saves a customer
// record, and checks what a worker can and can't see.
//
//   E2E_PASSWORD_FILE=<file> node scripts/live-check.mjs
//
// It only ever acts inside a dealer marked as a test shop
// (supabase/add-test-shops.sql): if the page doesn't say so after sign-in, it
// stops before touching anything. Each run leaves one voided sale on the test
// shop's record and puts the part back on its shelf.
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
  await post(M, { action: "logout" });

  // ---- Worker, on a phone --------------------------------------------------
  const w = await signIn(WORKER, 390);
  if (check("the worker can sign in", w.inside, (await body(w.P)).slice(0, 200))) {
    const W = w.P;
    check("the worker sees the test shop notice", (await body(W)).includes(TEST_SHOP_NOTICE));
    await openCounter(W);
    const t = await body(W);
    check("a worker sees the counter without its settings", t.includes("New sale") && !t.includes("Counter settings"), t.slice(0, 200));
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
