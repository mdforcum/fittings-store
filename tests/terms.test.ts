import assert from "node:assert/strict";
import { test } from "node:test";
import { whyNot } from "../lib/staff.ts";
import { acceptByText, current, draftRow, readAcceptDays, readTerms, termsProblem, tosLocked, tosNotice, tosState, versionText } from "../lib/terms.ts";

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
  assert.ok("problem" in none && none.problem === "Give it a title, like Terms of service.");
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
  assert.equal(termsProblem("owner only"), "Only an owner of the dealership can accept the terms of service.");
  assert.equal(termsProblem("a published version is kept as written"), "A published version is kept as it was published. Write a new version instead.");
  assert.equal(termsProblem("?"), "That didn't save. Try again.");
});

test("terms of service: accepted once to start, then each new version by its accept-by date", () => {
  const now = new Date("2026-12-10T12:00:00Z");
  const v1 = { id: 1, kind: "dealer_agreement" as const, version: 1, accept_by: "2026-11-01T00:00:00Z" };
  const v2 = { id: 2, kind: "dealer_agreement" as const, version: 2, accept_by: "2026-12-30T15:40:00Z" };
  const notice = { id: 3, kind: "staff_notice" as const, version: 1, accept_by: null };
  assert.equal(tosState([notice], new Set(), now).state, "none");
  // Never accepted: locked, whatever the date says.
  assert.equal(tosState([v1, v2, notice], new Set(), now).state, "first");
  assert.equal(tosState([v1, v2], new Set([3]), now).state, "first");
  // Accepted the newest.
  assert.equal(tosState([v1, v2], new Set([2]), now).state, "ok");
  assert.equal(tosState([v1, v2], new Set([1, 2]), now).state, "ok");
  // Accepted an earlier one: works until the date, then locks.
  const due = tosState([v1, v2], new Set([1]), now);
  assert.deepEqual(due, { state: "due", newest: 2, accept_by: "2026-12-30T15:40:00Z" });
  assert.equal(tosState([v1, v2], new Set([1]), new Date("2026-12-30T15:40:00Z")).state, "late");
  // Published with 0 days, or no date: locks at once.
  assert.equal(tosState([v1, { ...v2, accept_by: null }], new Set([1]), now).state, "late");
  assert.equal(tosLocked("first"), true);
  assert.equal(tosLocked("late"), true);
  assert.equal(tosLocked("due"), false);
  assert.equal(tosLocked("ok"), false);
});

test("the accept-by date reads in Backroad Iron's time zone, and the days are checked", () => {
  assert.equal(acceptByText("2026-12-30T15:40:00Z"), "Dec 30, 2026 at 9:40 AM CST");
  assert.equal(acceptByText("soon"), "");
  assert.equal(readAcceptDays("30"), 30);
  assert.equal(readAcceptDays(0), 0);
  assert.equal(readAcceptDays("366"), null);
  assert.equal(readAcceptDays("2.5"), null);
  assert.equal(readAcceptDays(""), null);
  assert.equal(termsProblem("days out of range"), "Pick from 0 to 365 days.");
});

test("the notice says what changed, who has to accept, and by when", () => {
  const due = tosNotice({ dealer: "McCormick Diesel", version: 2, summary: "Section 4 changed.", accept_by: "2026-12-30T15:40:00Z", first: false, link: "https://shop.example/dealer" });
  assert.equal(due.subject, "Backroad Iron terms of service: version 2");
  assert.ok(due.body.includes("What changed: Section 4 changed."));
  assert.ok(due.body.includes("accept them by Dec 30, 2026 at 9:40 AM CST. If they aren't accepted by then, the dealer page locks until an owner accepts them."));
  assert.ok(due.sms.includes("by Dec 30, 2026 at 9:40 AM CST") && due.sms.length < 300);
  const first = tosNotice({ dealer: "New Shop", version: 2, summary: "", accept_by: "2026-12-30T15:40:00Z", first: true, link: "" });
  assert.ok(first.body.includes("The dealer page stays locked until an owner does.") && !first.body.includes("What changed") && !first.body.includes("Dealer page:"));
});
