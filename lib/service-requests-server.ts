// The server side of the Service page.
//
// Always: which shops are listed near a ZIP code (supabase/add-service-shops.sql),
// and a dealer's own switches for being listed.
//
// Only with requestsOn(): sending a request to a shop through the site, the
// shop's inbox, writing a request up as an estimate and passing on one
// (supabase/add-service-requests.sql). Off, every one of those is refused
// here, whatever a page or a program sends. Nothing here reads or writes
// another dealer's requests.
//
// Works before the SQL has run: the public page then says no shop is listed.
import crypto from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { DealerSession } from "./dealer-session";
import type { Channel } from "./equipment-public";
import { queueDealerNote, siteUrl } from "./notify";
import { stripJpegMeta } from "./photo-clean";
import { MANAGERS_ONLY } from "./service";
import {
  LISTING_OFF, MAX_REQUEST_PHOTOS, NO_CONTACT, REQUESTS_NOT_SET_UP, REQUESTS_OFF, SHOP_GONE, consentWords, listingRow, matchCustomer, rankShops, readListing, readRequest, readShop, requestAlert, requestMachine, requestNote, requestNumber, requestProblem, shopTitle,
  type ListingInput, type ServiceRequest, type ShopListing, type ShopOffer,
} from "./service-requests";
import { T, adminDb, env, json } from "./server";

type Payload = Record<string, unknown>;
const bad = (message: string, status = 400) => json({ ok: false, message }, status);
const str = (v: unknown, max = 200) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const isId = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const isNumber = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v > 0;
const missing = (e: { code?: string; message?: string } | null) => !!e && (e.code === "42P01" || e.code === "PGRST205" || e.code === "PGRST202" || /does not exist|schema cache/i.test(e.message ?? ""));

/** How long a handled request stays on the shop's list. */
const RECENT_DAYS = 60;
/** How long a link to a request's photo works. */
const PHOTO_LINK_SECONDS = 60 * 60 * 6;
/** One photo, after the browser has shrunk it. */
export const MAX_PHOTO_BYTES = 1_500_000;

/**
 * Whether requests are taken through the site. Off unless SERVICE_REQUESTS=on
 * is set where the site runs: until Backroad Iron decides to pass requests
 * along, the Service page only lists shops with their contact details.
 */
