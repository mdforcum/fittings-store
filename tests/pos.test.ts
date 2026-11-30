import assert from "node:assert/strict";
import { chargeAmount, saleTotals, type ChargeLine } from "../lib/pos.ts";
import { test } from "node:test";
import {
  CONSENT_WORDS, NEEDS_ACCOUNT, NO_RATE, POS_DEFAULTS, addressLine, leftBySellersCount, readOversell, shelfProblem, shortAt, addDays, aging, agingLabels, changeDue, customerRow, dayIn, money, owedOn, parseMoney, parseRate, paymentProblem, rateComing, rateOn, rateText,
  readRates, readSale, readSettings, report, saleError, saleNumber, settingsProblem, termsText, totals, type Sale,
} from "../lib/pos.ts";

test("settings fall back to safe defaults and keep what a dealer chose", () => {
  assert.deepEqual(readSettings(null), POS_DEFAULTS);
  const s = readSettings({ tax_default_on: false, pay_kinds: ["cash", "bitcoin"], allow_account: false, terms_days: 15, invoice_footer: "Thanks!", time_zone: "America/Denver", drawers_required: true });
  assert.deepEqual(s, { tax_default_on: false, pay_kinds: ["cash"], allow_account: false, terms_days: 15, invoice_footer: "Thanks!", time_zone: "America/Denver", drawers_required: true });
  assert.equal(readSettings({ time_zone: "Mars/Olympus" }).time_zone, POS_DEFAULTS.time_zone);
  assert.deepEqual(readSettings({ pay_kinds: [] }).pay_kinds, POS_DEFAULTS.pay_kinds, "a counter always has a way to pay");
  assert.equal(settingsProblem({ pay_kinds: [], terms_days: 30 }), "Pick at least one way to pay.");
  assert.equal(settingsProblem({ pay_kinds: ["cash"], terms_days: 400 }), "Days to pay must be a whole number from 0 to 365.");
  assert.equal(settingsProblem({ pay_kinds: ["cash"], terms_days: 0, invoice_footer: "", time_zone: "America/Chicago" }), null);
  assert.equal(termsText(0), "Due when sold");
  assert.equal(termsText(30), "Due in 30 days");
});

test("the day is the shop's day, not the server's", () => {
  assert.equal(dayIn("America/Chicago", new Date("2026-07-01T03:30:00Z")), "2026-06-30");
  assert.equal(dayIn("America/Chicago", new Date("2026-07-01T05:00:00Z")), "2026-07-01");
  assert.equal(addDays("2026-11-29", 15), "2026-12-14");
  assert.equal(addDays("2026-12-25", 30), "2027-01-24");
});

test("a shop's rate is the latest one that has started, and a later entry corrects it", () => {
  const rates = readRates([
    { id: 1, location_id: "L", rate: "0.06250", effective_from: "2026-01-01" },
    { id: 2, location_id: "L", rate: 0.0725, effective_from: "2026-07-01" },
    { id: 3, location_id: "L", rate: 0.075, effective_from: "2026-07-01" },
    { id: 4, location_id: "L", rate: 0.08, effective_from: "2027-01-01" },
    { id: 5, location_id: "X", rate: 0.1, effective_from: "2020-01-01" },
    { id: 6, location_id: "L", rate: "junk", effective_from: "2026-01-01" },
  ]);
  assert.equal(rates.length, 5);
  assert.equal(rateOn(rates, "L", "2025-12-31"), null);
  assert.equal(rateOn(rates, "L", "2026-06-30")?.rate, 0.0625);
  assert.equal(rateOn(rates, "L", "2026-11-29")?.rate, 0.075);
  assert.equal(rateComing(rates, "L", "2026-11-29")?.rate, 0.08);
  assert.equal(rateComing(rates, "L", "2027-01-01"), null);
  assert.equal(rateOn(rates, "nowhere", "2026-11-29"), null);
});

test("a rate is typed as a percent", () => {
  assert.equal(parseRate("7.25"), 0.0725);
  assert.equal(parseRate(" 6.25% "), 0.0625);
  assert.equal(parseRate("8"), 0.08);
  assert.equal(parseRate("7.125"), 0.07125);
  for (const bad of ["", "abc", "7.2555", "100", "-1", "7,25"]) assert.equal(parseRate(bad), null, bad);
  assert.equal(rateText(0.0725), "7.25%");
  assert.equal(rateText(0.08), "8%");
  assert.equal(rateText(0.07125), "7.125%");
});

