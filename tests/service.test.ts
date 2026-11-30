import test from "node:test";
import assert from "node:assert/strict";
import { lineTotals, readLine, readSale, report } from "../lib/pos.ts";
import {
  NO_LABOR_RATE, PRINT_NOTE_MAX, SERVICE_DEFAULTS, daysLate, eventLine, lineFor, machineName, nextStatuses, orderRow, orderTotals, overApproved, paperTotals, parseHours, readOrder, readServiceLine, readServiceSettings, serviceProblem, workOrderNumber,
  type ServiceLine,
} from "../lib/service.ts";

const line = (o: Partial<ServiceLine>): ServiceLine => ({ id: 1, order_id: 1, kind: "labor", description: "x", product_id: null, part_number: "", qty: 1, price_cents: 0, amount_cents: 0, taxable: false, no_charge: false, pulled: false, tech_name: "", added_by: "", created_at: "", removed: false, removed_by: "", ...o });
const shop = { labor_rate_cents: 9500, tax_labor: false as const, print_note: "", clock_round_minutes: 6 as const };

test("a work order number carries the shop's code and a W", () => {
  assert.equal(workOrderNumber("MCD", 12), "MCD-W00012");
  assert.equal(workOrderNumber("", 7), "W00007");
  assert.equal(workOrderNumber("TEST", 123456), "TEST-W123456");
});

test("a machine is named by what is known about it", () => {
  assert.equal(machineName({ machine_year: 1989, machine_make: "Case IH", machine_model: "7120" }), "1989 Case IH 7120");
  assert.equal(machineName({ machine_year: null, machine_make: "", machine_model: "" }), "");
});

test("a job's totals split labor, parts and other, and tax only the taxable lines", () => {
  const lines = [
    line({ kind: "labor", qty: 2.5, price_cents: 9500, amount_cents: 23750 }),
    line({ kind: "part", qty: 3, price_cents: 100, amount_cents: 300, taxable: true }),
    line({ kind: "other", qty: 1, price_cents: 1500, amount_cents: 1500, taxable: true }),
    line({ kind: "labor", qty: 0.5, price_cents: 9500, amount_cents: 0, no_charge: true }),
    line({ kind: "part", qty: 9, price_cents: 100, amount_cents: 900, taxable: true, removed: true }),
  ];
  // 1800 taxable at 7.25% is 130.5 cents: the half cent rounds up, as the database does it.
  assert.deepEqual(orderTotals(lines, true, 0.0725), { labor_cents: 23750, parts_cents: 300, other_cents: 1500, subtotal_cents: 25550, taxable_cents: 1800, tax_cents: 131, total_cents: 25681 });
  assert.deepEqual(orderTotals(lines, false, 0.0725), { labor_cents: 23750, parts_cents: 300, other_cents: 1500, subtotal_cents: 25550, taxable_cents: 0, tax_cents: 0, total_cents: 25550 });
  // No rate yet: the total shows without tax.
  assert.equal(orderTotals(lines, true, null).tax_cents, 0);
  assert.deepEqual(orderTotals([], true, 0.0725), { labor_cents: 0, parts_cents: 0, other_cents: 0, subtotal_cents: 0, taxable_cents: 0, tax_cents: 0, total_cents: 0 });
});

test("running past what the customer approved is flagged", () => {
  assert.equal(overApproved({ approved_cents: 30000 }, 30000), false);
  assert.equal(overApproved({ approved_cents: 30000 }, 30001), true);
  assert.equal(overApproved({ approved_cents: null }, 999999), false);
});

test("a job is late only while it is still in the shop", () => {
  assert.equal(daysLate({ promised_on: "2026-11-25", status: "open" }, "2026-11-29"), 4);
  assert.equal(daysLate({ promised_on: "2026-11-29", status: "open" }, "2026-11-29"), 0);
  assert.equal(daysLate({ promised_on: "2026-11-25", status: "done" }, "2026-11-29"), 0);
  assert.equal(daysLate({ promised_on: null, status: "waiting" }, "2026-11-29"), 0);
});

test("where a job can go next depends on where it stands and who asks", () => {
  assert.deepEqual(nextStatuses({ status: "estimate", kind: "customer" }, false), ["open"]);
  assert.deepEqual(nextStatuses({ status: "open", kind: "customer" }, false), ["waiting", "done"]);
  assert.deepEqual(nextStatuses({ status: "open", kind: "customer" }, true), ["waiting", "done", "cancelled"]);
  assert.deepEqual(nextStatuses({ status: "done", kind: "customer" }, false), ["open"]);
  assert.deepEqual(nextStatuses({ status: "done", kind: "shop" }, false), ["open", "closed"]);
  assert.deepEqual(nextStatuses({ status: "invoiced", kind: "customer" }, true), []);
  assert.deepEqual(nextStatuses({ status: "cancelled", kind: "customer" }, false), []);
  assert.deepEqual(nextStatuses({ status: "cancelled", kind: "customer" }, true), ["open"]);
});

