// The Service page: repair shops near a person, and (switched off for now)
// asking one of them for service through the site. The rules the public page,
// the dealer's Service tab and the server share.
//
// Today the page is a directory (supabase/add-service-shops.sql): shops that
// chose to be listed, closest first, with a phone and an email. The person
// contacts the shop themselves; nothing about them is collected.
//
// Sending a request through the site (supabase/add-service-requests.sql) is
// built and tested but not switched on: see requestsOn() in
// lib/service-requests-server.ts. With it on, the person picks one shop, their
// details go to that shop and no other, and the shop writes the request up as
// an estimate or passes on it with a reason.

export type Urgency = "down" | "soon" | "routine";
export const URGENCIES: Urgency[] = ["down", "soon", "routine"];
/** What the person picks from. */
export const URGENCY_WORDS: Record<Urgency, string> = {
  down: "It is down and work has stopped",
  soon: "This week, if the shop can",
  routine: "No rush. Whenever it fits",
};
/** The same, short, for the shop's list. */
export const URGENCY_SHORT: Record<Urgency, string> = { down: "Machine is down", soon: "Wants it this week", routine: "No rush" };

export const MAX_REQUEST_PHOTOS = 4;
/** How many shops a person is shown to pick from. */
export const MAX_SHOPS_SHOWN = 5;
export const REQUESTS_NOT_SET_UP = "Service requests aren't switched on yet.";
/** What anything that tries to send or answer a request is told while requests through the site are off. */
export const REQUESTS_OFF = "Requests aren't taken through this site. Call or email the shop yourself.";
/** What the directory says about who does what. */
export const DIRECTORY_NOTE = "You call or email the shop yourself. Backroad Iron lists these shops; it does not take or pass along repair requests.";
export const SHOP_GONE = "That shop isn't taking requests right now. Pick another shop.";

/** What the person is told about who gets their details. Kept with the request, word for word. */
export function consentWords(shop: string, keeper: string): string {
  return `When you send this, your name, phone, email, ZIP code, photos and what you wrote go to ${shop}, so they can answer you. ${keeper}, which runs this page, keeps a copy. It is not sent to any other shop.`;
}

type Row = Record<string, unknown>;
const txt = (v: unknown) => (typeof v === "string" ? v : "");
const numOrNull = (v: unknown) => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const clip = (v: unknown, max: number) => String(v ?? "").trim().replace(/\s+/g, " ").slice(0, max);
const isId = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
export const digits = (v: string) => v.replace(/\D/g, "");

// ---- The shops a person picks from.

/** Whether a shop's service truck gets to the person: yes, no (too far), ask (no limit or no distance known), none (no truck). */
export type TruckReach = "yes" | "far" | "ask" | "none";
export type ShopOffer = {
  location_id: string;
  dealer_name: string;
  shop_name: string;
  city: string;
  state: string;
  phone: string;
  email: string;
  works_on: string;
  truck: boolean;
  truck_miles: number | null;
  /** Straight-line miles from the person's ZIP code; null when it isn't known. */
  miles: number | null;
  reach: TruckReach;
  /** The nearest of the shops shown, when distances are known. */
  closest: boolean;
};

export function truckReach(s: Pick<ShopOffer, "truck" | "truck_miles" | "miles">): TruckReach {
  if (!s.truck) return "none";
  if (s.miles === null || s.truck_miles === null) return "ask";
  return s.miles <= s.truck_miles ? "yes" : "far";
}

export function readShop(r: Row): ShopOffer {
  const base = { truck: r.truck === true, truck_miles: numOrNull(r.truck_miles), miles: numOrNull(r.miles) };
  return { location_id: txt(r.location_id), dealer_name: txt(r.dealer_name), shop_name: txt(r.shop_name), city: txt(r.city), state: txt(r.state), phone: txt(r.phone), email: txt(r.email), works_on: txt(r.works_on), ...base, reach: truckReach(base), closest: false };
}

/**
 * The shops to show, in order. They come from the database closest first.
 * When the machine can't be moved, shops whose truck comes out that far go
 * first, then trucks to ask about, then the rest; distance still orders each
 * group. The nearest one is marked, so the page can say so.
 */
