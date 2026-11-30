// Equipment inventory: the machines a dealer has for sale (supabase/add-equipment.sql).
// Types, checks and plain words shared by the dealer page, the public equipment
// pages and the tests. Money is whole cents; no price means "call for price".

export type UnitStatus = "in_stock" | "on_hold" | "sold" | "removed";
export type Condition = "new" | "used" | "rebuilt" | "parts";

export const CONDITIONS: Condition[] = ["new", "used", "rebuilt", "parts"];
export const CONDITION_WORDS: Record<Condition, string> = { new: "New", used: "Used", rebuilt: "Rebuilt", parts: "For parts" };
export const STATUS_WORDS: Record<UnitStatus, string> = { in_stock: "In stock", on_hold: "On hold", sold: "Sold", removed: "Removed" };

/** The most photos one unit can carry. The database allows a few more, as a backstop. */
export const MAX_PHOTOS = 12;
export const EQUIPMENT_NOT_SET_UP = "Equipment isn't switched on for this shop yet. Email Backroad Iron and we'll switch it on.";
export const CALL_FOR_PRICE = "Call for price";

export type Unit = {
  id: string;
  location_id: string | null;
  stock_number: string;
  make: string;
  model: string;
  year: number | null;
  serial: string;
  hours: number | null;
  condition: Condition;
  price_cents: number | null;
  description: string;
  photos: string[];
  status: UnitStatus;
  held_for: string;
  show_dealer_site: boolean;
  show_backroad: boolean;
  sold_to: string | null;
  sold_on: string | null;
  sold_price_cents: number | null;
  removed_why: string;
  changed_by: string;
  created_at: string;
  updated_at: string;
};

/** What the public sees of a unit: never its serial number, who it is held for, or who bought it. */
export type PublicUnit = {
  id: string;
  dealer_id: string;
  dealer_name: string;
  city: string;
  state: string;
  stock_number: string;
  make: string;
  model: string;
  year: number | null;
  hours: number | null;
  condition: Condition;
  price_cents: number | null;
  description: string;
  photos: string[];
  status: "in_stock" | "on_hold";
  updated_at: string;
};

export type UnitEvent = { id: number; kind: string; detail: Record<string, unknown>; by_name: string; created_at: string };

type Row = Record<string, unknown>;
const text = (v: unknown) => (typeof v === "string" ? v : "");
const num = (v: unknown): number | null => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const oneOf = <T extends string>(v: unknown, all: readonly T[], or: T): T => (all.includes(v as T) ? (v as T) : or);
const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.length > 0) : []);

export function readUnit(r: Row): Unit {
  return {
    id: text(r.id),
    location_id: text(r.location_id) || null,
    stock_number: text(r.stock_number),
    make: text(r.make),
    model: text(r.model),
    year: num(r.year),
    serial: text(r.serial),
    hours: num(r.hours),
    condition: oneOf(r.condition, CONDITIONS, "used"),
    price_cents: num(r.price_cents),
    description: text(r.description),
    photos: strings(r.photos),
    status: oneOf(r.status, ["in_stock", "on_hold", "sold", "removed"] as const, "in_stock"),
    held_for: text(r.held_for),
    show_dealer_site: r.show_dealer_site === true,
    show_backroad: r.show_backroad === true,
    sold_to: text(r.sold_to) || null,
    sold_on: text(r.sold_on) || null,
    sold_price_cents: num(r.sold_price_cents),
    removed_why: text(r.removed_why),
    changed_by: text(r.changed_by),
    created_at: text(r.created_at),
    updated_at: text(r.updated_at),
  };
}

export function readPublicUnit(r: Row): PublicUnit {
  return {
    id: text(r.id),
    dealer_id: text(r.dealer_id),
    dealer_name: text(r.dealer_name),
    city: text(r.city),
    state: text(r.state),
    stock_number: text(r.stock_number),
    make: text(r.make),
    model: text(r.model),
    year: num(r.year),
    hours: num(r.hours),
    condition: oneOf(r.condition, CONDITIONS, "used"),
    price_cents: num(r.price_cents),
    description: text(r.description),
    photos: strings(r.photos),
    status: r.status === "on_hold" ? "on_hold" : "in_stock",
    updated_at: text(r.updated_at),
  };
}