test("hours are taken to two places and nothing odd", () => {
  assert.equal(parseHours("2"), 2);
  assert.equal(parseHours("1.25"), 1.25);
  for (const bad of ["", "0", "-1", "1.255", "two", "1000"]) assert.ok(Number.isNaN(parseHours(bad)), bad);
});

test("the job's own words are checked", () => {
  const r = orderRow({ complaint: " Hydraulics slow when warm ", promised_on: "2026-12-04", hours_in: "6,120" });
  assert.ok("row" in r);
  assert.deepEqual(r.row, { complaint: "Hydraulics slow when warm", cause: "", correction: "", note: "", promised_on: "2026-12-04", hours_in: 6120 });
  const p = (o: Record<string, unknown>) => { const x = orderRow({ complaint: "x", ...o }); return "problem" in x ? x.problem : ""; };
  assert.match(p({ complaint: "  " }), /what is wrong/);
  assert.match(p({ promised_on: "12/4" }), /promised day/);
  assert.match(p({ hours_in: "lots" }), /hours on the meter/);
});

test("a worker's labor goes on at the shop's rate; a manager can change it", () => {
  const w = lineFor({ kind: "labor", description: " Replace pump seal ", qty: "2.5", price: "1", no_charge: true, tech_id: "t", tech_name: "Kim" }, { manager: false }, shop, null);
  assert.ok("line" in w);
  assert.deepEqual(w.line, { kind: "labor", description: "Replace pump seal", qty: 2.5, price_cents: 9500, taxable: false, no_charge: false, tech_id: "t", tech_name: "Kim" });
  const m = lineFor({ kind: "labor", description: "Road call", qty: "1", price: "125" }, { manager: true }, shop, null);
  // Labor never has sales tax added, even from settings saved before that was decided.
  assert.ok("line" in m && m.line.price_cents === 12500 && m.line.taxable === false);
  assert.equal(readServiceSettings({ labor_rate_cents: 9500, tax_labor: true }).tax_labor, false);
  const none = lineFor({ kind: "labor", description: "x", qty: "1" }, { manager: false }, SERVICE_DEFAULTS, null);
  assert.ok("problem" in none && none.problem === NO_LABOR_RATE);
  // No rate is needed for work that isn't charged.
  const free = lineFor({ kind: "labor", description: "Recheck", qty: "0.5", no_charge: true }, { manager: true }, SERVICE_DEFAULTS, null);
  assert.ok("line" in free && free.line.no_charge === true);
  const bad = lineFor({ kind: "labor", description: "x", qty: "soon" }, { manager: true }, shop, null);
  assert.ok("problem" in bad && /hours as a number/.test(bad.problem));
});

test("a part goes on at its list price unless a manager changes it", () => {
  const part = { id: "tee", price_cents: 2000 };
  const w = lineFor({ kind: "part", qty: "2", price: "1" }, { manager: false }, shop, part);
  assert.ok("line" in w);
  assert.deepEqual(w.line, { kind: "part", product_id: "tee", qty: 2, price_cents: 2000, no_charge: false, pull: true });
  const m = lineFor({ kind: "part", qty: "1", price: "18.50", pull: false }, { manager: true }, shop, part);
  assert.ok("line" in m && m.line.price_cents === 1850 && m.line.pull === false);
  const p = (o: Record<string, unknown>, pt: typeof part | null = part) => { const x = lineFor({ kind: "part", qty: "1", ...o }, { manager: false }, shop, pt); return "problem" in x ? x.problem : ""; };
  assert.match(p({}, null), /Pick the part/);
  assert.match(p({ qty: "1.5" }), /whole number/);
  const unpriced = lineFor({ kind: "part", qty: "1" }, { manager: false }, shop, { id: "x", price_cents: null });
  assert.ok("problem" in unpriced && /no price yet/.test(unpriced.problem));
});

test("another charge needs to say what it is and what it costs", () => {
  const o = lineFor({ kind: "other", description: "Shop supplies", price: "15", taxable: true }, { manager: false }, shop, null);
  assert.ok("line" in o);
  assert.deepEqual(o.line, { kind: "other", description: "Shop supplies", qty: 1, price_cents: 1500, taxable: true, no_charge: false });
  const p = (x: Record<string, unknown>) => { const r = lineFor({ kind: "other", description: "Hauling", price: "50", ...x }, { manager: false }, shop, null); return "problem" in r ? r.problem : ""; };
  assert.match(p({ description: "" }), /what the charge is for/);
  assert.match(p({ price: "" }), /price in dollars/);
  assert.match(p({ qty: "0" }), /how many/);
  const k = lineFor({ kind: "tip" }, { manager: true }, shop, null);
  assert.ok("problem" in k);
});

