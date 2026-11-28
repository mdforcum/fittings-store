// PIN switching on a shared scanner: the rules for a PIN, who shows on the
// "Who's using this?" screen, and when an idle scanner asks. Pure, so the
// page, the server and the tests agree.
import type { Role } from "./roles.ts";

export const PIN_MIN = 4;
/** A manager can approve counts and override checks, so a manager's PIN is longer. */
export const PIN_MIN_MANAGER = 6;
export const PIN_MAX = 8;

export const pinMin = (role: Role) => (role === "manager" ? PIN_MIN_MANAGER : PIN_MIN);

/** Numbers that go up or down by one each time: 1234, 8765, 7890. */
function inARow(pin: string): boolean {
  const d = [...pin].map(Number);
  const step = (by: number) => d.every((n, i) => i === 0 || n === (d[i - 1] + by + 10) % 10);
  return step(1) || step(-1);
}

/** Plain words for a PIN that won't do; null when it is fine. */
export function pinProblem(pin: string, role: Role): string | null {
  if (!/^\d+$/.test(pin)) return "Use numbers only.";
  const min = pinMin(role);
  if (pin.length < min) return role === "manager" ? `A manager's PIN needs at least ${min} numbers.` : `Use at least ${min} numbers.`;
  if (pin.length > PIN_MAX) return `Use ${PIN_MAX} numbers or fewer.`;
  if (/^(\d)\1+$/.test(pin)) return "Don't use the same number over and over.";
  if (inARow(pin)) return "Don't use numbers in a row, like 1234.";
  return null;
}

/** One person on the "Who's using this?" screen. Never carries the PIN or its hash. */
export type Person = { id: string; name: string; role: Role; has_pin: boolean; locked: boolean; me: boolean };

/** True once supabase/add-dealer-pins.sql has run: the login rows carry the PIN columns. */
export function pinsReady(rows: Array<Record<string, unknown>>): boolean {
  return rows.length > 0 && rows.every((r) => "pin_hash" in r);
}

/** The dealer's people who can use the page, by name. Logins that are turned off are left out. */
export function readPeople(rows: Array<Record<string, unknown>>, meId: string, now: number): Person[] {
  return rows
    .filter((r) => r.disabled !== true)
    .map((r) => ({
      id: String(r.id),
      name: String(r.name || r.email || "Someone"),
      role: (r.role === "worker" ? "worker" : "manager") as Role,
      has_pin: typeof r.pin_hash === "string" && r.pin_hash !== "",
      locked: typeof r.pin_locked_until === "string" && Date.parse(r.pin_locked_until) > now,
      me: r.id === meId,
    }))
    .sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }));
}

/** Minutes a shared scanner sits untouched before it asks who is using it, when the dealer hasn't said. */
export const DEFAULT_IDLE_MINUTES = 5;
export const MAX_IDLE_MINUTES = 240;

/** Reads the dealer's idle minutes; 0 means never ask. Anything odd falls back to the default. */
export function readIdle(v: unknown): number {
  return typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= MAX_IDLE_MINUTES ? v : DEFAULT_IDLE_MINUTES;
}

/** True when a shared scanner has sat untouched long enough to ask who is using it. */
export function idleDue(lastTouch: number, now: number, minutes: number): boolean {
  return minutes > 0 && now - lastTouch >= minutes * 60_000;
}

/** Whole minutes left on a lock, at least 1. */
export function minutesLeft(until: string | null | undefined, now: number): number {
  const t = until ? Date.parse(until) : Number.NaN;
  return Number.isFinite(t) && t > now ? Math.max(1, Math.ceil((t - now) / 60_000)) : 0;
}

/** This device is a shared scanner (kept on the device itself, so a worker's own phone never asks). */
export const SHARED_KEY = "dealer-shared-scanner";
/** The scanner is waiting for someone to say who they are; kept so a reload doesn't skip the question. */
export const LOCKED_KEY = "dealer-scanner-locked";
