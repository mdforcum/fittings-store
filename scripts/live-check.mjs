// Signs in to the live site as the test shop and uses the counter the way a
// dealer would: rings up one part for cash, voids the sale, saves a customer
// record, runs one practice unit through equipment (photo, hold, sold, back in
// stock), takes one practice work order from estimate to bill and back,
// switches on the test shop's Service page listing and checks the public never
// sees it and that no service request can be sent, and checks what a worker
// can and can't see.
//
//   E2E_PASSWORD_FILE=<file> node scripts/live-check.mjs
//
// It only ever acts inside a dealer marked as a test shop
// (supabase/add-test-shops.sql): if the page doesn't say so after sign-in, it
// stops before touching anything. Each run leaves one voided sale on the test
// shop's record, one voided invoice and one cancelled work order, and puts the
// part back on its shelf. The practice unit is the same one every run; a test
// shop's units never show to the public, and neither does its Service page
// listing. (If the site ever runs with requests through the site switched on,
// each run also answers two practice requests and cancels one more estimate.)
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
  // The dealer agreement and staff notice (supabase/add-terms.sql): the page data says whether anything is asked.
  const terms = first.body?.data?.terms;
  check("the dealer page knows whether any agreement is waiting", typeof terms?.ready === "boolean", JSON.stringify(terms ?? {}).slice(0, 200));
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
  // Labor and other charges at the counter (supabase/add-pos-charges.sql): once switched on, ring one charge and void it.
  const chargesOn = (await post(M, { action: "pos.load" })).body?.result?.pos?.charges;
  check("the counter says whether labor and other charges are switched on", typeof chargesOn?.ready === "boolean", JSON.stringify(chargesOn ?? {}));
  if (chargesOn?.ready && shop) {
    const sold = await post(M, { action: "pos.sale", location_id: shop.id, lines: [], charges: [{ kind: "other", description: "Live check charge", qty: "1", price: "1" }], taxed: false, exempt_reason: "other", exempt_note: "Live check", payments: [{ kind: "cash", amount_cents: 100 }], expect_total_cents: 100 });
    const id = sold.body?.result?.sale_id;
    const line = (sold.body?.result?.pos?.sales ?? []).find((x) => x.id === id)?.lines?.[0];
    check("a charge with no part rings up on its own", sold.status === 200 && line?.kind === "other" && line?.name === "Live check charge", `${sold.status} ${sold.body?.message ?? ""}`);
    if (id) {
      const v = await post(M, { action: "pos.void", sale_id: id, reason: "Live check" });
      check("and voids, with nothing to put back on a shelf", v.status === 200, `${v.status} ${v.body?.message ?? ""}`);
    }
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
  // Service: one job from write-up to bill, then undone so the shelf and the customer's account end where they started.
  const sv0 = (await post(M, { action: "service.load" })).body?.result?.service;
  if (check("service is switched on", sv0?.ready === true, JSON.stringify(sv0 ?? {}).slice(0, 200)) && pat) {
    const rateSet = await post(M, { action: "service.settings.save", labor_rate: "95", tax_labor: false });
    check("the labor rate saves", rateSet.status === 200 && rateSet.body?.result?.service?.settings?.labor_rate_cents === 9500, JSON.stringify(rateSet.body).slice(0, 200));
    const rec0 = (await post(M, { action: "pos.customer.get", customer_id: pat.id })).body?.result?.record;
    const opened = await post(M, { action: "service.open", kind: "customer", start: "estimate", customer_id: pat.id, machine_id: rec0?.machines?.[0]?.id ?? null, hours_in: "1234", complaint: "Live check: practice job", location_id: shop.id });
    const jobId = opened.body?.result?.id;
    let det = opened.body?.result?.detail;
    if (check("an estimate is written up", opened.status === 200 && typeof jobId === "number" && det?.order?.status === "estimate", JSON.stringify(opened.body).slice(0, 300))) {
      const shelf = async () => (await post(M, { action: "stock.load" })).body?.result?.stock?.onhand?.[part.id]?.[shop.id];
      const start = await shelf();
      const labor = await post(M, { action: "service.line.add", id: jobId, line: { kind: "labor", description: "Practice labor", qty: "1.5" } });
      const quoted = await post(M, { action: "service.line.add", id: jobId, line: { kind: "part", product_id: part.id, qty: "1" } });
      check("labor goes on at the shop rate, and a part on an estimate leaves the shelf alone", labor.status === 200 && quoted.status === 200 && (await shelf()) === start && quoted.body?.result?.detail?.lines?.some((l) => l.kind === "labor" && l.amount_cents === 14250), JSON.stringify(quoted.body).slice(0, 300));
      const ok = await post(M, { action: "service.approve", id: jobId, approved_by: pat.name, approved_how: "phone", amount: "500" });
      const go = await post(M, { action: "service.status", id: jobId, status: "open" });
      det = go.body?.result?.detail;
      // The time clock, once switched on: on and off the open job, by the database's clock. The time is left off the bill.
      if (go.body?.result?.service?.clock?.ready) {
        await post(M, { action: "service.clock.off" });
        const on = await post(M, { action: "service.clock.on", id: jobId });
        const off = await post(M, { action: "service.clock.off", id: jobId });
        const st = (off.body?.result?.detail?.clock ?? []).at(-1);
        check("clocking on and off the job keeps a stretch with the database's times", on.status === 200 && off.status === 200 && !!st?.started_at && !!st?.stopped_at && st.line_id === null, `${on.status} ${off.status} ${on.body?.message ?? off.body?.message ?? ""}`);
      } else check("the time clock says it isn't switched on yet", go.body?.result?.service?.clock?.ready === false);
      const partLine = det?.lines?.find((l) => l.kind === "part" && !l.removed);
      const pulled = await post(M, { action: "service.line.pull", line_id: partLine?.id });
      check("the job opens with the customer's OK, and pulling the part takes it off the shelf", ok.status === 200 && go.status === 200 && pulled.status === 200 && (await shelf()) === start - 1, `${ok.status} ${go.status} ${pulled.status}`);
      await post(M, { action: "service.save", id: jobId, complaint: "Live check: practice job", cause: "Nothing wrong", correction: "Checked it over" });
      const done = await post(M, { action: "service.status", id: jobId, status: "done" });
      det = done.body?.result?.detail;
      // The finished job is counted on Home, and prints as a work order for the customer.
      const toBill = await M.evaluate(async () => (await (await fetch("/api/dealer")).json())?.data?.jobs_to_bill ?? null);
      check("Home counts the finished job as one to bill", typeof toBill === "number" && toBill >= 1, `${toBill}`);
      await M.goto("about:blank");
      await M.goto(`${SITE}/dealer#service`, { waitUntil: "networkidle2", timeout: 60000 });
      await waitText(M, "Done, ready to bill");
      await M.evaluate(() => [...document.querySelectorAll(".sv-card")].find((c) => c.innerText.includes("Live check: practice job"))?.querySelector("button")?.click());
      await waitText(M, "Print the work order");
      await clickText(M, "Print the work order");
      await M.waitForSelector(".sp", { timeout: 20000 }).catch(() => {});
      const paper = await M.evaluate(() => document.querySelector(".sp")?.innerText.replace(/\s+/g, " ").trim() ?? "");
      check("the job prints as a work order with its labor, its part and a place to sign", paper.includes("Work order") && paper.includes("Practice labor") && paper.includes("Total so far") && paper.includes("Signature") && paper.includes("This is a work order, not a bill."), paper.slice(0, 300));
      await shot(M, "manager-work-order-paper");
      const partCents = det?.lines?.filter((l) => l.kind === "part" && !l.removed).reduce((n, l) => n + l.amount_cents, 0) ?? 0;
      const rate = (await post(M, { action: "service.load" })).body?.result?.service?.locations?.find((l) => l.id === shop.id)?.rate ?? 0;
      const total = 14250 + partCents + Math.round(partCents * rate);
      const billed = await post(M, { action: "service.invoice", id: jobId, taxed: true, payments: [{ kind: "cash", amount_cents: total }], expect_total_cents: total });
      const saleId = billed.body?.result?.sale_id;
      const sale = ((await post(M, { action: "pos.load" })).body?.result?.pos?.sales ?? []).find((x) => x.id === saleId);
      check("billing makes a counter invoice with labor untaxed and the part taxed", billed.status === 200 && sale?.work_order_id === jobId && sale?.total_cents === total && sale?.taxable_cents === partCents && sale?.lines?.some((l) => l.kind === "labor"), JSON.stringify(billed.body).slice(0, 300));
      if (saleId) {
        const voided = await post(M, { action: "pos.void", sale_id: saleId, reason: "Live check" });
        det = (await post(M, { action: "service.get", id: jobId })).body?.result?.detail;
        check("voiding the invoice reopens the job and moves no stock", voided.status === 200 && det?.order?.status === "done" && det?.order?.sale_id === null && (await shelf()) === start - 1, JSON.stringify(det?.order ?? {}).slice(0, 200));
      }
      const off = await post(M, { action: "service.line.remove", line_id: partLine?.id });
      const cancelled = await post(M, { action: "service.status", id: jobId, status: "cancelled", cancel_why: "Live check" });
      check("taking the part off puts it back, and the job is cancelled", off.status === 200 && cancelled.status === 200 && (await shelf()) === start && cancelled.body?.result?.detail?.order?.status === "cancelled", `${off.status} ${cancelled.status}`);
      const hist = cancelled.body?.result?.detail?.events ?? [];
      check("the database wrote the job's history itself", ["opened", "line_added", "approved", "pulled", "invoiced", "reopened", "line_removed"].every((k) => hist.some((e) => e.kind === k)), hist.map((e) => e.kind).join(","));
      await M.goto("about:blank");
      await M.goto(`${SITE}/dealer#service`, { waitUntil: "networkidle2", timeout: 60000 });
      await waitText(M, "In the shop");
      check("the Service tab opens", (await body(M)).includes("New work order") && (await body(M)).includes("Finished ("));
      await shot(M, "manager-service");
    }
  }
  // The Service page. A test shop is never on it, so its listing is switched on here and checked to stay hidden.
  // Requests through the site are off unless the site runs with SERVICE_REQUESTS=on; either way a real request to a test shop is refused.
  const sr0 = (await post(M, { action: "service.load" })).body?.result?.service?.requests;
  if (check("shops can be listed on the Service page", sr0?.listing_ready === true, JSON.stringify(sr0 ?? {}).slice(0, 200)) && shop && pat) {
    const on = await post(M, { action: "service.shops.save", location_id: shop.id, on_backroad: true, on_dealer_site: true, phone: "217-555-0100", email: "", works_on: "Practice only", truck: true, truck_miles: "40" });
    const set = on.body?.result?.service?.requests?.shops?.find((x) => x.location_id === shop.id);
    check("the test shop's listing saves", on.status === 200 && set?.on_backroad === true && set?.phone === "217-555-0100" && set?.truck_miles === 40, `${on.status} ${JSON.stringify(on.body?.message ?? set ?? "")}`);
    const page = await M.evaluate(async () => { const r = await fetch("/service?zip=62565"); return { status: r.status, html: await r.text() }; });
    check("the public Service page loads", page.status === 200 && (page.html.includes("Find a repair shop") || page.html.includes("Get a machine fixed")), `${page.status}`);
    check("the test shop is never on the public page, even with its listing switched on", page.status === 200 && !page.html.includes("Practice only") && !page.html.includes("217-555-0100"));
    const real = await M.evaluate(async (loc) => {
      const f = new FormData();
      for (const [k, v] of Object.entries({ location_id: loc, name: "Live Check", phone: "217-555-0100", zip: "62565", problem: "Live check: this must be refused", urgency: "soon", can_move: "yes", website: "" })) f.set(k, v);
      const r = await fetch("/api/service-request", { method: "POST", body: f });
      return { status: r.status, body: await r.json() };
    }, shop.id);
    check(sr0.ready ? "a real request can't be sent to the test shop" : "the site takes no service request: they are switched off", real.status === (sr0.ready ? 409 : 503), `${real.status} ${JSON.stringify(real.body)}`);
    if (!sr0.ready) {
      const none = await post(M, { action: "service.request.practice" });
      check("and none can be made from the dealer's side", none.status === 503, `${none.status} ${none.body?.message ?? ""}`);
    } else {
      const waitingBefore = (sr0.list ?? []).filter((x) => x.status === "new").map((x) => x.id);
      const pr = await post(M, { action: "service.request.practice" });
      const first = (pr.body?.result?.service?.requests?.list ?? []).find((x) => x.status === "new" && x.via === "practice" && !waitingBefore.includes(x.id));
      if (check("a practice request lands in the shop's list", pr.status === 200 && !!first, `${pr.status} ${pr.body?.message ?? ""}`)) {
        await M.goto("about:blank");
        await M.goto(`${SITE}/dealer#service`, { waitUntil: "networkidle2", timeout: 60000 });
        await waitText(M, "Requests (");
        await M.evaluate(() => [...document.querySelectorAll(".pos-nav .tab")].find((b) => b.innerText.trim().startsWith("Requests ("))?.click());
        check("the Service tab shows the request to answer", await waitText(M, "Practice Customer"), (await body(M)).slice(0, 300));
        await shot(M, "manager-service-requests");
        // Written up for the customer already on the books, so no new customer is made on every run.
        const started = await post(M, { action: "service.request.start", id: first.id, customer_id: pat.id });
        const made = started.body?.result?.detail?.order;
        const tied = (started.body?.result?.service?.requests?.list ?? []).find((x) => x.id === first.id);
        check("writing it up makes an estimate tied to the request", started.status === 200 && made?.status === "estimate" && made?.customer_id === pat.id && String(made?.complaint ?? "").includes("Practice request") && tied?.status === "started" && tied?.order_id === made?.id, `${started.status} ${started.body?.message ?? ""}`);
        if (made?.id) await post(M, { action: "service.status", id: made.id, status: "cancelled", cancel_why: "Live check" });
        const again = await post(M, { action: "service.request.start", id: first.id, customer_id: pat.id });
        check("a request can't be answered twice", again.status === 409, `${again.status}`);
        const pr2 = await post(M, { action: "service.request.practice" });
        const second = (pr2.body?.result?.service?.requests?.list ?? []).find((x) => x.status === "new" && x.via === "practice" && !waitingBefore.includes(x.id));
        const passed = second ? await post(M, { action: "service.request.pass", id: second.id, why: "Live check" }) : null;
        const gone = (passed?.body?.result?.service?.requests?.list ?? []).find((x) => x.id === second?.id);
        check("a manager passes on a request with a reason", passed?.status === 200 && gone?.status === "passed" && gone?.pass_why === "Live check", `${passed?.status} ${passed?.body?.message ?? ""}`);
      }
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
