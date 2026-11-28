import assert from "node:assert/strict";
import { test } from "node:test";
import { askProblem, askable, backLines, decide, linesText, readCheck, resultGroups, resultText, returnCheckProblem, sameLines } from "../lib/return-checks.ts";
import { eventText } from "../lib/roles.ts";

const pulled = [
  { product_id: "cap", location_id: "M", qty: 3 },
  { product_id: "tee", location_id: "M", qty: 1 },
  { product_id: "cap", location_id: "H", qty: 2 },
];
const back = [
  { product_id: "cap", location_id: "M", qty: 1 },
  { product_id: "tee", location_id: "M", qty: 1 },
  { product_id: "cap", location_id: null, qty: 1 },
];

test("only parts that came off that dealer's shelf, and aren't back yet, can be asked about", () => {
  assert.deepEqual(askable(pulled, back, "M"), { cap: 2 });
  assert.deepEqual(askable(pulled, back, "H"), { cap: 2 });
  assert.deepEqual(askable(pulled, [], "M"), { cap: 3, tee: 1 });
  assert.deepEqual(askable(pulled, back, "X"), {});
});

test("an ask is checked against what can still come back", () => {
  const name = (id: string) => ({ cap: "JIC cap", tee: "Tee" })[id] ?? id;
  const allowed = { cap: 2 };
  assert.equal(askProblem([], allowed, name), "Pick the parts coming back.");
  assert.equal(askProblem([{ product_id: "cap", qty: 2 }], allowed, name), null);
  assert.equal(askProblem([{ product_id: "cap", qty: 3 }], allowed, name), "Only 2 of JIC cap came off that dealer's shelf and can still come back.");
  assert.equal(askProblem([{ product_id: "tee", qty: 1 }], allowed, name), "Tee didn't come off that dealer's shelf for this order.");
  assert.equal(askProblem([{ product_id: "cap", qty: 0 }], allowed, name), "Enter how many are coming back, 1 or more.");
  assert.equal(askProblem([{ product_id: "cap", qty: 1.5 }], allowed, name), "Enter how many are coming back, 1 or more.");
});

const row = {
  id: 7,
  order_id: "o1",
  location_id: "M",
  dealer_id: "d1",
  lines: [{ product_id: "cap", name: "JIC cap", part_number: "C-1", qty: 2 }, { product_id: "tee", name: "Tee", part_number: "T-1", qty: 1 }, { product_id: "", qty: 4 }, "junk"],
  reason: "Wrong size",
  status: "waiting",
  result: [],
  dealer_note: "",
  decided_name: "",
  decided_at: null,
  asked_at: "2026-11-28T15:00:00Z",
};
const check = readCheck(row);

test("a stored check is read into a clean shape", () => {
  assert.equal(check.lines.length, 2);
  assert.equal(linesText(check.lines), "2 × C-1 JIC cap, 1 × T-1 Tee");
  assert.equal(readCheck({ ...row, status: "odd", lines: null, result: "x" }).status, "waiting");
  assert.deepEqual(readCheck({ ...row, lines: null }).lines, []);
});

test("the manager's answer: blank means all came back, and nothing that didn't come back is restocked", () => {
  assert.deepEqual(decide(check, {}, {}).result, [{ product_id: "cap", qty_back: 2, restock: true }, { product_id: "tee", qty_back: 1, restock: true }]);
  assert.deepEqual(decide(check, { cap: "1", tee: "0" }, { cap: false, tee: true }).result, [{ product_id: "cap", qty_back: 1, restock: false }, { product_id: "tee", qty_back: 0, restock: false }]);
  assert.equal(decide(check, { cap: "3" }, {}).problem, "For JIC cap, enter how many came back: 0 to 2.");
  assert.equal(decide(check, { tee: "one" }, {}).problem, "For Tee, enter how many came back: 0 to 1.");
});

test("the back office reads the answer in plain words and as two piles", () => {
  const done = readCheck({ ...row, status: "checked", result: [{ product_id: "cap", qty_back: 2, restock: true }, { product_id: "tee", qty_back: 1, restock: false }] });
  assert.equal(resultText(done), "2 of 2 JIC cap came back, good to sell again. 1 of 1 Tee came back, not fit to sell.");
  assert.deepEqual(resultGroups(done), { good: [{ product_id: "cap", qty: 2 }], bad: [{ product_id: "tee", qty: 1 }] });
  assert.deepEqual(backLines(done), [{ product_id: "cap", qty: 2 }, { product_id: "tee", qty: 1 }], "everything that came back is recorded as returned");
  assert.ok(sameLines(backLines(done), [{ product_id: "tee", qty: 1 }, { product_id: "cap", qty: 2 }]));
  assert.ok(!sameLines(backLines(done), [{ product_id: "cap", qty: 2 }]));
  assert.ok(!sameLines(backLines(done), [{ product_id: "cap", qty: 1 }, { product_id: "tee", qty: 1 }]));
  const none = readCheck({ ...row, status: "checked", result: [{ product_id: "cap", qty_back: 0, restock: false }, { product_id: "tee", qty_back: 0, restock: false }] });
  assert.equal(resultText(none), "0 of 2 JIC cap came back. 0 of 1 Tee came back.");
  assert.deepEqual(resultGroups(none), { good: [], bad: [] });
});

test("the database's refusals read in plain words", () => {
  assert.equal(returnCheckProblem("manager needed"), "A manager has to check a return.");
  assert.equal(returnCheckProblem("already decided"), "Someone already checked that return.");
  assert.equal(returnCheckProblem("more came back than were asked about"), "That's more than were asked about. Check the numbers.");
  assert.equal(returnCheckProblem("boom"), "That didn't save. Try again.");
});

test("a checked return goes on the activity record", () => {
  assert.equal(eventText({ action: "return_checked", user_name: "Doc", order_number: 5008, detail: { back: 1, asked: 3 } }), "Doc checked a return on order #5008: 1 of 3 came back");
  assert.equal(eventText({ action: "return_checked", user_name: "Doc", detail: { back: 2, asked: 2 } }), "Doc checked a return on an order: 2 of 2 came back");
});
