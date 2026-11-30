// The tech's time clock on a work order (supabase/add-service-clock.sql).
// The database's clock is the only clock: a punch is written with the
// database's own time. These are the rules the page and the server share for
// showing time, rounding it into labor, and reading a manager's fix.
import { POS_DEFAULTS } from "./pos.ts";

export type ClockStretch = {
  id: number;
  order_id: number;
  user_id: string;
  user_name: string;
  started_at: string;
  stopped_at: string | null;
  /** The labor line it went on the bill as; null until then. */
  line_id: number | null;
  note: string;
};

/** The steps clocked time is rounded to, to the nearest, when it becomes labor. */
export const ROUND_STEPS = [1, 6, 15] as const;
export type RoundStep = (typeof ROUND_STEPS)[number];
export const ROUND_WORDS: Record<RoundStep, string> = { 1: "To the minute", 6: "To the nearest tenth of an hour (6 minutes)", 15: "To the nearest quarter hour" };
export const CLOCK_NOT_SET_UP = "The time clock isn't switched on yet. Add labor by hand for now, or email Backroad Iron.";

type Row = Record<string, unknown>;
const txt = (v: unknown) => (typeof v === "string" ? v : "");

export function readStretch(r: Row): ClockStretch {
  return {
    id: Number(r.id),
    order_id: Number(r.order_id),
    user_id: txt(r.user_id),
    user_name: txt(r.user_name),
    started_at: txt(r.started_at),
    stopped_at: txt(r.stopped_at) || null,
    line_id: r.line_id == null ? null : Number(r.line_id),
    note: txt(r.note),
  };
}

/** Minutes in a stretch, to the minute. A running one is measured to `now`, the server's time at load. */
export function stretchMinutes(s: Pick<ClockStretch, "started_at" | "stopped_at">, now: string): number {
  const end = Date.parse(s.stopped_at ?? now);
  const start = Date.parse(s.started_at);
  if (!Number.isFinite(end) || !Number.isFinite(start) || end < start) return 0;
  return Math.round((end - start) / 60000);
}

/** "1 hr 5 min", "45 min". */
export function minutesText(m: number): string {
  const h = Math.floor(m / 60);
  const r = m % 60;
  if (!h) return `${r} min`;
  return r ? `${h} hr ${r} min` : `${h} hr`;
}

/**
 * Hours for the bill, the same as the database figures them: minutes rounded
 * to the nearest step, as hours to two places. Time that rounds to nothing
 * goes on as one step, so a stretch is never on the bill as zero.
 */
export function billHours(minutes: number, step: RoundStep): number {
  const h = Math.round(((Math.round(minutes / step) * step) / 60) * 100) / 100;
  return h > 0 ? h : Math.round((step / 60) * 100) / 100;
}

/** Clocked time on a job that isn't on the bill yet, per person, as it would go on. */
export function unbilled(stretches: ClockStretch[], step: RoundStep): Array<{ user_id: string; user_name: string; minutes: number; hours: number }> {
  const by = new Map<string, { user_id: string; user_name: string; minutes: number }>();
  for (const s of stretches) {
    if (!s.stopped_at || s.line_id !== null) continue;
    const cur = by.get(s.user_id) ?? { user_id: s.user_id, user_name: s.user_name, minutes: 0 };
    cur.minutes += stretchMinutes(s, s.stopped_at);
    by.set(s.user_id, cur);
  }
  return [...by.values()].sort((a, b) => a.user_name.localeCompare(b.user_name)).map((p) => ({ ...p, hours: billHours(p.minutes, step) }));
}

/** How long before a running stretch is flagged as probably forgotten. */
export const LONG_RUN_MINUTES = 10 * 60;

/**
 * A wall-clock time typed by a manager ("2026-11-30T09:15") in the shop's time
 * zone, as an exact moment. Null when it isn't a time.
 */
export function zonedToIso(local: string, tz: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local.trim());
  if (!m) return null;
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  const asUtc = Date.UTC(y, mo - 1, d, h, mi);
  if (Number.isNaN(asUtc)) return null;
  const zone = (() => {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: tz });
      return tz;
    } catch {
      return POS_DEFAULTS.time_zone;
    }
  })();
  // The zone's offset at that moment, found by reading the guess back in the zone (twice, for the day the clocks change).
  const offset = (at: number) => {
    const p = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(at));
    const g = (t: string) => Number(p.find((x) => x.type === t)?.value);
    return Date.UTC(g("year"), g("month") - 1, g("day"), g("hour"), g("minute")) - at;
  };
  let guess = asUtc - offset(asUtc);
  guess = asUtc - offset(guess);
  return new Date(guess).toISOString();
}

/** An exact moment as the wall-clock time in the shop's zone, for a time box ("2026-11-30T09:15"). */
export function isoToZoned(iso: string, tz: string): string {
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return "";
  let zone = tz;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
  } catch {
    zone = POS_DEFAULTS.time_zone;
  }
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(at));
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? "";
  return `${g("year")}-${g("month")}-${g("day")}T${g("hour")}:${g("minute")}`;
}

/** Plain words for the database's refusals. */
export function clockProblem(message: string): string {
  if (/already on the clock/.test(message)) return "You're on the clock on another job. Clock off it first.";
  if (/open the work order first/.test(message)) return "Open the job before clocking on it.";
  if (/not on your team/.test(message)) return "That person isn't on your team any more.";
  if (/already on the bill/.test(message)) return "That time is already on the bill. Take the labor line off the job first to change it.";
  if (/say why/.test(message)) return "Say why the time is being changed.";
  if (/not in the future/.test(message)) return "The time can't end later than now.";
  if (/too long/.test(message)) return "One stretch can't be longer than a day. Split it into two.";
  if (/bad times/.test(message)) return "The end has to be after the start.";
  if (/no such time/.test(message)) return "That time isn't on your records.";
  if (/no such work order/.test(message)) return "That work order isn't one of yours.";
  if (/this work order is closed/.test(message)) return "This job is closed, so no labor can go on it.";
  return "That didn't save. Try again.";
}