/** "1989 Case IH 7120": the year and make when they are known, always the model. */
export function unitName(u: { year: number | null; make: string; model: string }): string {
  return [u.year ? String(u.year) : "", u.make, u.model].filter(Boolean).join(" ");
}

/** "$42,500", "$1,250.50", or "Call for price" when there is none. */
export function priceText(cents: number | null | undefined): string {
  if (cents == null || !Number.isFinite(cents)) return CALL_FOR_PRICE;
  const whole = cents % 100 === 0;
  return (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: whole ? 0 : 2 });
}

/** "6,120 hours", "1 hour", or "" when the hours aren't known. */
export function hoursText(hours: number | null | undefined): string {
  if (hours == null || !Number.isFinite(hours)) return "";
  return `${hours.toLocaleString("en-US", { maximumFractionDigits: 1 })} ${hours === 1 ? "hour" : "hours"}`;
}

/** Where the public can see a unit right now, in plain words. */
export function shownText(u: Pick<Unit, "status" | "show_dealer_site" | "show_backroad">, testShop = false): string {
  if (u.status === "sold") return "Not shown: it is sold";
  if (u.status === "removed") return "Not shown: it was removed";
  const where = u.show_dealer_site && u.show_backroad ? "your site and on Backroad Iron" : u.show_dealer_site ? "your site" : u.show_backroad ? "Backroad Iron" : "";
  if (!where) return "Not shown to the public";
  // A test shop's units are never on a public page, whatever the switches say.
  return testShop ? `Not shown: this is a test shop. A real shop's unit would show on ${where}` : `Showing on ${where}`;
}

/** Hours typed at the counter: "6,120" or "6120.5". null when blank; NaN when it isn't a number we take. */
export function parseHours(v: unknown): number | null {
  const t = String(v ?? "").trim().replace(/,/g, "");
  if (!t) return null;
  if (!/^\d{1,7}(\.\d)?$/.test(t)) return Number.NaN;
  return Number(t);
}

export function parseYear(v: unknown): number | null {
  const t = String(v ?? "").trim();
  if (!t) return null;
  if (!/^\d{4}$/.test(t)) return Number.NaN;
  const y = Number(t);
  return y >= 1900 && y <= 2100 ? y : Number.NaN;
}

/** A price in dollars: "42,500" or "$1250.50". null when blank; NaN when it isn't a price. */
export function parsePrice(v: unknown): number | null {
  const t = String(v ?? "").trim().replace(/^\$/, "").replace(/,/g, "");
  if (!t) return null;
  if (!/^\d{1,8}(\.\d{1,2})?$/.test(t)) return Number.NaN;
  return Math.round(Number(t) * 100);
}

const clip = (v: unknown, max: number) => String(v ?? "").trim().replace(/\s+/g, " ").slice(0, max);

export type UnitInput = {
  stock_number?: unknown;
  make?: unknown;
  model?: unknown;
  year?: unknown;
  serial?: unknown;
  hours?: unknown;
  condition?: unknown;
  description?: unknown;
  location_id?: unknown;
  price?: unknown;
  show_dealer_site?: unknown;
  show_backroad?: unknown;
};

/**
 * The columns to save for a unit, or what is wrong with what was typed.
 * Anyone signed in can fill in what a unit is. Its price and where it shows
 * are a manager's call: for a worker those are left out, so they stay as they are.
 */