test("tax is the rate on the whole sale, rounded to the cent, and matches the database", () => {
  const lines = [{ product_id: "cap", qty: 2, price_cents: 1000 }, { product_id: "tee", qty: 3, price_cents: 333 }];
  assert.deepEqual(totals(lines, true, 0.075), { subtotal_cents: 2999, tax_cents: 225, total_cents: 3224 });
  assert.deepEqual(totals(lines, false, 0.075), { subtotal_cents: 2999, tax_cents: 0, total_cents: 2999 });
  assert.deepEqual(totals(lines, true, null), { subtotal_cents: 2999, tax_cents: 0, total_cents: 2999 });
  assert.equal(totals([{ product_id: "a", qty: 1, price_cents: 20 }], true, 0.0625).tax_cents, 1, "1.25 cents rounds to 1");
  assert.equal(totals([{ product_id: "a", qty: 1, price_cents: 40 }], true, 0.0625).tax_cents, 3, "2.5 cents rounds up to 3");
  assert.equal(totals([{ product_id: "a", qty: 1, price_cents: 1999 }], true, 0.0725).tax_cents, 145, "144.9275 rounds to 145");
});

test("money is read and written the way a counter types it", () => {
  assert.equal(money(322400), "$3,224.00");
  assert.equal(money(-500), "-$5.00");
  assert.equal(parseMoney("12.5"), 1250);
  assert.equal(parseMoney("$1,200"), 120000);
  assert.equal(parseMoney("12.555"), null);
  assert.equal(parseMoney("ten"), null);
  assert.equal(changeDue(4000, 3224), 776);
  assert.equal(changeDue(1000, 3224), 0);
});

test("a sale must be paid in full unless the customer has an account with room", () => {
  const s = POS_DEFAULTS;
  const cash = (n: number) => [{ kind: "cash" as const, amount_cents: n, ref: "" }];
  assert.equal(paymentProblem(cash(3224), 3224, s, null), null);
  assert.equal(paymentProblem(cash(4000), 3224, s, null), "That is more than the sale comes to. Give change from cash instead.");
  assert.equal(paymentProblem(cash(1000), 3224, s, null), NEEDS_ACCOUNT);
  assert.equal(paymentProblem(cash(1000), 3224, s, { on_account: false, credit_limit_cents: null, owed_cents: 0 }), NEEDS_ACCOUNT);
  assert.equal(paymentProblem(cash(1000), 3224, s, { on_account: true, credit_limit_cents: null, owed_cents: 99999 }), null);
  assert.equal(paymentProblem([], 3224, s, { on_account: true, credit_limit_cents: 5000, owed_cents: 2000 }), "That would put this customer $2.24 over their $50.00 limit.");
  assert.equal(paymentProblem([], 3224, { ...s, allow_account: false }, { on_account: true, credit_limit_cents: null, owed_cents: 0 }), "$32.24 is still due. This counter doesn't sell on account.");
  assert.equal(paymentProblem([{ kind: "other", amount_cents: 3224, ref: "" }], 3224, s, null), "This counter doesn't take that kind of payment.");
  assert.equal(paymentProblem(cash(0), 3224, s, null), "Enter how much was paid.");
});

