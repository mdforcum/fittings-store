import assert from "node:assert/strict";
import { test } from "node:test";
import type { CountBin } from "../lib/counting.ts";
import type { LookupIndex } from "../lib/lookup.ts";
import { afterPut, binOf, putScan, putText, realBins } from "../lib/putaway.ts";
import { eventText } from "../lib/roles.ts";

const part = (id: string, part_number: string, name: string) => ({ id, name, part_number });
const parts = [part("ring", "OR-5", "O-ring"), part("nut", "N-8", "Tube nut"), part("cap8", "830-FS-8", "JIC cap"), part("cap10", "830-FS-10", "JIC cap")];
const bin = (id: string, code: string, ids: string[]): CountBin => ({ id, code, line: `Bin ${code}`, location_id: "S", parts: parts.filter((p) => ids.includes(p.id)), last_at: null, last_by: "" });
const bins = [bin("b1", "M-1", ["ring"]), bin("b2", "M-2", []), { ...bin("loose:S", "", ["nut"]), line: "Parts with no bin yet" }];
const index: LookupIndex = { codes: [{ norm: "012345678905", product_id: "nut", label: "UPC 012345678905" }], bins: [], pairs: {} };

test("a bin's code picks the bin to fill", () => {
  const s = putScan(bins, parts, index, " m-2 ", null);
  assert.equal(s.kind, "bin");
  assert.equal(s.kind === "bin" && s.bin.id, "b2");
  assert.equal(putScan(bins, parts, index, "M-1", "b2").kind, "bin", "scanning another bin switches bins");
});

test("with a bin picked, one clear part is put in it", () => {
  assert.deepEqual(putScan(bins, parts, index, "OR-5", "b2"), { kind: "part", id: "ring" });
  assert.deepEqual(putScan(bins, parts, index, "012345678905", "b2"), { kind: "part", id: "nut" }, "a linked barcode finds its part");
});

test("with no bin picked yet, the page asks for the bin first", () => {
  assert.deepEqual(putScan(bins, parts, index, "OR-5", null), { kind: "need_bin", id: "ring" });
});

test("a few near matches are offered to tap; nothing known says so", () => {
  const s = putScan(bins, parts, index, "JIC cap", "b2");
  assert.equal(s.kind, "pick");
  assert.deepEqual(s.kind === "pick" && [...s.ids].sort(), ["cap10", "cap8"]);
  assert.deepEqual(putScan(bins, parts, index, "ZZZ-999", "b2"), { kind: "none" });
  assert.deepEqual(putScan(bins, parts, index, "   ", "b2"), { kind: "none" });
});

test("the no-bin stop is not a bin to put parts in", () => {
  assert.deepEqual(realBins(bins).map((b) => b.id), ["b1", "b2"]);
  assert.equal(binOf(bins, "ring")?.code, "M-1");
  assert.equal(binOf(bins, "nut"), null, "a part with no bin yet is nowhere");
});

test("putting a part in a bin takes it out of wherever it was", () => {
  const moved = afterPut(bins, parts[0], "b2");
  assert.deepEqual(moved.map((b) => [b.id, b.parts.map((p) => p.id).join(",")]), [["b1", ""], ["b2", "ring"], ["loose:S", "nut"]]);
  const binned = afterPut(moved, parts[1], "b2");
  assert.deepEqual(binned.map((b) => [b.id, b.parts.map((p) => p.id).join(",")]), [["b1", ""], ["b2", "nut,ring"], ["loose:S", ""]], "kept in part number order, and off the no-bin list");
  assert.equal(afterPut(bins, parts[0], "b1")[0].parts.length, 1, "putting it where it already is changes nothing");
});

test("the page and the record say where the part went", () => {
  assert.equal(putText("O-ring", "M-2", "M-1"), "O-ring is now in bin M-2 (it was in M-1).");
  assert.equal(putText("Tube nut", "M-2", null), "Tube nut is now in bin M-2.");
  assert.equal(putText("O-ring", "M-1", "M-1"), "O-ring was already in bin M-1.");
  assert.equal(eventText({ action: "put_away", user_name: "Kim", detail: { name: "O-ring", bin: "M-2", was: "M-1" } }), "Kim put O-ring in bin M-2 (it was in M-1)");
  assert.equal(eventText({ action: "put_away", user_name: "Kim", detail: { name: "Tube nut", bin: "M-2", was: null } }), "Kim put Tube nut in bin M-2");
});
