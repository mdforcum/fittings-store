import assert from "node:assert/strict";
import { test } from "node:test";
import { COUNT_NEEDS_MANAGER, NOT_ALLOWED, PRICE_NEEDS_MANAGER, auditDetail, canDo, canSee, isRead, readStaffRole, staffEventText, whyNot } from "../lib/staff.ts";

test("the owner password can do everything", () => {
  for (const a of ["order.return", "settings.save", "staff.save", "staff.disable", "product.delete", "anything.new"]) assert.equal(canDo("owner", a), true, a);
});

test("a manager can do everything except manage the back-office logins", () => {
  for (const a of ["order.return", "core.return", "settings.save", "statements.pay", "dealer_user.save", "product.delete", "label.void"]) assert.equal(canDo("manager", a), true, a);
  for (const a of ["staff.save", "staff.role", "staff.disable", "staff.list", "staff.anything"]) assert.equal(canDo("manager", a), false, a);
  assert.equal(canDo("manager", "staff.activity"), true, "a manager may read the record");
});

test("staff do the day's work but not refunds, statements, settings, dealers or deletes", () => {
  for (const a of ["order.update", "label.buy", "label.rates", "counter.sale", "qty.transfer", "qty.transfer_many", "product.create", "product.update", "upc.link", "quote.update", "return.ask", "return.checks", "return.check.close", "home.load", "lookup.index", "labels.style.save", "stock.history"])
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

test("prices, costs and margins are a manager's", () => {
  for (const a of ["price.set", "price.bulk", "margin.set", "cost.set", "price.something_new"]) {
    assert.equal(whyNot("staff", a, { id: "tee", price_cents: 500 }), PRICE_NEEDS_MANAGER, a);
    assert.equal(whyNot("manager", a), null, a);
    assert.equal(whyNot("owner", a), null, a);
  }
  assert.equal(whyNot("staff", "product.update", { id: "tee", fields: { name: "Tee", price_cents: 500 } }), PRICE_NEEDS_MANAGER);
  assert.equal(whyNot("staff", "product.update", { id: "tee", fields: { name: "Tee" } }), null, "editing a part's name is fine");
});

test("setting or correcting a count is a manager's; receiving a shipment is not", () => {
  assert.equal(whyNot("staff", "qty.count", { id: "tee", qty: 4 }), COUNT_NEEDS_MANAGER);
  assert.equal(whyNot("staff", "import.apply", { lines: [] }), COUNT_NEEDS_MANAGER);
  assert.equal(whyNot("staff", "qty.adjust", { id: "tee", delta: 1 }), COUNT_NEEDS_MANAGER, "a plain plus one is a correction");
  assert.equal(whyNot("staff", "qty.adjust", { id: "tee", delta: -1, kind: "adjust" }), COUNT_NEEDS_MANAGER);
  assert.equal(whyNot("staff", "qty.adjust", { id: "tee", delta: -2, kind: "receive" }), COUNT_NEEDS_MANAGER, "a shipment can't take parts off");
  assert.equal(whyNot("staff", "qty.adjust", { id: "tee", delta: "5", kind: "receive" }), COUNT_NEEDS_MANAGER, "the amount has to be a number");
  assert.equal(whyNot("staff", "qty.adjust", { id: "tee", delta: 12, kind: "receive" }), null, "receiving a shipment");
  assert.equal(whyNot("staff", "qty.adjust", { id: "tee", delta: 1, kind: "return" }), null, "a part coming back");
  assert.equal(whyNot("staff", "product.update", { id: "tee", fields: { qty: 9 } }), COUNT_NEEDS_MANAGER, "no count by the side door");
  assert.equal(whyNot("staff", "product.update", { id: "tee", fields: { qty: 0 } }), COUNT_NEEDS_MANAGER);
  assert.equal(whyNot("staff", "product.create", { fields: { name: "New", qty: 5 } }), COUNT_NEEDS_MANAGER, "a new part can't arrive with a count");
  assert.equal(whyNot("staff", "product.create", { fields: { name: "New", qty: 0 } }), null);
  assert.equal(whyNot("staff", "product.create", { fields: { name: "New" } }), null);
  for (const a of ["qty.count", "qty.adjust", "import.apply"]) assert.equal(whyNot("manager", a, {}), null, a);
  assert.equal(canDo("staff", "qty.transfer", { id: "tee", qty: 2 }), true, "moving stock between locations is everyday work");
});

test("everything else closed to staff keeps the plain refusal", () => {
  for (const a of ["order.return", "settings.save", "statements.pay", "dealer_user.save", "product.delete", "staff.list"]) assert.equal(whyNot("staff", a), NOT_ALLOWED, a);
});

test("changes on the other back-office pages are recorded by page, under the same rules", () => {
  assert.equal(staffEventText({ user_name: "Kim", action: "spots:spot.save" }), "Kim changed the shelf map (spot.save)");
  assert.equal(staffEventText({ user_name: "Kim", action: "catalog:details.save" }), "Kim edited the catalog (details.save)");
  assert.equal(staffEventText({ user_name: "Kim", action: "capture:photo" }), "Kim captured a part photo (photo)");
  assert.equal(staffEventText({ user_name: "Kim", action: "mystery:thing" }), "Kim did: mystery:thing");
  assert.equal(whyNot("staff", "survey:part.set_qty", { product_id: "tee", qty: 9 }), COUNT_NEEDS_MANAGER, "the survey page can't be a side door to a count");
  assert.equal(whyNot("manager", "survey:part.set_qty"), null);
  assert.equal(whyNot("staff", "survey:location.create"), null, "a page's own action names don't collide with the closed families");
  assert.equal(whyNot("staff", "spots:spot.assign"), null);
  assert.equal(isRead("survey:capture.load"), true);
  assert.equal(isRead("spots:spot.save"), false);
});

test("anyone with a named login can change their own password, and it goes on the record without the password", () => {
  for (const role of ["staff", "manager", "owner"] as const) assert.equal(whyNot(role, "me.password", { current: "a", next: "b" }), null, role);
  assert.equal(staffEventText({ user_name: "Kim", action: "me.password" }), "Kim changed their own password");
  assert.deepEqual(auditDetail({ action: "me.password", current: "old-password-1", next: "new-password-2" }), {});
});

test("staff send a count; only a manager answers it", () => {
  assert.equal(whyNot("staff", "count.ask", { id: "tee", qty: 4 }), null);
  assert.equal(whyNot("staff", "count.list"), null);
  assert.equal(whyNot("staff", "count.decide", { id: 1, approve: true }), "Only a manager can approve a count.");
  assert.equal(whyNot("manager", "count.decide", { id: 1, approve: true }), null);
  assert.equal(whyNot("owner", "count.decide", { id: 1, approve: true }), null);
  assert.equal(isRead("count.list"), true);
  assert.equal(isRead("count.ask"), false);
  assert.equal(staffEventText({ user_name: "Kim", action: "count.ask" }), "Kim sent a count to a manager");
  assert.equal(staffEventText({ user_name: "Max", action: "count.decide" }), "Max answered a count sent by staff");
});
