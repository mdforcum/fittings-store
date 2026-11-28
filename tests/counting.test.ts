import assert from "node:assert/strict";
import { test } from "node:test";
import { COUNT_DAY_CHOICES, DEFAULT_COUNT_DAYS, agoText, countBins, countDaysKey, countLines, countProgress, countedLately, findBin, isLoose, looseId, nextBin, outcomeText, readCountDays, withLastCounts } from "../lib/counting.ts";
import { eventText } from "../lib/roles.ts";

const spot = (id: string, parent_id: string | null, level: string, code: string, sort: number, location_id: string | null = null) => ({ id, parent_id, level, code, label: "", sort, location_id });
// Shop S: aisle A with bins 1, 2, 3 and aisle B (parts kept on the aisle itself). Shop T: aisle Z, bin 9.
const spots = [
  spot("A", null, "Aisle", "A", 1, "S"),
  spot("A2", "A", "Bin", "2", 2),
  spot("A1", "A", "Bin", "1", 1),
  spot("A3", "A", "Bin", "3", 3),
  spot("B", null, "Aisle", "B", 2, "S"),
  spot("Z", null, "Aisle", "Z", 3, "T"),
  spot("Z9", "Z", "Bin", "9", 1),
  spot("X", null, "Aisle", "X", 4, "OTHER"),
  spot("X1", "X", "Bin", "1", 1),
];
const part = (id: string, part_number: string, spot_id: string | null) => ({ id, name: `Part ${id}`, part_number, spot_id });
const products = [part("tee", "2603-10", "A1"), part("cap", "2603-8", "A1"), part("kit", "IK-2", "A3"), part("hose", "H-1", "B"), part("plug", "DP-1", null), part("ring", "OR-5", "Z9"), part("far", "F-1", "X1")];
const stocked = [
  { product_id: "tee", location_id: "S" },
  { product_id: "plug", location_id: "S" },
  { product_id: "ring", location_id: "S" }, // binned at T, also stocked at S: loose at S
  { product_id: "ring", location_id: "T" },
  { product_id: "far", location_id: "OTHER" },
];
const bins = countBins(spots, products, stocked, ["S", "T"]);

test("the count walk is every bin in walking order, then the parts with no bin", () => {
  assert.deepEqual(
    bins.map((b) => [b.id, b.code, b.location_id, b.parts.map((p) => p.id).join(",")]),
    [
      ["A1", "A-1", "S", "cap,tee"],
      ["A2", "A-2", "S", ""],
      ["A3", "A-3", "S", "kit"],
      ["B", "B", "S", "hose"],
      ["loose:S", "", "S", "plug,ring"],
      ["Z9", "Z-9", "T", "ring"],
    ],
  );
  assert.equal(bins[0].line, "Aisle A, Bin 1");
  assert.equal(bins[4].line, "Parts with no bin yet");
  assert.ok(isLoose(looseId("S")) && !isLoose("A1"));
  assert.ok(!bins.some((b) => b.location_id === "OTHER"), "another dealer's bins never show");
  assert.ok(!bins.some((b) => b.id === "A"), "an aisle with bins under it and no parts of its own isn't a stop");
  assert.ok(!bins.some((b) => b.id === "loose:T"), "no loose stop when every stocked part has a bin there");
});

test("parts in a bin are listed in part number order", () => {
  assert.deepEqual(bins[0].parts.map((p) => p.part_number), ["2603-8", "2603-10"]);
});

const now = Date.parse("2026-11-28T18:00:00Z");
const events = [
  { created_at: "2026-11-27T15:00:00Z", user_name: "Kim", detail: { bin_id: "A1" } },
  { created_at: "2026-11-20T15:00:00Z", user_name: "Lee", detail: { bin_id: "A1" } },
  { created_at: "2026-10-01T15:00:00Z", user_name: "Lee", detail: { bin_id: "A2" } },
  { created_at: "2026-11-28T10:00:00Z", user_name: "Doc", detail: { bin_id: "loose:S" } },
  { created_at: "2026-11-28T10:00:00Z", user_name: "Doc", detail: {} },
];
const seen = withLastCounts(bins, events);

test("each bin remembers its newest count", () => {
  assert.deepEqual([seen[0].last_at, seen[0].last_by], ["2026-11-27T15:00:00Z", "Kim"]);
  assert.deepEqual([seen[1].last_at, seen[1].last_by], ["2026-10-01T15:00:00Z", "Lee"]);
  assert.deepEqual([seen[2].last_at, seen[2].last_by], [null, ""]);
  assert.equal(seen[4].last_by, "Doc");
});

test("a bin is done for the round when it was counted within the dealer's days", () => {
  assert.equal(countedLately(seen[0], now, 30), true);
  assert.equal(countedLately(seen[1], now, 30), false, "counted 58 days ago");
  assert.equal(countedLately(seen[1], now, 60), true);
  assert.equal(countedLately(seen[2], now, 365), false, "never counted");
  assert.deepEqual(countProgress(seen, now, 30), { done: 2, total: 6 });
  assert.deepEqual(countProgress(seen, now, 60), { done: 3, total: 6 });
});