test("a worker saves a customer's name and contact; account and tax setup are a manager's", () => {
  const w = customerRow({ name: "  Dale   Farmer ", phone: "555-0101", email: "" }, false);
  assert.ok(w.ok);
  assert.deepEqual(w.row, { name: "Dale Farmer", company: "", phone: "555-0101", email: "", address: "", note: "" });
  assert.deepEqual(customerRow({ name: "Dale", on_account: true }, false), { ok: false, message: "Only a manager can change a customer's account or tax setup." });
  assert.deepEqual(customerRow({ name: "" }, true), { ok: false, message: "Enter the customer's name." });
  assert.deepEqual(customerRow({ name: "Dale", email: "nope" }, true), { ok: false, message: "That email doesn't look right." });
  assert.deepEqual(customerRow({ name: "Dale", tax_exempt: true }, true), { ok: false, message: "Pick why this customer's sales have no sales tax." });
  assert.deepEqual(customerRow({ name: "Dale", tax_exempt: true, exempt_reason: "other" }, true), { ok: false, message: "Say why in a few words." });
  const m = customerRow({ name: "Dale", on_account: true, terms_days: 15, credit_limit_cents: 50000, tax_exempt: true, exempt_reason: "farm", exempt_note: "Combine and planter parts", exempt_on_file: "2026-03-01" }, true);
  assert.ok(m.ok);
  assert.deepEqual([m.row.on_account, m.row.terms_days, m.row.credit_limit_cents, m.row.tax_exempt, m.row.exempt_reason, m.row.exempt_on_file, m.row.active], [true, 15, 50000, true, "farm", "2026-03-01", true]);
  const off = customerRow({ name: "Dale", tax_exempt: false, exempt_reason: "farm", exempt_note: "x" }, true);
  assert.ok(off.ok && off.row.exempt_reason === "" && off.row.exempt_note === "", "turning the tax setup off clears the reason");
});

const sale = (id: number, o: Partial<Sale>): Sale => ({
  id, location_id: "L", customer_id: null, customer_name: "", lines: [], subtotal_cents: 1000, taxed: true, tax_rate: 0.075, tax_cents: 75, total_cents: 1075, exempt_reason: "", exempt_note: "", terms_days: 0,
  due_on: null, sold_on: "2026-11-29", rung_by_name: "Kim", note: "", voided: false, voided_by: "", void_reason: "", created_at: "2026-11-29T16:00:00Z", taxable_cents: null, work_order_id: null, payments: [], ...o,
});
const pay = (kind: "cash" | "check" | "card" | "other", amount_cents: number, at = "2026-11-29T16:00:00Z", on_account = false) => ({ kind, amount_cents, ref: "", on_account, taken_by_name: "Kim", created_at: at });

test("an address and what the customer agreed to are recorded as said, never assumed", () => {
  const w = customerRow({ name: "Dale", phone: "217-555-0101", email: "dale@example.com", street: "12 County Road 900", city: "Sullivan", state: "il", zip: "61951", ok_mail: true, ok_email: true, ok_text: false, ok_backroad: true, consent_how: "Said yes at the counter" }, false);
  assert.ok(w.ok, "a worker records these");
  assert.deepEqual([w.row.state, w.row.zip, w.row.ok_mail, w.row.ok_email, w.row.ok_text, w.row.ok_backroad, w.row.consent_how], ["IL", "61951", true, true, false, true, "Said yes at the counter"]);
  assert.ok(!("ok_mail" in (customerRow({ name: "Dale" }, false) as { row: Record<string, unknown> }).row), "a save that doesn't mention it leaves it alone");
  assert.deepEqual(customerRow({ name: "Dale", state: "Illinois" }, false), { ok: false, message: "Enter the state as two letters, like IL." });
  assert.deepEqual(customerRow({ name: "Dale", zip: "6195" }, false), { ok: false, message: "Enter the ZIP as 5 digits, or 9 with a dash." });
  assert.deepEqual(customerRow({ name: "Dale", ok_email: true }, false), { ok: false, message: "Add their email, or untick email." });
  assert.deepEqual(customerRow({ name: "Dale", ok_text: true }, false), { ok: false, message: "Add their phone, or untick text." });
  assert.deepEqual(customerRow({ name: "Dale", ok_backroad: true }, false), { ok: false, message: "Tick how they agreed to be contacted: mail, email or text." });
  assert.match(CONSENT_WORDS.ok_backroad, /Their details go to nobody else/);
  assert.equal(addressLine({ street: "12 County Road 900", city: "Sullivan", state: "IL", zip: "61951", address: "old" }), "12 County Road 900, Sullivan, IL 61951");
  assert.equal(addressLine({ street: "", city: "", state: "", zip: "", address: "RR 2, Sullivan" }), "RR 2, Sullivan");
});

