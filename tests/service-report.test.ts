import assert from "node:assert/strict";
import { test } from "node:test";
import { serviceReport } from "../lib/service-report.ts";

const line = (kind: "labor" | "part" | "other", qty: number, amount: number, tech = "", no_charge = false) => ({ product_id: "", name: "x", part_number: "", qty, price_cents: 0, kind, amount_cents: amount, no_charge, tech_name: tech });
const sale = (id: number, sold_on: string, wo: number | null, lines: ReturnType<typeof line>[], tax = 0, voided = false) => {
  const sub = lines.reduce((n, l) => n + l.amount_cents, 0);
  return { id, sold_on, voided, work_order_id: wo, lines, tax_cents: tax, subtotal_cents: sub, total_cents: sub + tax };
};

test("the report adds up billed jobs in the stretch: labor by tech, parts, other charges and tax", () => {
  const sales = [
    sale(1, "2026-11-03", 12, [line("labor", 2.5, 23750, "Kim"), line("part", 2, 100), line("other", 1, 1500)], 116),
    sale(2, "2026-11-10", 13, [line("labor", 1, 9500, "Doc"), line("labor", 0.5, 0, "Kim", true), line("part", 1, 4500)], 326),
    sale(3, "2026-11-11", 14, [line("labor", 3, 28500, "Kim")], 0, true), // voided: not counted
    sale(4, "2026-11-12", null, [line("part", 1, 999)]), // a counter sale, not a job
    sale(5, "2026-12-02", 15, [line("labor", 1, 9500, "Kim")]), // after the stretch
  ];
  const jobs = [
    { id: 12, created_at: "2026-11-01T15:00:00Z", done_at: "2026-11-03T20:00:00Z", approved_cents: 30000 },
    { id: 13, created_at: "2026-11-02T15:00:00Z", done_at: "2026-11-09T20:00:00Z", approved_cents: 10000 },
  ];
  const r = serviceReport(sales, jobs, "2026-11-01", "2026-11-30");
  assert.equal(r.jobs, 2);
  assert.equal(r.labor_cents, 33250);
  assert.equal(r.parts_cents, 4600);
  assert.equal(r.other_cents, 1500);
  assert.equal(r.tax_cents, 442);
  assert.equal(r.total_cents, 39792);
  assert.deepEqual(r.techs, [{ tech: "Kim", hours: 3, labor_cents: 23750, no_charge_hours: 0.5 }, { tech: "Doc", hours: 1, labor_cents: 9500, no_charge_hours: 0 }]);
  assert.deepEqual(r.days_in_shop, { middle: 5, longest: 7 });
  // Job 13 came to $143.26 on a $100 OK.
  assert.equal(r.over_ok, 1);
});

test("an empty stretch is all zeros, with no days made up", () => {
  const r = serviceReport([], [], "2026-11-01", "2026-11-30");
  assert.equal(r.jobs, 0);
  assert.deepEqual(r.techs, []);
  assert.deepEqual(r.days_in_shop, { middle: null, longest: null });
});
