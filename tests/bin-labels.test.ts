import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_STYLES, FINE_BAR_MILS, HOUSE, QR_GAP, SHEETS, barMils, barRoom, binLabels, fineBars, fitsLetter, labelStylesKey, pagesOf, partLabels, readStyles, sheetById, styleOf } from "../lib/bin-labels.ts";
import type { Spot } from "../lib/shelf.ts";

const s = (id: string, parent_id: string | null, level: string, code: string, sort = 0): Spot => ({ id, parent_id, level, code, label: "", sort });
const spots: Spot[] = [
  s("mcd", null, "Location", "MCD", 2),
  s("a", "mcd", "Aisle", "A", 1),
  s("a1", "a", "Bin", "1", 1),
  s("a2", "a", "Bin", "2", 2),
  s("b", "mcd", "Aisle", "B", 2),
  s("main", null, "Location", "MAIN", 1),
  s("m1", "main", "Bin", "7", 1),
];

test("every spot gets a label, in shelf order, and bins are marked as bins", () => {
  const all = binLabels(spots);
  assert.deepEqual(all.map((l) => [l.code, l.leaf, l.top]), [
    ["MAIN", false, "main"],
    ["MAIN-7", true, "main"],
    ["MCD", false, "mcd"],
    ["MCD-A", false, "mcd"],
    ["MCD-A-1", true, "mcd"],
    ["MCD-A-2", true, "mcd"],
    ["MCD-B", true, "mcd"],
  ]);
  assert.equal(all.find((l) => l.code === "MCD-A-2")?.line, "Location MCD, Aisle A, Bin 2");
});

test("a dealer gets only the spots under its own locations", () => {
  const mine = binLabels(spots, new Set(["mcd"]));
  assert.ok(mine.length === 5 && mine.every((l) => l.code.startsWith("MCD")));
  assert.deepEqual(binLabels(spots, new Set()), []);
});

test("sheets fit the paper, and labels fill them in order with room to skip used places", () => {
  assert.ok(SHEETS.every(fitsLetter), "every layout fits US letter paper");
  assert.equal(sheetById("shipping").cols, 2);
  assert.equal(sheetById("nope").id, "address");
  const address = sheetById("address");
  const labels = Array.from({ length: 65 }, (_, i) => i);
  const pages = pagesOf(labels, address);
  assert.deepEqual(pages.map((p) => p.length), [30, 30, 5]);
  const skipped = pagesOf(labels, address, 28);
  assert.deepEqual(skipped.map((p) => p.length), [30, 30, 30, 3]);
  assert.deepEqual(skipped[0].slice(26, 30), [null, null, 0, 1], "blank places first, then the labels");
  assert.deepEqual(pagesOf([], address, 5), [], "nothing to print makes no sheets");
  assert.equal(pagesOf(labels, address, 999)[0].filter((x) => x === null).length, 29, "a sheet is never skipped whole");
});

test("each kind of label keeps its own choice of bar code, QR code or both", () => {
  assert.deepEqual(readStyles(null), DEFAULT_STYLES);
  assert.deepEqual(DEFAULT_STYLES, { bin: "bar", level: "bar", part: "bar" }, "nothing changes until a shop picks");
  assert.deepEqual(readStyles({ bin: "qr", level: "both" }), { bin: "qr", level: "both", part: "bar" });
  assert.deepEqual(readStyles({ bin: "hologram", level: 7, part: "qr" }), { bin: "bar", level: "bar", part: "qr" });
  assert.deepEqual(binLabels(spots).map((l) => l.kind).join(","), "level,bin,level,level,bin,bin,bin", "bins are the spots with nothing under them");
});

test("part labels carry the part number, once each, in number order", () => {
  const labels = partLabels([
    { id: "b", name: "JIC cap", part_number: "830-FS-10" },
    { id: "a", name: "JIC cap", part_number: "830-FS-8" },
    { id: "c", name: "No number", part_number: "" },
    { id: "d", name: "Odd", part_number: "Ünï" },
    { id: "e", name: "Twin", part_number: "830-FS-8" },
  ]);
  assert.deepEqual(labels.map((l) => [l.code, l.line, l.kind]), [["830-FS-8", "JIC cap", "part"], ["830-FS-10", "JIC cap", "part"]]);
  assert.ok(labels.every((l) => l.id.startsWith("part:")));
});

test("each shop's choice is kept under its own key", () => {
  assert.equal(labelStylesKey(HOUSE), "label_styles:house");
  assert.notEqual(labelStylesKey("dealer-1"), labelStylesKey("dealer-2"), "one shop saving can't undo another");
});

test("a label prints in the style picked for its kind", () => {
  const styles = readStyles({ bin: "qr", level: "both", part: "bar" });
  const all = binLabels(spots);
  assert.equal(styleOf(all.find((l) => l.kind === "bin")!, styles), "qr");
  assert.equal(styleOf(all.find((l) => l.kind === "level")!, styles), "both");
  assert.equal(styleOf(partLabels([{ id: "p", name: "Cap", part_number: "830-FS-8" }])[0], styles), "bar");
});

test("a QR code fits inside every sheet's label, with room left for the words", () => {
  for (const s of SHEETS) {
    assert.ok(s.qr > 0 && s.qr <= s.height - 0.12, `${s.id}: the QR code fits the label's height`);
    assert.ok(barRoom(s, "both") >= 1, `${s.id}: at least an inch is left beside the QR code`);
    assert.ok(Math.abs(barRoom(s, "bar") - barRoom(s, "both") - s.qr - QR_GAP) < 1e-9);
    assert.equal(barRoom(s, "qr"), barRoom(s, "bar"), "only printing both squeezes the bar code");
  }
});

test("long codes on small labels are called out, and QR codes never are", () => {
  const address = sheetById("address");
  const big = sheetById("shipping");
  const short = { id: "1", code: "A-3", line: "", top: "", leaf: true, kind: "bin" as const };
  const long = { ...short, id: "2", code: "MCD-AISLE-A-SECTION-03-BIN-2" };
  assert.ok(barMils(short.code, address, "bar") > FINE_BAR_MILS);
  assert.ok(barMils(long.code, address, "bar") < FINE_BAR_MILS);
  assert.ok(barMils(short.code, address, "both") < barMils(short.code, address, "bar"), "sharing the label with a QR code narrows the bars");
  assert.equal(fineBars([short, long], address, readStyles({ bin: "bar" })), 1);
  assert.equal(fineBars([short, long], address, readStyles({ bin: "both" })), 1);
  assert.equal(fineBars([short, long], address, readStyles({ bin: "qr" })), 0);
  assert.ok(barMils(long.code, big, "bar") > barMils(long.code, address, "bar"), "a bigger label gives the bars more room");
});