test("a sale row is read with its own payments, and knows what is still owed", () => {
  const s = readSale({ id: 7, location_id: "L", customer_id: "c1", customer_name: "Dale", lines: [{ product_id: "cap", name: "Cap", part_number: "C-1", qty: 2, price_cents: 500 }], subtotal_cents: 1000, taxed: false, tax_rate: "0", tax_cents: 0, total_cents: 1000, exempt_reason: "farm", sold_on: "2026-11-29", due_on: "2026-12-14", voided_at: null, created_at: "2026-11-29T16:00:00Z" },
    [{ sale_id: 7, kind: "check", amount_cents: 400, ref: "1042" }, { sale_id: 8, kind: "cash", amount_cents: 999 }]);
  assert.equal(s.payments.length, 1);
  assert.equal(owedOn(s), 600);
  assert.equal(owedOn({ ...s, voided: true }), 0);
  assert.equal(saleNumber("MCD", 7), "MCD-000007");
  assert.equal(saleNumber("", 123456789), "123456789");
});

test("who owes is split by how late it is", () => {
  const sales = [
    sale(1, { customer_id: "a", customer_name: "Dale", total_cents: 1000, due_on: "2026-12-14" }),
    sale(2, { customer_id: "a", customer_name: "Dale", total_cents: 2000, due_on: "2026-11-01", payments: [pay("cash", 500)] }),
    sale(3, { customer_id: "b", customer_name: "Ann", total_cents: 9000, due_on: "2026-07-01" }),
    sale(4, { customer_id: "b", customer_name: "Ann", total_cents: 5000, due_on: "2026-07-01", voided: true }),
    sale(5, { customer_id: "c", customer_name: "Paid Up", total_cents: 700, due_on: "2026-07-01", payments: [pay("cash", 700)] }),
    sale(6, { total_cents: 700 }),
  ];
  const a = aging(sales, "2026-11-29");
  assert.deepEqual(a.map((x) => [x.name, x.owed_cents, x.not_due_cents, x.late_cents, x.oldest_due]), [
    ["Ann", 9000, 0, [0, 0, 0, 9000], "2026-07-01"],
    ["Dale", 2500, 1000, [1500, 0, 0, 0], "2026-11-01"],
  ]);
  assert.deepEqual(agingLabels(), ["1 to 30 days late", "31 to 60 days late", "61 to 90 days late", "Over 90 days late"]);
});

test("the day's report adds up sales, tax, and money by how it was paid", () => {
  const sales = [
    sale(1, { payments: [pay("cash", 1075)] }),
    sale(2, { taxed: false, tax_cents: 0, total_cents: 1000, exempt_reason: "farm", customer_id: "a", payments: [pay("check", 400)] }),
    sale(3, { voided: true, voided_by: "Doc", void_reason: "Wrong part", payments: [pay("cash", 1075), pay("cash", -1075)] }),
    // Rung yesterday; paid on account today.
    sale(4, { sold_on: "2026-11-28", customer_id: "a", payments: [pay("card", 1075, "2026-11-29T20:00:00Z", true)] }),
    // Rung today, late evening at the shop: the money counts today even though it is tomorrow in UTC.
    sale(5, { payments: [pay("card", 1075, "2026-11-30T04:30:00Z")] }),
    sale(6, { sold_on: "2026-11-30", payments: [pay("cash", 1075, "2026-11-30T16:00:00Z")] }),
  ];
  const r = report(sales, "2026-11-29", "2026-11-29", "America/Chicago");
  assert.equal(r.sales, 3);
  assert.equal(r.subtotal_cents, 3000);
  assert.equal(r.taxed_sales_cents, 2000);
  assert.equal(r.tax_cents, 150);
  assert.deepEqual(r.untaxed.farm, { sales: 1, cents: 1000 });
  assert.equal(r.total_cents, 3150);
  assert.equal(r.charged_cents, 600, "what went on account at the sale");
  assert.deepEqual(r.taken, { cash: 1075, check: 400, card: 1075, other: 0 }, "a voided sale's cash in and out cancel");
  assert.deepEqual(r.on_account, { cash: 0, check: 0, card: 1075, other: 0 });
  assert.deepEqual(r.voids, [{ id: 3, total_cents: 1075, by: "Doc", reason: "Wrong part" }]);
});