test("the next bin carries on down the aisle and wraps round", () => {
  assert.equal(nextBin(seen, "S", null, now, 30)?.id, "A2", "the first bin not done");
  assert.equal(nextBin(seen, "S", "A2", now, 30)?.id, "A3");
  assert.equal(nextBin(seen, "S", "A3", now, 30)?.id, "B");
  assert.equal(nextBin(seen, "S", "B", now, 30)?.id, "A2", "past the end it wraps to the first one still due");
  assert.equal(nextBin(seen, "T", null, now, 30)?.id, "Z9", "each location has its own walk");
  const all = seen.map((b) => ({ ...b, last_at: "2026-11-28T12:00:00Z" }));
  assert.equal(nextBin(all, "S", "A1", now, 30), null, "nothing is next once every bin is done");
  const one = all.map((b) => (b.id === "A3" ? { ...b, last_at: null } : b));
  assert.equal(nextBin(one, "S", "A3", now, 30), null, "the bin just counted is never its own next");
});

test("a scanned bin code finds its bin, whatever the case or spacing", () => {
  assert.equal(findBin(bins, "A-3")?.id, "A3");
  assert.equal(findBin(bins, " a-3 ")?.id, "A3");
  assert.equal(findBin(bins, "b")?.id, "B");
  assert.equal(findBin(bins, "A-9"), null);
  assert.equal(findBin(bins, ""), null, "the loose stop has no code to scan");
});

test("a blank box is left alone, 0 means none, and anything else has to be a whole number", () => {
  const parts = bins[0].parts;
  assert.deepEqual(countLines(parts, { cap: "4", tee: "" }), { lines: [{ product_id: "cap", qty: 4 }], blank: 1, problem: null });
  assert.deepEqual(countLines(parts, { cap: "0", tee: " 12 " }).lines, [{ product_id: "cap", qty: 0 }, { product_id: "tee", qty: 12 }]);
  assert.deepEqual(countLines(parts, {}), { lines: [], blank: 2, problem: null });
  for (const bad of ["-1", "1.5", "six", "100001", "1e3"]) assert.equal(countLines(parts, { cap: bad }).problem, "Enter each count as a whole number from 0 to 100000.", bad);
  assert.equal(countLines(parts, { cap: "100000" }).problem, null);
});

test("how often to count is one of the set choices", () => {
  assert.equal(readCountDays(null), DEFAULT_COUNT_DAYS);
  assert.equal(readCountDays({ days: 90 }), 90);
  assert.equal(readCountDays(60), 60);
  assert.equal(readCountDays({ days: 45 }), DEFAULT_COUNT_DAYS);
  assert.ok(COUNT_DAY_CHOICES.includes(DEFAULT_COUNT_DAYS));
  assert.notEqual(countDaysKey("d1"), countDaysKey("d2"));
});

test("when a bin was counted reads in plain words", () => {
  assert.equal(agoText("2026-11-28T09:00:00Z", now), "today");
  assert.equal(agoText("2026-11-27T15:00:00Z", now), "yesterday");
  assert.equal(agoText("2026-11-16T18:00:00Z", now), "12 days ago");
  assert.equal(agoText(null, now), "");
});

test("the result of a bin count says what matched, changed and is waiting", () => {
  const o = (from: number, to: number, held = false) => ({ product_id: "x", name: "X", from, to, held });
  assert.equal(outcomeText("Bin A-1", [o(4, 4), o(6, 4), o(2, 2)], 0), "Bin A-1 saved. 2 counts matched, 1 count changed.");
  assert.equal(outcomeText("Bin A-1", [o(6, 60, true)], 2), "Bin A-1 saved. 1 count is waiting for a manager, 2 parts were left as they were.");
  assert.equal(outcomeText("Bin A-2", [], 0), "Bin A-2 saved. Nothing to count here.");
  assert.equal(outcomeText("Bin A-1", [], 1), "Bin A-1 saved. 1 part was left as it was.");
});

test("a bin count goes on the activity record in plain words", () => {
  assert.equal(eventText({ action: "bin_counted", user_name: "Kim", detail: { bin: "A-1", parts: 3, changed: 1, held: 1 } }), "Kim counted bin A-1: 3 parts, 1 changed, 1 waiting for a manager");
  assert.equal(eventText({ action: "bin_counted", user_name: "Kim", detail: { bin: "A-2", parts: 0, changed: 0, held: 0 } }), "Kim counted bin A-2: empty");
  assert.equal(eventText({ action: "bin_counted", user_name: "Kim", detail: { bin: "", parts: 1, changed: 0, held: 0 } }), "Kim counted the parts with no bin: 1 part");
});
