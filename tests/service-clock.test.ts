import assert from "node:assert/strict";
import { test } from "node:test";
import { billHours, clockProblem, isoToZoned, minutesText, readStretch, stretchMinutes, unbilled, zonedToIso } from "../lib/service-clock.ts";
import { readServiceSettings } from "../lib/service.ts";

const at = (h: number, m = 0) => new Date(Date.UTC(2026, 10, 30, h, m)).toISOString();
const stretch = (over: Record<string, unknown>) => readStretch({ id: 1, order_id: 12, user_id: "kim", user_name: "Kim", started_at: at(14), stopped_at: at(15, 5), line_id: null, note: "", ...over });

test("a stretch is measured to the minute, a running one to the server's time", () => {
  assert.equal(stretchMinutes(stretch({}), at(20)), 65);
  assert.equal(stretchMinutes(stretch({ stopped_at: null }), at(14, 30)), 30);
  assert.equal(stretchMinutes(stretch({ stopped_at: at(13) }), at(20)), 0);
  assert.equal(minutesText(65), "1 hr 5 min");
  assert.equal(minutesText(45), "45 min");
  assert.equal(minutesText(120), "2 hr");
});

test("clocked time rounds to the nearest step, the same as the database", () => {
  assert.equal(billHours(115, 6), 1.9);
  assert.equal(billHours(20, 6), 0.3);
  assert.equal(billHours(52, 15), 0.75);
  assert.equal(billHours(53, 15), 1);
  assert.equal(billHours(65, 1), 1.08);
  // Time that rounds to nothing goes on as one step, never as zero.
  assert.equal(billHours(2, 6), 0.1);
  assert.equal(billHours(7, 15), 0.25);
});

test("only stopped time that isn't on the bill counts, per person", () => {
  const list = [
    stretch({ id: 1 }),
    stretch({ id: 2, started_at: at(16), stopped_at: at(16, 50) }),
    stretch({ id: 3, user_id: "doc", user_name: "Doc", started_at: at(9), stopped_at: at(9, 20) }),
    stretch({ id: 4, stopped_at: null }),
    stretch({ id: 5, line_id: 9 }),
  ];
  assert.deepEqual(unbilled(list, 6), [{ user_id: "doc", user_name: "Doc", minutes: 20, hours: 0.3 }, { user_id: "kim", user_name: "Kim", minutes: 115, hours: 1.9 }]);
});

test("a manager's typed time is read in the shop's time zone, either side of the clocks changing", () => {
  assert.equal(zonedToIso("2026-11-30T09:15", "America/Chicago"), "2026-11-30T15:15:00.000Z");
  assert.equal(zonedToIso("2026-07-01T09:15", "America/Chicago"), "2026-07-01T14:15:00.000Z");
  assert.equal(isoToZoned("2026-11-30T15:15:00.000Z", "America/Chicago"), "2026-11-30T09:15");
  assert.equal(isoToZoned(zonedToIso("2026-03-08T12:00", "America/Chicago") ?? "", "America/Chicago"), "2026-03-08T12:00");
  assert.equal(zonedToIso("yesterday", "America/Chicago"), null);
  // An unknown zone falls back to the shop default rather than failing.
  assert.equal(zonedToIso("2026-11-30T09:15", "Not/AZone"), "2026-11-30T15:15:00.000Z");
});

test("the rounding step is a setting, tenths by default", () => {
  assert.equal(readServiceSettings(null).clock_round_minutes, 6);
  assert.equal(readServiceSettings({ clock_round_minutes: 15 }).clock_round_minutes, 15);
  assert.equal(readServiceSettings({ clock_round_minutes: 7 }).clock_round_minutes, 6);
});

test("the database's refusals are said in plain words", () => {
  assert.equal(clockProblem("already on the clock"), "You're on the clock on another job. Clock off it first.");
  assert.equal(clockProblem("already on the bill"), "That time is already on the bill. Take the labor line off the job first to change it.");
  assert.equal(clockProblem("too long"), "One stretch can't be longer than a day. Split it into two.");
  assert.equal(clockProblem("x"), "That didn't save. Try again.");
});
