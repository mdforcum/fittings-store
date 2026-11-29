import assert from "node:assert/strict";
import { test } from "node:test";
import { binFinder, legacyPlacements, partsBySpot, spotLocation } from "../lib/bins.ts";
import { countBins } from "../lib/counting.ts";

const spot = (id: string, parent_id: string | null, level: string, code: string, sort: number, location_id: string | null = null) => ({ id, parent_id, level, code, label: "", sort, location_id });
// Backroad Iron's shop H, a dealer's shop D, and a shelf map with no location.
const spots = [spot("H", null, "Shop", "H", 1, "house"), spot("H1", "H", "Bin", "1", 1), spot("D", null, "Shop", "D", 2, "dealer"), spot("D1", "D", "Bin", "1", 1), spot("D2", "D", "Bin", "2", 2), spot("N", null, "Shop", "N", 3, null), spot("N1", "N", "Bin", "1", 1)];

test("a bin belongs to the shop its shelf map belongs to", () => {
  assert.equal(spotLocation(spots, "H1"), "house");
  assert.equal(spotLocation(spots, "D2"), "dealer");
  assert.equal(spotLocation(spots, "N1"), null);
  assert.equal(spotLocation(spots, "gone"), null);
});

test("the old single bin reads as a bin at that bin's own shop", () => {
  const rows = legacyPlacements([{ id: "cap", spot_id: "D1" }, { id: "tee", spot_id: "H1" }, { id: "nut", spot_id: null }, { id: "old", spot_id: "gone" }], spots);
  assert.deepEqual(rows, [{ product_id: "cap", spot_id: "D1", location_id: "dealer" }, { product_id: "tee", spot_id: "H1", location_id: "house" }]);
});

const rows = [
  { product_id: "cap", spot_id: "H1", location_id: "house" },
  { product_id: "cap", spot_id: "D2", location_id: "dealer" },
  { product_id: "tee", spot_id: "D1", location_id: "dealer" },
  { product_id: "nut", spot_id: "N1", location_id: null },
];

test("each shop has its own bin for the same part", () => {
  const at = binFinder(rows);
  assert.equal(at("cap", "house"), "H1");
  assert.equal(at("cap", "dealer"), "D2");
  assert.equal(at("tee", "house"), null, "a part binned only at the dealer has no bin at Backroad Iron");
  assert.equal(at("nut", null), "N1");
  assert.equal(at("nope", "dealer"), null);
});

test("a bin lists the parts kept in it", () => {
  assert.deepEqual(partsBySpot(rows).get("D2"), ["cap"]);
  assert.deepEqual(partsBySpot([...rows, { product_id: "nut", spot_id: "D2", location_id: "dealer" }]).get("D2"), ["cap", "nut"]);
});

test("the count walk shows a part in each shop's own bin, and never as loose where it has one", () => {
  const named = [{ id: "cap", name: "Cap", part_number: "C-1" }, { id: "tee", name: "Tee", part_number: "T-1" }];
  const stocked = [{ product_id: "cap", location_id: "house" }, { product_id: "cap", location_id: "dealer" }, { product_id: "tee", location_id: "house" }, { product_id: "tee", location_id: "dealer" }];
  const walk = countBins(spots, named, stocked, ["house", "dealer"], rows);
  assert.deepEqual(
    walk.map((b) => [b.id, b.location_id, b.parts.map((p) => p.id).join(",")]),
    [["H1", "house", "cap"], ["loose:house", "house", "tee"], ["D1", "dealer", "tee"], ["D2", "dealer", "cap"]],
  );
});

test("a dealer's count walk never shows another shop's bin", () => {
  const named = [{ id: "cap", name: "Cap", part_number: "C-1" }];
  const walk = countBins(spots, named, [{ product_id: "cap", location_id: "dealer" }], ["dealer"], rows);
  assert.deepEqual(walk.map((b) => [b.id, b.parts.length]), [["D1", 0], ["D2", 1]]);
});

test("with no per-shop bins given, the walk uses each part's own bin", () => {
  const walk = countBins(spots, [{ id: "cap", name: "Cap", part_number: "C-1", spot_id: "D1" }], [], ["dealer"]);
  assert.deepEqual(walk.map((b) => [b.id, b.parts.length]), [["D1", 1], ["D2", 0]]);
});