export function rankShops(rows: ShopOffer[], canMove: boolean): ShopOffer[] {
  const weight: Record<TruckReach, number> = { yes: 0, ask: 1, far: 2, none: 3 };
  const ordered = canMove ? [...rows] : rows.map((s, i) => ({ s, i })).sort((a, b) => weight[a.s.reach] - weight[b.s.reach] || a.i - b.i).map((x) => x.s);
  const shown = ordered.slice(0, MAX_SHOPS_SHOWN);
  const known = shown.filter((s) => s.miles !== null);
  const least = known.length > 1 ? Math.min(...known.map((s) => s.miles as number)) : null;
  let marked = false;
  return shown.map((s) => {
    const closest = !marked && least !== null && s.miles === least;
    if (closest) marked = true;
    return { ...s, closest };
  });
}

/** "About 14 miles away". Empty when the distance isn't known: nothing is made up. */
export function milesText(miles: number | null): string {
  if (miles === null) return "";
  if (miles < 1) return "Less than a mile away";
  const n = Math.round(miles);
  return `About ${n} ${n === 1 ? "mile" : "miles"} away`;
}

/** What a shop's card says about its service truck. */
export function truckText(s: Pick<ShopOffer, "reach" | "truck_miles">): string {
  if (s.reach === "none") return "No service truck";
  if (s.reach === "yes") return "Their service truck comes out this far";
  if (s.reach === "far") return `Their service truck goes up to ${s.truck_miles} miles`;
  return "Has a service truck. Ask if it comes out to you";
}

/**
 * The same for the directory, where a person may not have typed a ZIP code
 * yet. A shop with no truck says so only to someone whose machine can't be
 * moved; otherwise the line is left off.
 */
export function truckLine(s: Pick<ShopOffer, "truck" | "reach" | "truck_miles" | "miles">, canMove: boolean): string {
  if (!s.truck) return canMove ? "" : "No service truck";
  if (s.miles === null) return s.truck_miles !== null ? `Has a service truck that goes up to ${s.truck_miles} miles` : "Has a service truck";
  return truckText(s);
}

/** A phone number as a link a phone can dial: ten digits get the country code; anything too short is no link. */
export function telHref(phone: string): string {
  const d = digits(phone);
  if (d.length === 10) return `tel:+1${d}`;
  if (d.length === 11 && d.startsWith("1")) return `tel:+${d}`;
  return d.length >= 7 ? `tel:${d}` : "";
}

export const shopTown = (s: Pick<ShopOffer, "city" | "state">) => [s.city, s.state].filter(Boolean).join(", ");
/** "McCormick Diesel", or "McCormick Diesel (North shop)" when the dealer has more than one shop on the list. */
export function shopTitle(s: Pick<ShopOffer, "dealer_name" | "shop_name">, all: Array<Pick<ShopOffer, "dealer_name">>): string {
  return all.filter((x) => x.dealer_name === s.dealer_name).length > 1 && s.shop_name ? `${s.dealer_name} (${s.shop_name})` : s.dealer_name;
}

// ---- What the person sends.

export type RequestInput = {
  location_id?: unknown; name?: unknown; phone?: unknown; email?: unknown; zip?: unknown;
  machine_make?: unknown; machine_model?: unknown; machine_year?: unknown; machine_hours?: unknown;
  problem?: unknown; urgency?: unknown; can_move?: unknown;
};

/** The ZIP code as five digits, or "". */
export function zipOf(v: unknown): string {
  const z = String(v ?? "").trim();
  return /^\d{5}(-\d{4})?$/.test(z) ? z.slice(0, 5) : "";
}

