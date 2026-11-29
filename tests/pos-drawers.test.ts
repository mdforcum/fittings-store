import assert from "node:assert/strict";
import { test } from "node:test";
import { countTotal, drawerError, drawerFor, expectedCash, overShort, overShortText, readDrawer } from "../lib/pos-drawers.ts";

test("what should be in a drawer follows cash taken, put in, paid out and moved to the safe", () => {
  assert.equal(expectedCash(10000, 2500, []), 12500);
  assert.equal(expectedCash(10000, 2500, [{ kind: "paid_out", amount_cents: 1500 }, { kind: "drop", amount_cents: 5000 }, { kind: "paid_in", amount_cents: 2000 }]), 8000);
  assert.equal(expectedCash(10000, -500, []), 9500, "cash handed back on a void comes out");
});

test("an open drawer shows what should be there now; a closed one keeps what it was at the close", () => {
  const moves = [{ id: 1, drawer_id: 7, kind: "drop", amount_cents: 3000, reason: "Safe", by_name: "Kim" }, { id: 2, drawer_id: 8, kind: "paid_in", amount_cents: 9999 }];
  const open = readDrawer({ id: 7, location_id: "L", opened_by: "u1", opened_by_name: "Kim", start_cents: 10000, closed_at: null }, 2500, moves);
  assert.equal(open.expected_cents, 9500);
  assert.equal(open.moves.length, 1);
  assert.equal(overShort(open), null);
  const closed = readDrawer({ id: 7, location_id: "L", start_cents: 10000, closed_at: "2026-11-29T23:00:00Z", expected_cents: 9500, counted_cents: 9400, close_note: "Wrong change" }, 2600, moves);
  assert.equal(closed.expected_cents, 9500, "cash written after the close doesn't move the close");
  assert.equal(overShort(closed), -100);
  assert.equal(overShortText(-100), "Short by $1.00");
  assert.equal(overShortText(250), "Over by $2.50");
  assert.equal(overShortText(0), "Even");
});

test("cash goes in the taker's own drawer, else the shop's only open one", () => {
  const d = (id: number, by: string, location_id = "L", closed = false) => ({ ...readDrawer({ id, location_id, opened_by: by, start_cents: 0, closed_at: closed ? "x" : null }, 0, []) });
  assert.equal(drawerFor([d(1, "kim")], "L", "lee")?.id, 1, "one open drawer takes everyone's cash");
  assert.equal(drawerFor([d(1, "kim"), d(2, "lee")], "L", "lee")?.id, 2);
  assert.equal(drawerFor([d(1, "kim"), d(2, "lee")], "L", "doc"), null, "two open and none theirs: no drawer");
  assert.equal(drawerFor([d(1, "kim", "L", true)], "L", "kim"), null, "a closed drawer takes nothing");
  assert.equal(drawerFor([d(1, "kim", "other")], "L", "kim"), null, "a drawer at another shop doesn't count");
});

test("a drawer is counted by bills and coins", () => {
  assert.equal(countTotal({ 10000: "1", 2000: "3", 500: "1", 100: "4", 25: "3", 1: "2" }), 16977);
  assert.equal(countTotal({}), 0);
  assert.equal(countTotal({ 2000: "abc", 100: " 5 " }), 500);
});

test("the database's drawer refusals are said in plain words", () => {
  assert.match(drawerError("drawer already open"), /already have a drawer open/);
  assert.match(drawerError('duplicate key value violates unique constraint "fittings_pos_drawers_open"'), /already have a drawer open/);
  assert.match(drawerError("say why it is off"), /doesn't match/);
  assert.match(drawerError("say why"), /what the cash is for/);
  assert.match(drawerError("more than in the drawer"), /more cash than the drawer/);
  assert.equal(drawerError("anything else"), "That didn't save. Try again.");
});
