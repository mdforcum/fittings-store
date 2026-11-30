import assert from "node:assert/strict";
import { test } from "node:test";
import { whyNot } from "../lib/staff.ts";
import { current, draftRow, readTerms, termsProblem, versionText } from "../lib/terms.ts";

test("only the owner writes and publishes agreements", () => {
  assert.equal(whyNot("owner", "terms.publish"), null);
  assert.equal(whyNot("manager", "terms.publish"), "Only the owner writes and publishes agreements.");
  assert.equal(whyNot("staff", "terms.draft.save"), "Only the owner writes and publishes agreements.");
});

test("a draft needs a title; the words can be empty until it is published", () => {
  const ok = draftRow({ title: "  Dealer   agreement ", body: "Line one\r\nLine two  ", summary: " First. " });
  assert.ok("row" in ok);
  assert.deepEqual(ok.row, { title: "Dealer agreement", body: "Line one\nLine two", summary: "First." });
  const none = draftRow({ title: " ", body: "x" });
  assert.ok("problem" in none && none.problem === "Give it a title, like Dealer agreement.");
  assert.ok("row" in draftRow({ title: "Staff notice", body: "" }));
  const long = draftRow({ title: "x", body: "y".repeat(100001) });
  assert.ok("problem" in long);
});

test("the newest published version is the one in force; a draft never is", () => {
  const list = [
    readTerms({ id: 1, kind: "dealer_agreement", version: 1, title: "A", body: "1", published_at: "2026-11-01T12:00:00Z" }),
    readTerms({ id: 3, kind: "dealer_agreement", version: null, title: "A", body: "draft" }),
    readTerms({ id: 2, kind: "dealer_agreement", version: 2, title: "A", body: "2", published_at: "2026-11-20T12:00:00Z" }),
    readTerms({ id: 4, kind: "staff_notice", version: 1, title: "N", body: "n", published_at: "2026-11-20T12:00:00Z" }),
  ];
  assert.equal(current(list, "dealer_agreement")?.id, 2);
  assert.equal(current(list, "staff_notice")?.id, 4);
  assert.equal(current([list[1]], "dealer_agreement"), null);
  assert.match(versionText(list[2]), /^Version 2, published Nov 2\d, 2026$/);
  assert.equal(versionText(list[1]), "Draft, not published");
});

test("the database's refusals are said in plain words", () => {
  assert.equal(termsProblem("newer version"), "A newer version came out while you were reading. Read the new one, then accept it.");
  assert.equal(termsProblem("owner only"), "Only an owner of the dealership can accept the dealer agreement.");
  assert.equal(termsProblem("a published version is kept as written"), "A published version is kept as it was published. Write a new version instead.");
  assert.equal(termsProblem("?"), "That didn't save. Try again.");
});
