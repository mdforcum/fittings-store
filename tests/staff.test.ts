import assert from "node:assert/strict";
import { test } from "node:test";
import { auditDetail, canDo, canSee, isRead, readStaffRole, staffEventText } from "../lib/staff.ts";

test("the owner password can do everything", () => {
  for (const a of ["order.return", "settings.save", "staff.save", "staff.disable", "product.delete", "anything.new"]) assert.equal(canDo("owner", a), true, a);
});

test("a manager can do everything except manage the back-office logins", () => {
  for (const a of ["order.return", "core.return", "settings.save", "statements.pay", "dealer_user.save", "product.delete", "label.void"]) assert.equal(canDo("manager", a), true, a);
  for (const a of ["staff.save", "staff.role", "staff.disable", "staff.list", "staff.anything"]) assert.equal(canDo("manager", a), false, a);
  assert.equal(canDo("manager", "staff.activity"), true, "a manager may read the record");
});

test("staff do the day's work but not refunds, statements, settings, dealers or deletes", () => {
  for (const a of ["order.update", "label.buy", "label.rates", "counter.sale", "qty.adjust", "qty.count", "qty.transfer", "import.apply", "product.create", "product.update", "price.set", "upc.link", "quote.update", "return.ask", "return.checks", "return.check.close", "home.load", "lookup.index", "labels.style.save", "stock.history"])
    assert.equal(canDo("staff", a), true, a);
  for (const a of ["order.return", "core.return", "label.void", "product.delete", "labels.save", "settings.save", "routing.save", "statements.load", "statements.pay", "statements.fees", "dealer.save", "dealer.activity", "dealer_user.list", "dealer_user.save", "dealer_user.role", "dealer_user.disable", "storefront.save", "stripe.webhook", "zips.load", "location.save", "staff.list", "staff.save", "staff.activity"])
    assert.equal(canDo("staff", a), false, a);
});

test("new actions in a closed family are closed to staff from the start", () => {
  assert.equal(canDo("staff", "settings.something_new"), false);
  assert.equal(canDo("staff", "statements.export"), false);
  assert.equal(canDo("staff", "dealer_user.reset"), false);
  assert.equal(canDo("staff", "labels.style.save"), true, "labels.save is closed by name, not the whole labels family");
});

test("staff don't see the pages they can't use", () => {
  for (const t of ["dealers", "statements", "settings"]) {
    assert.equal(canSee("staff", t), false, t);
    assert.equal(canSee("manager", t), true, t);
    assert.equal(canSee("owner", t), true, t);
  }
  for (const t of ["home", "orders", "counter", "inventory", "spots", "machines"]) assert.equal(canSee("staff", t), true, t);
});

test("a role that isn't manager is staff", () => {
  assert.equal(readStaffRole("manager"), "manager");
  assert.equal(readStaffRole("staff"), "staff");
  assert.equal(readStaffRole("owner"), "staff", "nobody is made owner by a stored value");
  assert.equal(readStaffRole(undefined), "staff");
});

test("only changes go on the record, never look-ups", () => {
  for (const a of ["dealer_user.list", "home.load", "label.rates", "label.url", "stock.history", "lookup.index", "lookup.photo", "return.checks", "staff.activity", "statements.load"]) assert.equal(isRead(a), true, a);
  for (const a of ["order.return", "qty.adjust", "label.buy", "settings.save", "staff.save", "return.ask", "upc.link"]) assert.equal(isRead(a), false, a);
});

test("the record keeps what was touched, never a password, an email or free text", () => {
  const d = auditDetail({ action: "dealer_user.save", dealer_id: "d-1", email: "kim@x.example", password: "hunter2hunter2", name: "Kim", reason: "long story", order_id: "o-1", qty: 3, status: "shipped", role: "worker", lines: [{}, {}], restock: true, id: 7 });
  assert.deepEqual(d, { order_id: "o-1", dealer_id: "d-1", id: 7, qty: 3, status: "shipped", role: "worker", lines: 2 });
  assert.ok(!JSON.stringify(d).includes("hunter2") && !JSON.stringify(d).includes("kim@"));
  assert.deepEqual(auditDetail({ order_id: "x".repeat(200), qty: Number.NaN }), {});
});

test("the record reads in plain words", () => {
  assert.equal(staffEventText({ user_name: "Kim", action: "order.return" }), "Kim recorded a return or refund");
  assert.equal(staffEventText({ user_name: "Owner", action: "staff.save" }), "Owner added a back-office login or reset its password");
  assert.equal(staffEventText({ user_name: "", action: "qty.count" }), "Someone set a count");
  assert.equal(staffEventText({ user_name: "Kim", action: "brand.new" }), "Kim did: brand.new");
});