export const requestsOn = () => (process.env.SERVICE_REQUESTS ?? "").trim().replace(/^["']+|["']+$/g, "") === "on";

// ---- Public.

/** The shops a person at this ZIP code may pick from here, in the order to show them. ready is false before the SQL has run. */
export async function shopsNear(zip: string, channel: Channel, dealerId: string | null, canMove: boolean): Promise<{ ready: boolean; shops: ShopOffer[] }> {
  if (!env.secret) return { ready: false, shops: [] };
  if (channel === "dealer" && !dealerId) return { ready: true, shops: [] };
  const r = await adminDb().rpc("fittings_service_shops_near", { p_zip: zip, p_channel: channel, p_dealer: dealerId });
  if (r.error) return { ready: false, shops: [] };
  return { ready: true, shops: rankShops(((r.data ?? []) as Payload[]).map(readShop).filter((s) => s.location_id), canMove) };
}

/** Whether any shop is listed here, for the store's "Service" link. */
export async function hasServiceShops(channel: Channel, dealerId: string | null): Promise<boolean> {
  return (await shopsNear("", channel, dealerId, true)).shops.length > 0;
}

export type SentRequest = { number: string; shop: string; town: string; phone: string };

/**
 * Saves a checked request for the shop the person picked, with its photos
 * (cleaned of where and on what they were taken, and kept in the private
 * store), and tells the shop. The shop has to be one this person was offered.
 */
export async function sendRequest(
  db: SupabaseClient,
  a: { row: Payload; channel: Channel; dealerId: string | null; photos: Uint8Array[]; keeper: string; origin: string | null },
): Promise<{ ok: true; sent: SentRequest } | { ok: false; message: string; status: number }> {
  if (!requestsOn()) return { ok: false, message: REQUESTS_OFF, status: 503 };
  const near = await shopsNear(String(a.row.zip), a.channel, a.dealerId, a.row.can_move !== false);
  if (!near.ready) return { ok: false, message: REQUESTS_NOT_SET_UP, status: 503 };
  const shop = near.shops.find((s) => s.location_id === a.row.location_id);
  if (!shop) return { ok: false, message: SHOP_GONE, status: 409 };
  const lr = await db.from(T.locations).select("dealer_id").eq("id", shop.location_id).maybeSingle();
  if (lr.error || !lr.data) return { ok: false, message: SHOP_GONE, status: 409 };
  const dealerId = String(lr.data.dealer_id);
  const title = shopTitle(shop, near.shops);

  const clean: Uint8Array[] = [];
  for (const p of a.photos.slice(0, MAX_REQUEST_PHOTOS)) {
    const c = p.length > 0 && p.length <= MAX_PHOTO_BYTES ? stripJpegMeta(p) : null;
    if (!c) return { ok: false, message: "One of the photos could not be read. Take it out, or try another one.", status: 400 };
    clean.push(c);
  }
  const folder = `service-requests/${crypto.randomUUID()}`;
  const paths: string[] = [];
  for (const [i, c] of clean.entries()) {
    const path = `${folder}/${i + 1}.jpg`;
    const up = await db.storage.from(T.privateBucket).upload(path, Buffer.from(c), { contentType: "image/jpeg" });
    if (up.error) {
      if (paths.length) await db.storage.from(T.privateBucket).remove(paths);
      return { ok: false, message: "A photo could not be saved. Try again, or send it without the photos.", status: 500 };
    }
    paths.push(path);
  }

  const made = await db
    .from("fittings_service_requests")
    .insert({
      ...a.row,
      dealer_id: dealerId,
      via: a.channel,
      photos: paths,
      miles: shop.miles,
      suggested: near.shops.map((s) => ({ location_id: s.location_id, dealer: s.dealer_name, miles: s.miles, reach: s.reach })),
      consent: consentWords(title, a.keeper),
    })
    .select("*")
    .single();
  if (made.error || !made.data) {
    if (paths.length) await db.storage.from(T.privateBucket).remove(paths);
    if (missing(made.error)) return { ok: false, message: REQUESTS_NOT_SET_UP, status: 503 };
    console.error("service request insert failed", made.error?.message);
    return { ok: false, message: requestProblem(made.error?.message ?? ""), status: /too many requests/.test(made.error?.message ?? "") ? 429 : 409 };
  }
  const saved = readRequest(made.data as Payload);
  const note = requestAlert(saved, `${siteUrl(a.origin)}/dealer#service`);
  await queueDealerNote(db, dealerId, note.subject, note.body, note.sms);
  return { ok: true, sent: { number: requestNumber(saved.id), shop: title, town: [shop.city, shop.state].filter(Boolean).join(", "), phone: shop.phone } };
}

// ---- Signed in.

export type RequestsData = {
  /** True when requests are taken through the site: requestsOn(), and supabase/add-service-requests.sql has run. */
  ready: boolean;
  /** True once supabase/add-service-shops.sql has run: a shop can choose to be listed. */
  listing_ready: boolean;
  /** One per shop: the dealer's own switches (all off until set). */
  shops: ShopListing[];
  /** Requests still waiting, and the ones answered in the last weeks. Newest first. Empty while requests are off. */
  list: ServiceRequest[];
};
export const NO_REQUESTS: RequestsData = { ready: false, listing_ready: false, shops: [], list: [] };

export async function loadRequests(db: SupabaseClient, dealerId: string, shopIds: string[]): Promise<RequestsData> {
  const sr = await db.from("fittings_service_shops").select("*").eq("dealer_id", dealerId).limit(500);
  if (sr.error) return NO_REQUESTS;
  const set = ((sr.data ?? []) as Payload[]).map(readListing);
  const shops = shopIds.map((id) => set.find((s) => s.location_id === id) ?? LISTING_OFF(id));
  if (!requestsOn()) return { ready: false, listing_ready: true, shops, list: [] };
  const rr = await db.from("fittings_service_requests").select("*").eq("dealer_id", dealerId).order("id", { ascending: false }).limit(500);
  if (rr.error) return { ready: false, listing_ready: true, shops, list: [] };
  const since = new Date(Date.now() - RECENT_DAYS * 86400000).toISOString();
  const list = ((rr.data ?? []) as Payload[]).map(readRequest).filter((r) => r.status === "new" || (r.handled_at ?? r.created_at) >= since);
  const waiting = list.filter((r) => r.status === "new");
  if (waiting.length) {
    // So a request from someone already on the books isn't added a second time.
    const cr = await db.from("fittings_pos_customers").select("id, phone, email, active").eq("dealer_id", dealerId).limit(5000);
    const customers = cr.error ? [] : ((cr.data ?? []) as Array<{ id: string; phone: string | null; email: string | null; active?: boolean }>).filter((c) => c.active !== false).map((c) => ({ id: c.id, phone: c.phone ?? "", email: c.email ?? "" }));
    for (const r of waiting) r.match_customer_id = matchCustomer(r, customers);
    const paths = waiting.flatMap((r) => r.photos);
    if (paths.length) {
      const { data } = await db.storage.from(T.privateBucket).createSignedUrls(paths, PHOTO_LINK_SECONDS);
      const links = new Map((data ?? []).filter((d) => d.signedUrl && d.path).map((d) => [d.path as string, d.signedUrl]));
      for (const r of waiting) r.photo_urls = r.photos.map((p) => links.get(p) ?? "").filter(Boolean);
    }
  }
  return { ready: true, listing_ready: true, shops, list };
}

/** How many requests are waiting for an answer (for the Service tab's label). 0 before the SQL has run. */
export async function requestsWaiting(db: SupabaseClient, dealerId: string): Promise<number> {
  if (!requestsOn()) return 0;
  const r = await db.from("fittings_service_requests").select("id").eq("dealer_id", dealerId).eq("status", "new").limit(500);
  return r.error ? 0 : (r.data ?? []).length;
}

export type RequestHelpers = {
  log: (action: string, extra: { location_id?: string; detail?: Record<string, unknown> }) => Promise<void>;
  /** The dealer's shops. */
  locations: Array<{ id: string; name: string; code: string }>;
  /** Writes up a job the way the Service tab does, and answers the way it does. */
  open: (payload: Payload) => Promise<Response>;
  /** The Service tab's data after a change, with a job open if one is named. */
  fresh: (orderId?: number) => Promise<Payload>;
};

export async function runServiceRequests(db: SupabaseClient, s: DealerSession, action: string, a: Payload, h: RequestHelpers): Promise<Response> {
  const manager = s.user.role === "manager";
  const who = s.user.name || s.user.email;
  const dealerId = s.dealer.id;

  if (action === "service.shops.save") {
    if (!manager) return bad(MANAGERS_ONLY, 403);
    const shop = h.locations.find((l) => l.id === a.location_id);
    if (!shop) return bad("Pick which shop this is for.");
    const built = listingRow(a as ListingInput);
    if ("problem" in built) return bad(built.problem);
    if (built.row.on_backroad || built.row.on_dealer_site) {
      // Shops are listed by distance, which needs to know where the shop is; and a listed shop has to be reachable.
      const lr = await db.from(T.locations).select("zip, phone").eq("id", shop.id).maybeSingle();
      const at = (lr.data ?? {}) as { zip?: string | null; phone?: string | null };
      if (!/^\d{5}/.test(String(at.zip ?? ""))) return bad("This shop has no ZIP code on file, so people can't be shown how close it is. Email Backroad Iron to add the shop's address first.", 409);
      if (!built.row.phone && !built.row.email && !String(at.phone ?? "").trim()) return bad(NO_CONTACT, 409);
    }
    const w = await db.from("fittings_service_shops").upsert({ location_id: shop.id, dealer_id: dealerId, ...built.row, changed_by: who }, { onConflict: "location_id" });
    if (w.error) return missing(w.error) ? bad(REQUESTS_NOT_SET_UP, 503) : bad(requestProblem(w.error.message), 409);
    await h.log("service_listing", { location_id: shop.id, detail: { shop: shop.name, requests: requestsOn(), ...built.row } });
    return json({ ok: true, result: await h.fresh() });
  }

  // Everything below is a request through the site, which is refused while that is off.
  if (!requestsOn()) return bad(REQUESTS_OFF, 503);

  if (action === "service.request.practice") {
    const dr = await db.from("fittings_dealers").select("is_test").eq("id", dealerId).maybeSingle();
    if ((dr.data as { is_test?: boolean } | null)?.is_test !== true) return bad("Practice requests are only for test shops.", 403);
    const shop = h.locations[0];
    if (!shop) return bad("Your dealership has no shop set up yet.");
    const w = await db.from("fittings_service_requests").insert({
      dealer_id: dealerId, location_id: shop.id, via: "practice", name: "Practice Customer", phone: "217-555-0100", email: "practice@example.com", zip: "62565",
      machine_make: "Practice", machine_model: "Tractor", machine_year: 1989, machine_hours: 1234, problem: "Practice request: nothing is wrong. This is for checking the site.", urgency: "soon", can_move: true,
      consent: consentWords(shop.name, "Backroad Iron"),
    });
    if (w.error) return missing(w.error) ? bad(REQUESTS_NOT_SET_UP, 503) : bad(requestProblem(w.error.message), 409);
    return json({ ok: true, result: await h.fresh() });
  }

  if (action !== "service.request.start" && action !== "service.request.pass") return bad("That action isn't known.", 400);
  if (!isNumber(a.id)) return bad("Pick the request again.");
  const rr = await db.from("fittings_service_requests").select("*").eq("dealer_id", dealerId).eq("id", a.id).maybeSingle();
  if (rr.error) return missing(rr.error) ? bad(REQUESTS_NOT_SET_UP, 503) : bad("The request could not be loaded. Try again.", 500);
  if (!rr.data) return bad("That request isn't one of yours.", 404);
  const request = readRequest(rr.data as Payload);
  const number = requestNumber(request.id);
  if (request.status !== "new") return bad("Someone already answered this request.", 409);
  const answer = async (set: Payload) => (await db.from("fittings_service_requests").update({ ...set, handled_by: who }).eq("dealer_id", dealerId).eq("id", request.id).eq("status", "new").select("id"));

  if (action === "service.request.pass") {
    if (!manager) return bad(MANAGERS_ONLY, 403);
    const why = str(a.why, 200);
    if (why.length < 3) return bad("Say why the shop is passing on this one, in a few words.");
    const w = await answer({ status: "passed", pass_why: why });
    if (w.error) return bad(requestProblem(w.error.message), 409);
    if (!w.data?.length) return bad("Someone already answered this request.", 409);
    await h.log("service_request_passed", { location_id: request.location_id, detail: { request: number, name: request.name, why } });
    return json({ ok: true, result: await h.fresh() });
  }

  // Writing it up: the customer goes in the shop's own records (unless they are there already), then the estimate.
  let customerId = "";
  if (isId(a.customer_id)) {
    const cr = await db.from("fittings_pos_customers").select("id, active").eq("dealer_id", dealerId).eq("id", a.customer_id).maybeSingle();
    if (cr.error || !cr.data || cr.data.active === false) return bad("That customer isn't on your list any more. Pick again.");
    customerId = String(cr.data.id);
  } else {
    // Nothing is assumed about offers: every contact box on the new record starts unticked.
    const row = { dealer_id: dealerId, name: request.name, phone: request.phone, email: request.email };
    let made = await db.from("fittings_pos_customers").insert({ ...row, zip: request.zip }).select("id").maybeSingle();
    if (made.error && (made.error.code === "PGRST204" || made.error.code === "42703" || /column/i.test(made.error.message ?? ""))) made = await db.from("fittings_pos_customers").insert(row).select("id").maybeSingle();
    if (made.error || !made.data) return bad("The customer could not be added to your records. Try again.", 500);
    customerId = String((made.data as { id: string }).id);
  }
  const res = await h.open({
    kind: "customer", start: "estimate", customer_id: customerId, location_id: request.location_id,
    machine: request.machine_model ? { make: request.machine_make, model: request.machine_model, year: request.machine_year ?? "" } : {},
    hours_in: request.machine_hours ?? "", complaint: [request.machine_model ? "" : request.machine_make, request.problem].filter(Boolean).join(": "), note: requestNote(request),
  });
  const body = (await res.clone().json()) as { ok?: boolean; result?: { id?: number } };
  if (!body.ok || !body.result?.id) return res;
  const orderId = body.result.id;
  const w = await answer({ status: "started", order_id: orderId, customer_id: customerId });
  if (w.error || !w.data?.length) console.error("service request not tied to its estimate", request.id, orderId, w.error?.message);
  await h.log("service_request_started", { location_id: request.location_id, detail: { request: number, name: request.name, machine: requestMachine(request), order_id: orderId } });
  return json({ ok: true, result: await h.fresh(orderId) });
}