test("settings read safely", () => {
  assert.deepEqual(readServiceSettings(null), SERVICE_DEFAULTS);
  assert.deepEqual(readServiceSettings({ labor_rate_cents: 9500, tax_labor: true }), { labor_rate_cents: 9500, tax_labor: false, print_note: "", clock_round_minutes: 6 });
  assert.equal(readServiceSettings({ print_note: "Estimates are good for 30 days." }).print_note, "Estimates are good for 30 days.");
  assert.equal(readServiceSettings({ print_note: "x".repeat(5000) }).print_note.length, PRINT_NOTE_MAX);
  assert.equal(readServiceSettings({ print_note: 7 }).print_note, "");
  assert.deepEqual(readServiceSettings({ labor_rate_cents: -5, tax_labor: "yes" }), SERVICE_DEFAULTS);
  assert.deepEqual(readServiceSettings({ labor_rate_cents: 99999999 }), SERVICE_DEFAULTS);
});

test("rows from the database are read safely", () => {
  const o = readOrder({ id: "12", kind: "odd", status: "weird", customer_id: "c", machine_year: "1989", hours_in: "6120.5", approved_cents: null, approved_how: "carrier pigeon", promised_on: "soon", sale_id: null }, 500);
  assert.deepEqual([o.id, o.kind, o.status, o.machine_year, o.hours_in, o.approved_cents, o.approved_how, o.promised_on, o.sale_id, o.subtotal_cents], [12, "customer", "open", 1989, 6120.5, null, "", null, null, 500]);
  const l = readServiceLine({ id: 3, order_id: 12, kind: "labor", qty: "2.50", price_cents: 9500, amount_cents: 23750, taxable: false, removed_at: "2026-11-29T00:00:00Z", removed_by: "Doc" });
  assert.deepEqual([l.kind, l.qty, l.amount_cents, l.removed, l.removed_by, l.product_id], ["labor", 2.5, 23750, true, "Doc", null]);
});

