import test from "node:test";
import assert from "node:assert/strict";
import { isTestShop, testShopProblem, TEST_SHOP_NOTICE } from "../lib/test-shop.ts";

test("only a dealer marked as one is a test shop", () => {
  assert.equal(isTestShop({ id: "d", is_test: true }), true);
  assert.equal(isTestShop({ id: "d", is_test: false }), false);
  // Before the database change has run the column isn't there.
  assert.equal(isTestShop({ id: "d" }), false);
  assert.equal(isTestShop({ id: "d", is_test: "true" }), false);
  assert.equal(isTestShop(null), false);
  assert.equal(isTestShop(undefined), false);
});

test("the database's refusals come back in plain words", () => {
  assert.equal(testShopProblem("a test shop cannot take real orders"), "A test shop can't take real orders.");
  assert.equal(testShopProblem("ERROR: a test shop cannot have a live store"), "A test shop can't have a live store.");
  assert.equal(testShopProblem("Backroad Iron cannot be a test shop"), "Backroad Iron can't be a test shop.");
  assert.equal(testShopProblem("duplicate key value violates unique constraint"), null);
  assert.equal(testShopProblem(""), null);
});

test("the notice says plainly that nothing is real", () => {
  assert.match(TEST_SHOP_NOTICE, /test shop/i);
  assert.match(TEST_SHOP_NOTICE, /real/);
});
