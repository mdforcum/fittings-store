// Fuller customer records at the dealer counter: the people on an account,
// the machines a customer owns, notes, and what they have bought. Pure, so
// the page, the server and the tests agree (supabase/add-pos-customer-records.sql).
import { okDay } from "./pos.ts";

export type Contact = { id: string; name: string; role: string; phone: string; email: string; can_charge: boolean; note: string; active: boolean };
export type Machine = { id: string; make: string; model: string; year: number | null; serial: string; nickname: string; hours: number | null; hours_on: string | null; note: string; active: boolean };
export type CustomerNote = { id: number; body: string; by_name: string; created_at: string };
export type Bought = { id: number; location_id: string; sold_on: string; total_cents: number; owed_cents: number; voided: boolean };
export type CustomerRecord = {
  /** False until supabase/add-pos-customer-records.sql has run. */
  ready: boolean;
  contacts: Contact[];
  machines: Machine[];
  notes: CustomerNote[];
  /** Every sale not voided: how many, how much, and the first and last day. */
  history: { sales: number; total_cents: number; first: string | null; last: string | null; recent: Bought[] };
};

const txt = (v: unknown) => (typeof v === "string" ? v : "");
const clip = (v: unknown, n: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, n) : "");

export const readContact = (r: Record<string, unknown>): Contact => ({ id: txt(r.id), name: txt(r.name), role: txt(r.role), phone: txt(r.phone), email: txt(r.email), can_charge: r.can_charge === true, note: txt(r.note), active: r.active !== false });
export const readMachine = (r: Record<string, unknown>): Machine => ({
  id: txt(r.id), make: txt(r.make), model: txt(r.model), year: typeof r.year === "number" ? r.year : null, serial: txt(r.serial), nickname: txt(r.nickname),
  hours: r.hours === null || r.hours === undefined || r.hours === "" ? null : Number(r.hours), hours_on: okDay(r.hours_on) ? r.hours_on : null, note: txt(r.note), active: r.active !== false,
});
export const readNote = (r: Record<string, unknown>): CustomerNote => ({ id: Number(r.id) || 0, body: txt(r.body), by_name: txt(r.by_name), created_at: txt(r.created_at) });

/** "2003 New Holland TC33D", with the customer's own name for it first when there is one. */
export function machineName(m: Pick<Machine, "make" | "model" | "year" | "nickname">): string {
  const built = [m.year ? String(m.year) : "", m.make, m.model].filter(Boolean).join(" ");
  return m.nickname ? `${m.nickname} (${built})` : built;
}

type Made = { ok: true; row: Record<string, unknown> } | { ok: false; message: string };

/** The row to save for a contact. Only a manager decides who may charge to the account. */
export function contactRow(input: Record<string, unknown>, manager: boolean): Made {
  const name = clip(input.name, 120);
  if (!name) return { ok: false, message: "Enter the person's name." };
  const email = clip(input.email, 160);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, message: "That email doesn't look right." };
  const row: Record<string, unknown> = { name, role: clip(input.role, 80), phone: clip(input.phone, 40), email, note: clip(input.note, 300), active: input.active !== false };
  if (input.can_charge !== undefined) {
    if (!manager) return { ok: false, message: "Only a manager can say who may charge to the account." };
    row.can_charge = input.can_charge === true;
  }
  return { ok: true, row };
}

/** The row to save for a machine. The year and hours are checked; nothing is looked up or guessed. */
export function machineRow(input: Record<string, unknown>, today: string): Made {
  const model = clip(input.model, 120);
  if (!model) return { ok: false, message: "Enter the model." };
  const thisYear = Number(today.slice(0, 4));
  let year: number | null = null;
  if (input.year !== undefined && input.year !== null && input.year !== "") {
    year = Number(input.year);
    if (!Number.isInteger(year) || year < 1900 || year > thisYear + 1) return { ok: false, message: `Enter the year as four digits, 1900 to ${thisYear + 1}.` };
  }
  let hours: number | null = null;
  if (input.hours !== undefined && input.hours !== null && input.hours !== "") {
    hours = Math.round(Number(input.hours) * 10) / 10;
    if (!Number.isFinite(hours) || hours < 0 || hours > 9_999_999) return { ok: false, message: "Enter the hours as a number." };
  }
  return { ok: true, row: { make: clip(input.make, 80), model, year, serial: clip(input.serial, 60).toUpperCase(), nickname: clip(input.nickname, 80), hours, hours_on: hours === null ? null : today, note: clip(input.note, 300), active: input.active !== false } };
}

export function noteProblem(body: unknown): string | null {
  const b = typeof body === "string" ? body.trim() : "";
  if (!b) return "Write the note first.";
  if (b.length > 1000) return "Keep a note to 1,000 characters.";
  return null;
}

export const RECORDS_NOT_SET_UP = "Contacts, machines and notes aren't switched on yet. Email Backroad Iron to finish setting them up.";
