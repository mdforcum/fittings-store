import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_IDLE_MINUTES, PIN_MAX, PIN_MIN, PIN_MIN_MANAGER, idleDue, minutesLeft, pinMin, pinProblem, pinsReady, readIdle, readPeople } from "../lib/pins.ts";
import { eventText } from "../lib/roles.ts";

test("a worker's PIN is four to eight numbers", () => {
  assert.equal(pinProblem("4827", "worker"), null);
  assert.equal(pinProblem("48270916", "worker"), null);
  assert.equal(pinProblem("482", "worker"), `Use at least ${PIN_MIN} numbers.`);
  assert.equal(pinProblem("482709163", "worker"), `Use ${PIN_MAX} numbers or fewer.`);
  assert.equal(pinProblem("48a7", "worker"), "Use numbers only.");
  assert.equal(pinProblem("", "worker"), "Use numbers only.");
  assert.equal(pinProblem(" 4827", "worker"), "Use numbers only.");
});

test("easy PINs are turned down", () => {
  for (const pin of ["0000", "7777", "999999"]) assert.equal(pinProblem(pin, "worker"), "Don't use the same number over and over.", pin);
  for (const pin of ["1234", "4321", "7890", "2109", "345678", "987654"]) assert.equal(pinProblem(pin, "worker"), "Don't use numbers in a row, like 1234.", pin);
  for (const pin of ["1235", "1357", "9080", "1212"]) assert.equal(pinProblem(pin, "worker"), null, pin);
});

test("a manager's PIN has to be longer", () => {
  assert.equal(pinMin("worker"), 4);
  assert.equal(pinMin("manager"), 6);
  assert.equal(pinProblem("4827", "manager"), `A manager's PIN needs at least ${PIN_MIN_MANAGER} numbers.`);
  assert.equal(pinProblem("482709", "manager"), null);
});

test("the PIN feature is ready only when the logins carry the PIN columns", () => {
  assert.equal(pinsReady([]), false);
  assert.equal(pinsReady([{ id: "a", name: "Doc" }]), false);
  assert.equal(pinsReady([{ id: "a", pin_hash: null }, { id: "b", pin_hash: "scrypt$x$y" }]), true);
});

test("the who's-using-this list has names and PIN status, never the PIN", () => {
  const now = Date.parse("2026-11-28T12:00:00Z");
  const people = readPeople(
    [
      { id: "s", name: "Sam", email: "sam@x.example", role: "worker", pin_hash: "scrypt$aa$bb", pin_locked_until: null, disabled: false },
      { id: "d", name: "", email: "doc@x.example", role: "manager", pin_hash: null, disabled: false },
      { id: "g", name: "Gone", role: "worker", pin_hash: "scrypt$aa$bb", disabled: true },
      { id: "l", name: "lee", role: "worker", pin_hash: "scrypt$aa$bb", pin_locked_until: "2026-11-28T12:10:00Z", disabled: false },
      { id: "o", name: "Old lock", role: "worker", pin_hash: "", pin_locked_until: "2026-11-28T11:00:00Z", disabled: false },
    ],
    "s",
    now,
  );
  assert.deepEqual(
    people.map((p) => [p.name, p.role, p.has_pin, p.locked, p.me]),
    [
      ["doc@x.example", "manager", false, false, false],
      ["lee", "worker", true, true, false],
      ["Old lock", "worker", false, false, false],
      ["Sam", "worker", true, false, true],
    ],
  );
  assert.ok(!JSON.stringify(people).includes("scrypt"), "no hash leaves the server");
});

test("a shared scanner asks after the dealer's idle minutes, and never when set to 0", () => {
  assert.equal(readIdle(undefined), DEFAULT_IDLE_MINUTES);
  assert.equal(readIdle(0), 0);
  assert.equal(readIdle(12), 12);
  assert.equal(readIdle(-1), DEFAULT_IDLE_MINUTES);
  assert.equal(readIdle(2.5), DEFAULT_IDLE_MINUTES);
  assert.equal(readIdle(9999), DEFAULT_IDLE_MINUTES);
  const t = 1_000_000;
  assert.equal(idleDue(t, t + 5 * 60_000 - 1, 5), false);
  assert.equal(idleDue(t, t + 5 * 60_000, 5), true);
  assert.equal(idleDue(t, t + 99 * 60_000, 0), false);
});

test("a lock says how many minutes are left", () => {
  const now = Date.parse("2026-11-28T12:00:00Z");
  assert.equal(minutesLeft("2026-11-28T12:15:00Z", now), 15);
  assert.equal(minutesLeft("2026-11-28T12:00:20Z", now), 1);
  assert.equal(minutesLeft("2026-11-28T11:59:00Z", now), 0);
  assert.equal(minutesLeft(null, now), 0);
});

test("the activity log says who took over the scanner", () => {
  assert.equal(eventText({ action: "switched", user_name: "Sam", detail: { from: "Doc" } }), "Sam took over from Doc with a PIN");
  assert.equal(eventText({ action: "switched", user_name: "Sam", detail: { from: "Sam" } }), "Sam carried on with a PIN");
  assert.equal(eventText({ action: "pin_set", user_name: "Sam" }), "Sam set a PIN");
  assert.equal(eventText({ action: "pin_cleared", user_name: "Doc", detail: { whose: "Sam" } }), "Doc cleared Sam's PIN");
  assert.equal(eventText({ action: "pin_cleared", user_name: "Sam", detail: { whose: "Sam" } }), "Sam removed their PIN");
  assert.equal(eventText({ action: "pin_locked", user_name: "Sam", detail: { target: "Doc" } }), "Doc's PIN was locked after too many wrong tries, while Sam was signed in");
});