test("the database's refusals are said in plain words", () => {
  assert.equal(saleError("only 2 of ps-cap on this shelf"), "Only 2 of ps-cap on this shelf. Set the count first if that's wrong.");
  assert.equal(saleError("no tax rate"), NO_RATE);
  assert.equal(saleError("no account"), NEEDS_ACCOUNT);
  assert.equal(saleError("over limit"), "That would put this customer over their account limit.");
  assert.equal(saleError("more than owed"), "That is more than this customer owes.");
  assert.equal(saleError("something odd"), "That didn't save. Try again.");
});

test("a part sold past its count shows below zero until a manager settles it", () => {
  const o = readOversell({ id: 4, location_id: "L", product_id: "cap", sale_id: 101, system_qty: 1, sold_qty: 3, counted_qty: 4, sold_by_name: "Kim", created_at: "2026-11-29T16:00:00Z" }, { name: "Cap", part_number: "C-1" });
  assert.equal(o.name, "Cap");
  assert.equal(shortAt([o], "cap", "L"), 2, "the count shows 0 - 2");
  assert.equal(shortAt([o], "cap", "elsewhere"), 0);
  assert.equal(shortAt([o], "tee", "L"), 0);
  assert.equal(leftBySellersCount(o), 1, "they counted 4 and sold 3");
  assert.equal(leftBySellersCount({ ...o, counted_qty: 3 }), 0);
});

test("selling past the count needs the seller's own shelf count", () => {
  const line = (qty: number, have: number, waiting = false) => [{ product_id: "cap", name: "Cap", qty, have, waiting }];
  assert.equal(shelfProblem(line(2, 5), []), null);
  assert.equal(shelfProblem(line(3, 1), []), "The count says 1 of Cap. Count the shelf and enter what is really there.");
  assert.equal(shelfProblem(line(3, 1), [{ product_id: "cap", counted: 2 }]), "You are selling 3 of Cap but counted 2. Count the shelf again, counting the ones you are selling.");
  assert.equal(shelfProblem(line(3, 1), [{ product_id: "cap", counted: 3 }]), null);
  assert.equal(shelfProblem(line(3, 1), [{ product_id: "tee", counted: 9 }]), "The count says 1 of Cap. Count the shelf and enter what is really there.");
  assert.match(shelfProblem(line(1, 0, true), [{ product_id: "cap", counted: 9 }]) ?? "", /^Cap was sold past its shelf count and is waiting for a manager/);
  assert.match(saleError("count pending for cap"), /waiting for a manager to set the true count/);
  assert.match(saleError("count too low for cap"), /lower than the number you are selling/);
});

test("a counter sale with labor and other charges: tax only on parts and on charges marked taxed", () => {
  const parts = [{ product_id: "ring", qty: 2, price_cents: 50 }];
  const charges: ChargeLine[] = [
    { kind: "labor", description: "Hook up", qty: 1.5, price_cents: 9500, taxable: false, no_charge: false },
    { kind: "other", description: "Shop supplies", qty: 1, price_cents: 500, taxable: true, no_charge: false },
    { kind: "labor", description: "Goodwill", qty: 1, price_cents: 9500, taxable: true, no_charge: true },
  ];
  const t = saleTotals(parts, charges, true, 0.0725);
  assert.deepEqual(t, { parts_cents: 100, labor_cents: 14250, other_cents: 500, taxable_cents: 600, subtotal_cents: 14850, tax_cents: 44, total_cents: 14894 });
  // No tax: nothing is taxable, nothing is figured.
  assert.equal(saleTotals(parts, charges, false, 0.0725).taxable_cents, 0);
  assert.equal(saleTotals(parts, charges, false, 0.0725).total_cents, 14850);
  // Hours to the cent: a third of an hour is not a thing, but 0.25 is.
  assert.equal(chargeAmount({ qty: 0.25, price_cents: 9500, no_charge: false }), 2375);
  assert.equal(chargeAmount({ qty: 2, price_cents: 9500, no_charge: true }), 0);
  // Parts alone come out the same as before.
  assert.deepEqual(totals(parts, true, 0.0725), { subtotal_cents: 100, tax_cents: 7, total_cents: 107 });
  assert.equal(saleTotals(parts, [], true, 0.0725).total_cents, 107);
});