/** A request, checked. The messages are for the person filling in the form. */
export function requestRow(input: RequestInput): { row: Record<string, unknown> } | { problem: string } {
  if (!isId(input.location_id)) return { problem: "Pick a shop." };
  const zip = zipOf(input.zip);
  if (!zip) return { problem: "Type your 5-digit ZIP code." };
  const problem = String(input.problem ?? "").trim().slice(0, 2000);
  if (!problem) return { problem: "Tell the shop what is wrong, in your own words." };
  const name = clip(input.name, 120);
  if (!name) return { problem: "Type your name, so the shop knows who to ask for." };
  const phone = clip(input.phone, 30);
  const email = clip(input.email, 120);
  if (!phone && !email) return { problem: "Leave a phone number or an email, so the shop can answer you." };
  if (phone && digits(phone).length < 7) return { problem: "That phone number looks too short. Check it." };
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { problem: "That email doesn't look right. Check it." };
  const year = String(input.machine_year ?? "").trim();
  if (year && (!/^\d{4}$/.test(year) || Number(year) < 1900 || Number(year) > 2100)) return { problem: "Type the machine's year as four numbers, like 1989, or leave it blank." };
  const hours = String(input.machine_hours ?? "").trim().replace(/,/g, "");
  if (hours && !/^\d{1,7}(\.\d)?$/.test(hours)) return { problem: "Type the hours on the meter as a number, like 6120, or leave it blank." };
  return {
    row: {
      location_id: input.location_id, name, phone, email, zip,
      machine_make: clip(input.machine_make, 80), machine_model: clip(input.machine_model, 120), machine_year: year ? Number(year) : null, machine_hours: hours ? Number(hours) : null,
      problem, urgency: URGENCIES.includes(input.urgency as Urgency) ? input.urgency : "soon", can_move: input.can_move !== false,
    },
  };
}

// ---- A request, as the shop sees it.

export type RequestStatus = "new" | "started" | "passed";
export type ServiceRequest = {
  id: number;
  location_id: string;
  via: "backroad" | "dealer" | "practice";
  name: string;
  phone: string;
  email: string;
  zip: string;
  machine_make: string;
  machine_model: string;
  machine_year: number | null;
  machine_hours: number | null;
  problem: string;
  urgency: Urgency;
  can_move: boolean;
  /** Paths in the private file store. */
  photos: string[];
  /** Links to the photos that work for a few hours; filled in by the server for requests still waiting. */
  photo_urls: string[];
  miles: number | null;
  status: RequestStatus;
  order_id: number | null;
  customer_id: string | null;
  pass_why: string;
  handled_by: string;
  handled_at: string | null;
  created_at: string;
  /** One of the shop's own customers with the same phone or email, if there is one. */
  match_customer_id: string | null;
};

export function readRequest(r: Row): ServiceRequest {
  return {
    id: Number(r.id),
    location_id: txt(r.location_id),
    via: r.via === "dealer" ? "dealer" : r.via === "practice" ? "practice" : "backroad",
    name: txt(r.name), phone: txt(r.phone), email: txt(r.email), zip: txt(r.zip),
    machine_make: txt(r.machine_make), machine_model: txt(r.machine_model), machine_year: numOrNull(r.machine_year), machine_hours: numOrNull(r.machine_hours),
    problem: txt(r.problem),
    urgency: URGENCIES.includes(r.urgency as Urgency) ? (r.urgency as Urgency) : "soon",
    can_move: r.can_move !== false,
    photos: Array.isArray(r.photos) ? (r.photos as unknown[]).filter((p): p is string => typeof p === "string") : [],
    photo_urls: [],
    miles: numOrNull(r.miles),
    status: r.status === "started" ? "started" : r.status === "passed" ? "passed" : "new",
    order_id: numOrNull(r.order_id),
    customer_id: txt(r.customer_id) || null,
    pass_why: txt(r.pass_why), handled_by: txt(r.handled_by), handled_at: txt(r.handled_at) || null, created_at: txt(r.created_at),
    match_customer_id: null,
  };
}

/** "SR-00012": the number the person is given, and the shop sees. */
export const requestNumber = (id: number) => `SR-${String(id).padStart(5, "0")}`;
/** "1989 Case IH 7120", or "" when nothing was written. */
export const requestMachine = (r: Pick<ServiceRequest, "machine_year" | "machine_make" | "machine_model">) => [r.machine_year ?? "", r.machine_make, r.machine_model].filter(Boolean).join(" ");
export const VIA_WORDS: Record<ServiceRequest["via"], string> = { backroad: "Sent through Backroad Iron", dealer: "Sent from your own website", practice: "A practice request" };

/** The shop-only note that goes on the estimate made from a request. */
export function requestNote(r: ServiceRequest): string {
  return [
    `From service request ${requestNumber(r.id)}. ${VIA_WORDS[r.via]}.`,
    `Customer's ZIP code ${r.zip}${r.miles !== null ? `, ${milesText(r.miles).toLowerCase()}` : ""}.`,
    URGENCY_SHORT[r.urgency] + ".",
    r.can_move ? "" : "The machine can't be brought in: it needs someone to come out.",
    [r.phone, r.email].filter(Boolean).join(" · "),
  ].filter(Boolean).join(" ");
}

