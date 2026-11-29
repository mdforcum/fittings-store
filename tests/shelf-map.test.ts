import assert from "node:assert/strict";
import { test } from "node:test";
import { NOT_YOURS, RUN_MAX, codeRun, mapOf, mySpots, planSave, removeProblem, suggestTopCode, topFor } from "../lib/shelf-map.ts";

const spot = (id: string, parent_id: string | null, level: string, code: string, location_id: string | null = null, label = "") => ({ id, parent_id, level, code, label, sort: 0, location_id });
// Backroad Iron's shop (BRI), McCormick's shop (MCD) with an aisle and two bins, and a second McCormick shop with no map.
const spots = [
  spot("H", null, "Location", "BRI", "house"),
  spot("HA", "H", "Aisle", "A"),
  spot("H1", "HA", "Bin", "1"),
  spot("M", null, "Location", "MCD", "mcd"),
  spot("MA", "M", "Aisle", "A"),
  spot("M1", "MA", "Bin", "1"),
  spot("M2", "MA", "Bin", "2"),
  spot("MB", "M", "Aisle", "B"),
];
const mine = ["mcd", "mcd2"];

test("a dealer sees only the shelf maps of its own shops", () => {
  assert.deepEqual(mySpots(spots, mine).map((s) => s.id), ["M", "MA", "M1", "M2", "MB"]);
  assert.equal(mapOf(spots, "M2"), "mcd");
  assert.equal(mapOf(spots, "H1"), "house");
  assert.equal(topFor(spots, "mcd")?.id, "M");
  assert.equal(topFor(spots, "mcd2"), null);
});

test("adding a bin inside one of my aisles", () => {
  const p = planSave(spots, mine, { parent_id: "MA", level: "Bin", code: "3", label: "Top shelf" });
  assert.ok(p.ok && p.kind === "add");
  assert.deepEqual(p.rows, [{ parent_id: "MA", level: "Bin", code: "3", label: "Top shelf", sort: 0 }]);
  assert.deepEqual(p.codes, ["MCD-A-3"]);
  assert.equal(p.location_id, "mcd");
});

test("adding a row of bins counts up from the code and keeps leading zeros", () => {
  assert.deepEqual(codeRun("3", 3), ["3", "4", "5"]);
  assert.deepEqual(codeRun("B08", 3), ["B08", "B09", "B10"]);
  assert.equal(codeRun("A", 3), null, "a code with no number can't count up");
  assert.equal(codeRun("99998", 5)?.length, 5);
  assert.equal(codeRun("999998", 5), null, "codes past 6 characters don't fit");
  const p = planSave(spots, mine, { parent_id: "MB", level: "Bin", code: "01", label: "ignored for a row", count: 12 });
  assert.ok(p.ok && p.kind === "add");
  assert.equal(p.rows.length, 12);
  assert.deepEqual([p.codes[0], p.codes[11]], ["MCD-B-01", "MCD-B-12"]);
  assert.ok(p.rows.every((r) => r.label === ""), "a row of bins is named by level and code");
});

test("a row that would reuse a code is refused, naming the code", () => {
  const p = planSave(spots, mine, { parent_id: "MA", level: "Bin", code: "2", label: "", count: 3 });
  assert.deepEqual(p, { ok: false, message: "Code 2 is already used there. Pick another.", status: 400 });
  const big = planSave(spots, mine, { parent_id: "MA", level: "Bin", code: "10", label: "", count: RUN_MAX + 1 });
  assert.ok(!big.ok && big.message === `Add 1 to ${RUN_MAX} at a time.`);
});

test("nothing can be added to, changed on or removed from another shop's map", () => {
  for (const p of [
    planSave(spots, mine, { parent_id: "HA", level: "Bin", code: "9", label: "" }),
    planSave(spots, mine, { id: "H1", level: "Bin", code: "9", label: "" }),
    planSave(spots, mine, { id: "nope", level: "Bin", code: "9", label: "" }),
  ]) assert.deepEqual(p, { ok: false, message: NOT_YOURS, status: 403 });
  assert.deepEqual(removeProblem(spots, mine, "H1", 0), { message: NOT_YOURS, status: 403 });
  const move = planSave(spots, mine, { id: "M1", parent_id: "HA", level: "Bin", code: "1", label: "" });
  assert.ok(!move.ok && move.status === 403, "a bin can't be moved onto another shop's map");
});

