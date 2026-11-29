import assert from "node:assert/strict";
import { test } from "node:test";
import { contactRow, machineName, machineRow, noteProblem, readMachine } from "../lib/pos-records.ts";

test("a contact needs a name; only a manager says who may charge to the account", () => {
  assert.deepEqual(contactRow({ name: " " }, true), { ok: false, message: "Enter the person's name." });
  assert.deepEqual(contactRow({ name: "Jo", email: "nope" }, true), { ok: false, message: "That email doesn't look right." });
  const w = contactRow({ name: "  Jo   Farmer ", role: "Son", phone: "217-555-0102" }, false);
  assert.ok(w.ok);
  assert.deepEqual(w.row, { name: "Jo Farmer", role: "Son", phone: "217-555-0102", email: "", note: "", active: true });
  assert.deepEqual(contactRow({ name: "Jo", can_charge: true }, false), { ok: false, message: "Only a manager can say who may charge to the account." });
  const m = contactRow({ name: "Jo", can_charge: true }, true);
  assert.ok(m.ok && m.row.can_charge === true);
});

test("a machine needs a model; the year and hours are checked, and hours are dated today", () => {
  assert.deepEqual(machineRow({ model: "" }, "2026-11-29"), { ok: false, message: "Enter the model." });
  assert.deepEqual(machineRow({ model: "TC33D", year: 1492 }, "2026-11-29"), { ok: false, message: "Enter the year as four digits, 1900 to 2027." });
  assert.deepEqual(machineRow({ model: "TC33D", year: 2028 }, "2026-11-29"), { ok: false, message: "Enter the year as four digits, 1900 to 2027." });
  assert.deepEqual(machineRow({ model: "TC33D", hours: "lots" }, "2026-11-29"), { ok: false, message: "Enter the hours as a number." });
  const m = machineRow({ make: "New Holland", model: "TC33D", year: "2003", serial: " g012345 ", nickname: "Loader tractor", hours: "1850.46" }, "2026-11-29");
  assert.ok(m.ok);
  assert.deepEqual(m.row, { make: "New Holland", model: "TC33D", year: 2003, serial: "G012345", nickname: "Loader tractor", hours: 1850.5, hours_on: "2026-11-29", note: "", active: true });
  const bare = machineRow({ model: "7308" }, "2026-11-29");
  assert.ok(bare.ok && bare.row.year === null && bare.row.hours === null && bare.row.hours_on === null, "nothing is guessed");
});

test("a machine is named the way a person would say it", () => {
  assert.equal(machineName({ make: "New Holland", model: "TC33D", year: 2003, nickname: "" }), "2003 New Holland TC33D");
  assert.equal(machineName({ make: "", model: "7308", year: null, nickname: "Loader" }), "Loader (7308)");
  assert.equal(readMachine({ id: "m", model: "TC33D", hours: "1850.5", hours_on: "2026-11-01" }).hours, 1850.5);
  assert.equal(readMachine({ id: "m", model: "TC33D", hours: null }).hours, null);
});

test("a note can't be empty or huge", () => {
  assert.equal(noteProblem("  "), "Write the note first.");
  assert.equal(noteProblem("x".repeat(1001)), "Keep a note to 1,000 characters.");
  assert.equal(noteProblem("Prefers a call before 7 am"), null);
});