export function unitRow(input: UnitInput, manager: boolean): { row: Record<string, unknown> } | { problem: string } {
  const model = clip(input.model, 120);
  if (!model) return { problem: "Type the model. A make and year help too." };
  const year = parseYear(input.year);
  if (Number.isNaN(year)) return { problem: "Type the year as four numbers, like 1989, or leave it blank." };
  const hours = parseHours(input.hours);
  if (Number.isNaN(hours)) return { problem: "Type the hours as a number, like 6120, or leave it blank." };
  if (!CONDITIONS.includes(input.condition as Condition)) return { problem: "Pick the condition." };
  const row: Record<string, unknown> = {
    stock_number: clip(input.stock_number, 40),
    make: clip(input.make, 80),
    model,
    year,
    serial: clip(input.serial, 60).toUpperCase(),
    hours,
    condition: input.condition,
    description: String(input.description ?? "").trim().slice(0, 4000),
    location_id: typeof input.location_id === "string" && input.location_id ? input.location_id : null,
  };
  if (manager) {
    const price = parsePrice(input.price);
    if (Number.isNaN(price)) return { problem: "Type the asking price in dollars, like 42500, or leave it blank for call for price." };
    row.price_cents = price;
    if (typeof input.show_dealer_site === "boolean") row.show_dealer_site = input.show_dealer_site;
    if (typeof input.show_backroad === "boolean") row.show_backroad = input.show_backroad;
  }
  return { row };
}

/** Plain words for the database's refusals; null for anything it doesn't know. */
export function equipmentProblem(message: string, code?: string): string | null {
  if (code === "23505" || /fittings_equipment_serial/.test(message)) return "Another unit on your lot already has that serial number. Check the number, or mark the other unit sold or removed first.";
  if (/sold unit is kept as it was sold/.test(message)) return "This unit is sold, so its details are kept as they were. If the sale fell through, put it back in stock first.";
  if (/not your unit/.test(message)) return "That unit isn't on your list any more. Go back and pick it again.";
  if (/not your customer/.test(message)) return "That customer isn't on your list. Pick one from the list.";
  if (/not your location/.test(message)) return "That lot isn't one of yours. Pick one from the list.";
  if (/not for sale/.test(message)) return "This unit is already sold or removed.";
  if (/not marked sold/.test(message)) return "This unit isn't marked sold.";
  if (/another unit on the lot has this serial/.test(message)) return "Another unit on your lot has this serial number now. Mark that one sold or removed first.";
  if (/what day it sold/.test(message)) return "Pick the day it sold.";
  return null;
}

/** One line of a unit's history, in plain words. */
export function eventLine(e: UnitEvent): string {
  const who = e.by_name || "Someone";
  const d = e.detail ?? {};
  const price = (v: unknown) => priceText(v == null ? null : Number(v)).replace(CALL_FOR_PRICE, "call for price");
  switch (e.kind) {
    case "added":
      return `${who} added it`;
    case "price":
      return `${who} changed the asking price from ${price(d.was)} to ${price(d.now)}`;
    case "serial":
      return `${who} changed the serial number from ${String(d.was || "blank")} to ${String(d.now || "blank")}`;
    case "shown": {
      const now = shownText({ status: "in_stock", show_dealer_site: d.dealer_site === true, show_backroad: d.backroad === true });
      return `${who} changed where it shows. ${now}`;
    }
    case "status":
      if (d.now === "on_hold") return `${who} put it on hold${d.held_for ? ` for ${String(d.held_for)}` : ""}`;
      if (d.now === "sold") return `${who} marked it sold${d.sold_price_cents != null ? ` for ${price(d.sold_price_cents)}` : ""}`;
      if (d.now === "removed") return `${who} removed it${d.removed_why ? `: ${String(d.removed_why)}` : ""}`;
      if (d.was === "sold") return `${who} put it back in stock: the sale did not go through`;
      if (d.was === "removed") return `${who} put it back in stock`;
      return `${who} took it off hold`;
    case "changed": {
      const words: Record<string, string> = { make: "make", model: "model", year: "year", hours: "hours", condition: "condition", stock_number: "stock number", description: "description", location: "lot", photos: "photos", held_for: "who it is held for" };
      const fields = (Array.isArray(d.fields) ? (d.fields as unknown[]) : []).map((f) => words[String(f)] ?? String(f));
      return `${who} changed the ${fields.length > 1 ? `${fields.slice(0, -1).join(", ")} and ${fields[fields.length - 1]}` : (fields[0] ?? "details")}`;
    }
    default:
      return `${who} changed it`;
  }
}