test("the database's refusals come back in plain words", () => {
  assert.match(serviceProblem("only 2 of b on this shelf"), /Only 2 of that part on the shelf/);
  assert.match(serviceProblem("parts not pulled"), /haven't been pulled/);
  assert.match(serviceProblem("put the parts back first"), /go back on the shelf/);
  assert.match(serviceProblem("a billed work order is kept as it was billed"), /voids the invoice first/);
  assert.match(serviceProblem("no account"), /this customer has to be set up for an account/);
  assert.equal(serviceProblem("connection reset"), "That didn't save. Try again.");
});

test("a job's history reads in plain words", () => {
  const e = (kind: string, detail: Record<string, unknown>, by_name = "Kim") => eventLine({ id: 1, kind, detail, by_name, created_at: "" });
  assert.equal(e("opened", { status: "estimate" }, "Doc"), "Doc wrote it up as an estimate");
  assert.equal(e("opened", { status: "open" }), "Kim opened the job");
  assert.equal(e("status", { was: "open", now: "waiting", waiting_on: "Tee on order" }), "Kim marked it waiting: Tee on order");
  assert.equal(e("status", { was: "waiting", now: "open" }), "Kim took it off waiting");
  assert.equal(e("status", { was: "open", now: "done" }), "Kim marked the work done");
  assert.equal(e("status", { was: "open", now: "cancelled", cancel_why: "Customer took it home" }, "Doc"), "Doc cancelled it: Customer took it home");
  assert.equal(e("approved", { cents: 30000, by: "Dale", how: "phone" }, "Doc"), "Doc wrote down the customer's OK: Dale, by phone, up to $300.00");
  assert.equal(e("line_added", { kind: "labor", what: "Replace pump seal", qty: 2.5 }), "Kim added 2.5 hr of labor: Replace pump seal");
  assert.equal(e("line_added", { kind: "part", what: "JIC tee", qty: 2, pulled: true }), "Kim added 2 of JIC tee, pulled from the shelf");
  assert.equal(e("line_added", { kind: "part", what: "JIC tee", qty: 2, pulled: false }), "Kim added 2 of JIC tee, not pulled yet");
  assert.equal(e("line_added", { kind: "labor", what: "Recheck", qty: 0.5, no_charge: true }, "Doc"), "Doc added 0.5 hr of labor: Recheck (no charge)");
  assert.equal(e("line_removed", { kind: "part", what: "JIC tee", put_back: true }), "Kim took off JIC tee and put the part back on the shelf");
  assert.equal(e("pulled", { what: "JIC tee", qty: 2 }), "Kim pulled 2 of JIC tee from the shelf");
  assert.equal(e("invoiced", {}), "Kim billed the job");
  assert.equal(e("reopened", {}, "Doc"), "Doc voided the invoice. The job is open to fix and bill again");
  assert.equal(e("changed", { fields: ["cause", "correction"] }), "Kim changed the what was found and what was done");
  assert.equal(e("assigned", { was: "", now: "Kim" }, "Doc"), "Doc gave the job to Kim");
});

test("a work order's invoice reads with its labor and other lines; a counter sale reads as parts", () => {
  const counter = readLine({ product_id: "tee", name: "JIC tee", part_number: "2603-08", qty: 2, price_cents: 2000 });
  assert.deepEqual([counter.kind, counter.amount_cents, counter.no_charge], ["part", 4000, false]);
  const labor = readLine({ kind: "labor", product_id: null, name: "Replace pump seal", qty: 2.5, price_cents: 9500, amount_cents: 23750, tech_name: "Kim" });
  assert.deepEqual([labor.kind, labor.product_id, labor.amount_cents, labor.tech_name], ["labor", "", 23750, "Kim"]);
  const free = readLine({ kind: "labor", name: "Recheck", qty: 0.5, price_cents: 9500, amount_cents: 0, no_charge: true });
  assert.deepEqual(lineTotals([counter, labor, free, readLine({ kind: "other", name: "Shop supplies", qty: 1, price_cents: 1500, amount_cents: 1500 })]), { part: 4000, labor: 23750, other: 1500 });
  const s = readSale({ id: 9, location_id: "L", lines: [], subtotal_cents: 25550, taxed: true, tax_rate: 0.0725, tax_cents: 131, total_cents: 25681, taxable_cents: 1800, work_order_id: 12, sold_on: "2026-11-20", created_at: "2026-11-20T16:00:00Z" }, []);
  assert.deepEqual([s.taxable_cents, s.work_order_id], [1800, 12]);
  const old = readSale({ id: 8, location_id: "L", lines: [], subtotal_cents: 1000, taxed: true, tax_rate: 0.0725, tax_cents: 73, total_cents: 1073, sold_on: "2026-11-20", created_at: "2026-11-20T16:00:00Z" }, []);
  assert.deepEqual([old.taxable_cents, old.work_order_id], [null, null]);
  // The report figures tax on the taxable part only, and says what was left out.
  const r = report([s, old], "2026-11-01", "2026-11-30", "America/Chicago");
  assert.deepEqual([r.subtotal_cents, r.taxed_sales_cents, r.untaxed_lines_cents, r.tax_cents], [26550, 2800, 23750, 204]);
});

test("a printed job shows sales tax only as an estimate, and says when it is left off", () => {
  const job = [line({ kind: "labor", amount_cents: 23750, taxable: false }), line({ id: 2, kind: "part", amount_cents: 1600, taxable: true }), line({ id: 3, kind: "part", amount_cents: 900, taxable: true, removed: true })];
  // The shop bills with tax and has a rate: figured the way the bill will be, on the taxable lines only.
  const taxed = paperTotals(job, true, { on: true, rate: 0.0725, exempt: false });
  assert.equal(taxed.tax_cents, 116);
  assert.equal(taxed.total_cents, 25466);
  assert.equal(taxed.tax_line, "Sales tax, estimated (7.25% on $16.00)");
  assert.equal(taxed.total_line, "Estimated total");
  assert.equal(paperTotals(job, false, { on: true, rate: 0.0725, exempt: false }).total_line, "Total so far");
  // Every line taxable: no need to say on how much.
  assert.equal(paperTotals([line({ kind: "part", amount_cents: 1600, taxable: true })], true, { on: true, rate: 0.0725, exempt: false }).tax_line, "Sales tax, estimated (7.25%)");
  // No rate, or the shop starts its bills with no tax: nothing is guessed, and the paper says the total is before tax.
  for (const tax of [{ on: true, rate: null, exempt: false }, { on: false, rate: 0.0725, exempt: false }]) {
    const none = paperTotals(job, true, tax);
    assert.equal(none.tax_cents, 0);
    assert.equal(none.total_cents, 25350);
    assert.equal(none.tax_line, "Sales tax is not on this paper. It is figured when the job is billed");
    assert.equal(none.total_line, "Estimated total, before sales tax");
  }
  assert.equal(paperTotals(job, false, { on: false, rate: null, exempt: false }).total_line, "Total so far, before sales tax");
  // A customer on file as no sales tax.
  const exempt = paperTotals(job, true, { on: true, rate: 0.0725, exempt: true });
  assert.equal(exempt.tax_cents, 0);
  assert.equal(exempt.tax_line, "No sales tax: on file for this customer");
  assert.equal(exempt.total_line, "Estimated total");
});