test("changing a spot keeps it on its map and reports the old and new codes", () => {
  const rename = planSave(spots, mine, { id: "M2", level: "Bin", code: "7", label: "Fittings" });
  assert.ok(rename.ok && rename.kind === "change");
  assert.deepEqual([rename.was, rename.code, rename.row.parent_id, rename.row.label], ["MCD-A-2", "MCD-A-7", "MA", "Fittings"]);
  const move = planSave(spots, mine, { id: "M2", parent_id: "MB", level: "Bin", code: "2", label: "" });
  assert.ok(move.ok && move.kind === "change" && move.code === "MCD-B-2" && move.row.parent_id === "MB");
  const clash = planSave(spots, mine, { id: "M2", level: "Bin", code: "1", label: "" });
  assert.ok(!clash.ok && clash.message === "Code 1 is already used there. Pick another.");
  const loop = planSave(spots, mine, { id: "MA", parent_id: "M1", level: "Aisle", code: "A", label: "" });
  assert.ok(!loop.ok && loop.message === "A spot can't go inside itself.");
});

test("the top of a map stays the top, with a code no other shop uses", () => {
  const taken = planSave(spots, mine, { id: "M", level: "Location", code: "BRI", label: "" });
  assert.ok(!taken.ok && taken.message === "Code BRI is already used by another shelf map. Pick another.");
  const inside = planSave(spots, mine, { id: "M", parent_id: "MA", level: "Location", code: "MCD", label: "" });
  assert.ok(!inside.ok);
  const ok = planSave(spots, mine, { id: "M", level: "Location", code: "MCD", label: "McCormick shop" });
  assert.ok(ok.ok && ok.kind === "change" && ok.row.parent_id === null);
});

test("a shop with no map can start one, once", () => {
  const p = planSave(spots, mine, { location_id: "mcd2", level: "Location", code: "MC2", label: "Second shop" });
  assert.ok(p.ok && p.kind === "add");
  assert.deepEqual(p.rows, [{ parent_id: null, level: "Location", code: "MC2", label: "Second shop", sort: 0, location_id: "mcd2" }]);
  assert.ok(!planSave(spots, mine, { location_id: "mcd", level: "Location", code: "X", label: "" }).ok, "a shop has one shelf map");
  assert.deepEqual(planSave(spots, mine, { location_id: "house", level: "Location", code: "X", label: "" }), { ok: false, message: "Pick one of your shops.", status: 403 });
  assert.ok(!planSave(spots, mine, { location_id: "mcd2", level: "Location", code: "MCD", label: "" }).ok, "another map's code is taken");
  assert.equal(suggestTopCode(spots, "MCD", "McCormick two"), "MCD2");
  assert.equal(suggestTopCode(spots, "", "East shop"), "EAST");
});

test("a spot is removed only when nothing is in it", () => {
  assert.equal(removeProblem(spots, mine, "M2", 0), null);
  assert.deepEqual(removeProblem(spots, mine, "MA", 0), { message: "Remove or move the spots inside it first.", status: 400 });
  assert.deepEqual(removeProblem(spots, mine, "M1", 1), { message: "1 part sits here. Move it to another bin first.", status: 400 });
  assert.deepEqual(removeProblem(spots, mine, "M1", 3), { message: "3 parts sit here. Move them to another bin first.", status: 400 });
});

test("bad levels and codes are turned down in plain words", () => {
  assert.ok(!planSave(spots, mine, { parent_id: "MA", level: "", code: "3", label: "" }).ok);
  const p = planSave(spots, mine, { parent_id: "MA", level: "Bin", code: "too-long-code", label: "" });
  assert.ok(!p.ok && p.message === "A code is 1 to 6 letters or digits, like 07 or B.");
});

test("new spots list after the ones already there", () => {
  const sorted = spots.map((s) => (s.id === "M1" ? { ...s, sort: 1 } : s.id === "M2" ? { ...s, sort: 2 } : s));
  const p = planSave(sorted, mine, { parent_id: "MA", level: "Bin", code: "12", label: "" });
  assert.ok(p.ok && p.kind === "add" && p.rows[0].sort === 2);
});