/** The customer in a shop's records with the same phone (seven digits or more) or the same email. */
export function matchCustomer(r: Pick<ServiceRequest, "phone" | "email">, customers: Array<{ id: string; phone: string; email: string }>): string | null {
  const phone = digits(r.phone);
  const email = r.email.trim().toLowerCase();
  const hit = customers.find((c) => (email && c.email.trim().toLowerCase() === email) || (phone.length >= 7 && digits(c.phone).endsWith(phone.slice(-10)) && digits(c.phone).length >= 7));
  return hit?.id ?? null;
}

/** What a shop is told when a request comes in. The person's phone and email stay on the Service tab, not in the message. */
export function requestAlert(r: Pick<ServiceRequest, "id" | "name" | "urgency" | "can_move" | "machine_year" | "machine_make" | "machine_model">, link: string): { subject: string; body: string; sms: string } {
  const machine = requestMachine(r) || "a machine";
  const subject = `New service request ${requestNumber(r.id)}${r.urgency === "down" ? ": machine is down" : ""}`;
  const body = [`${r.name} is asking for service on ${machine}.`, `${URGENCY_SHORT[r.urgency]}.${r.can_move ? "" : " It can't be brought in."}`, "", `Open your Service tab to read it and answer: ${link}`].join("\n");
  return { subject, body, sms: `${subject}. ${r.name}, ${machine}. Open your Service tab: ${link}` };
}

// ---- A shop's own switches.

export type ShopListing = {
  location_id: string;
  on_dealer_site: boolean;
  on_backroad: boolean;
  /** How people reach the shop about service. A blank phone uses the shop's own number. */
  phone: string;
  email: string;
  works_on: string;
  truck: boolean;
  truck_miles: number | null;
};
export const LISTING_OFF = (location_id: string): ShopListing => ({ location_id, on_dealer_site: false, on_backroad: false, phone: "", email: "", works_on: "", truck: false, truck_miles: null });
export const NO_CONTACT = "Add a phone number or an email for the shop, so people can reach it.";

export function readListing(r: Row): ShopListing {
  return { location_id: txt(r.location_id), on_dealer_site: r.on_dealer_site === true, on_backroad: r.on_backroad === true, phone: txt(r.phone), email: txt(r.email), works_on: txt(r.works_on), truck: r.truck === true, truck_miles: r.truck === true ? numOrNull(r.truck_miles) : null };
}

export type ListingInput = { on_dealer_site?: unknown; on_backroad?: unknown; phone?: unknown; email?: unknown; works_on?: unknown; truck?: unknown; truck_miles?: unknown };
export function listingRow(input: ListingInput): { row: Omit<ShopListing, "location_id"> } | { problem: string } {
  const truck = input.truck === true;
  const miles = String(input.truck_miles ?? "").trim();
  if (truck && miles && (!/^\d{1,3}$/.test(miles) || Number(miles) < 1 || Number(miles) > 500)) return { problem: "Type how many miles the truck will go, like 40, or leave it blank." };
  const phone = clip(input.phone, 30);
  const email = clip(input.email, 120);
  if (phone && digits(phone).length < 7) return { problem: "That phone number looks too short. Check it." };
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { problem: "That email doesn't look right. Check it." };
  return { row: { on_dealer_site: input.on_dealer_site === true, on_backroad: input.on_backroad === true, phone, email, works_on: clip(input.works_on, 300), truck, truck_miles: truck && miles ? Number(miles) : null } };
}

/** Plain words for the database's refusals. */
export function requestProblem(message: string): string {
  if (/no way to reach the shop/.test(message)) return NO_CONTACT;
  if (/shop has too many requests/.test(message)) return "That shop has a lot of requests right now. Pick another shop, or email us and we'll help.";
  if (/too many requests/.test(message)) return "You've sent several requests today. Email us and we'll help you from there.";
  if (/shop not taking requests|test shop takes no real requests|not your shop/.test(message)) return SHOP_GONE;
  if (/already answered/.test(message)) return "Someone already answered this request.";
  if (/practice requests are for test shops/.test(message)) return "Practice requests are only for test shops.";
  if (/no such work order|not your customer/.test(message)) return "The estimate could not be tied to this request. Try again.";
  return "That didn't save. Try again.";
}
