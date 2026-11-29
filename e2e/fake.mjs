// Local stand-ins for Supabase (REST + Storage) and the Anthropic API, for end-to-end testing only.
import http from "node:http";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { qrMatrix } from "../lib/qr.ts";

/** The repo, where the built site is started from. */
export const ROOT = fileURLToPath(new URL("..", import.meta.url));
/** The browser to drive. */
export const CHROME = process.env.CHROME_PATH ?? "/usr/bin/google-chrome";
const SHOTS = process.env.SHOTS_DIR ?? path.join(os.tmpdir(), "fittings-e2e");
fs.mkdirSync(SHOTS, { recursive: true });
/** Where a screenshot goes: SHOTS_DIR, or a folder in the temp directory. */
export const shotPath = (name) => path.join(SHOTS, `${name}.png`);

/** A short video for Chrome's fake camera: a white card with a QR code for `text` on it. Returns the file's path. */
export function qrVideo(text) {
  const W = 640, H = 480, FRAMES = 20;
  const m = qrMatrix(text);
  const unit = Math.floor(300 / m.length);
  const x0 = Math.floor((W - m.length * unit) / 2), y0 = Math.floor((H - m.length * unit) / 2);
  const y = Buffer.alloc(W * H, 235);
  m.forEach((row, r) => row.forEach((dark, c) => { if (dark) for (let yy = 0; yy < unit; yy++) y.fill(20, (y0 + r * unit + yy) * W + x0 + c * unit, (y0 + r * unit + yy) * W + x0 + (c + 1) * unit); }));
  const frame = Buffer.concat([Buffer.from("FRAME\n"), y, Buffer.alloc((W / 2) * (H / 2) * 2, 128)]);
  const out = path.join(SHOTS, `camera-${text.replace(/[^A-Za-z0-9-]/g, "_")}.y4m`);
  fs.writeFileSync(out, Buffer.concat([Buffer.from(`YUV4MPEG2 W${W} H${H} F10:1 Ip A1:1 C420jpeg\n`), ...Array.from({ length: FRAMES }, () => frame)]));
  return out;
}

const PK = {
  fittings_locations: ["id"], fittings_captures: ["id"], fittings_products: ["id"],
  fittings_product_costs: ["product_id"], fittings_settings: ["id"], fittings_private_config: ["key"],
  fittings_supplier_index: ["source", "part_norm"], fittings_supplier_photos: ["id"],
  fittings_orders: ["id"], fittings_order_items: ["id"],
  fittings_hose_builds: ["tag"], fittings_hose_requests: ["id"],
};
export const PKS = PK;
let hoseNumber = 5001;
let quoteNumber = 7001;
let orderNumber = 1001;
let bigId = 1;
const DEFAULTS = {
  fittings_locations: () => ({ id: crypto.randomUUID(), created_at: new Date().toISOString() }),
  fittings_captures: () => ({ created_at: new Date().toISOString(), status: "pending", read_error: "", photo: null, part_number: "", upc: "", description: "", part_type: "", aisle: "", bin: "", qty_on_card: null, count_seen: null, count_confidence: null, count_note: "", codes: [], notes: "", use_location: true, confirmed: false, edited: false }),
  fittings_supplier_photos: () => ({ id: crypto.randomUUID(), public_path: null, page_url: "", imported_at: new Date().toISOString() }),
  fittings_hose_requests: () => ({ id: crypto.randomUUID(), number: hoseNumber++, status: "new", builder_id: null, created_at: new Date().toISOString() }),
  fittings_machine_serials: () => ({ id: crypto.randomUUID() }),
  fittings_quote_requests: () => ({ id: crypto.randomUUID(), number: quoteNumber++, status: "new", source: "product", name: "", company: "", phone: "", email: "", zip: "", machine: "", notes: "", answer: "", created_at: new Date().toISOString() }),
  fittings_orders: () => ({ id: crypto.randomUUID(), number: orderNumber++, status: "pending", created_at: new Date().toISOString(), paid_at: null, stripe_payment_intent: null, charges_cents: 0, ship_method: "parcel", notes: "" }),
  fittings_order_items: () => ({ id: bigId++ }),
  fittings_order_charges: () => ({ id: bigId++, returned_qty: 0, refunded_cents: 0, refundable: false }),
  fittings_core_returns: () => ({ id: bigId++, note: "", created_at: new Date().toISOString() }),
  fittings_machines: () => ({ id: crypto.randomUUID(), series: "", year_from: null, year_to: null, serial_prefixes: [], serial_breaks: [], notes: "", sort: 0, requirements: [] }),
  fittings_shelf_spots: () => ({ id: crypto.randomUUID(), label: "", sort: 0, created_at: new Date().toISOString() }),
  fittings_products: () => ({ type: "other", size: "", dash: "", thread: "", part_number: "", description: "", price_cents: null, qty: 0, photos: [], sort: 0 }),
};
export const db = Object.fromEntries(Object.keys(PK).map((t) => [t, []]));
export const files = new Map(); // "bucket/path" -> {bytes, type}
export const visionQueue = [];
export const log = [];
export const rpcs = {};

db.fittings_settings.push({ id: 1, store_name: "Hydraulic Fittings", tagline: "t", phone: "", email: "", low_stock: 3, shipping_flat_cents: 800, order_min_cents: 1500, free_ship_over_cents: null });
db.fittings_products.push(
  { ...DEFAULTS.fittings_products(), id: "830-fs-08", name: "37° JIC Cap 1/2 FJ", type: "jic-cap", part_number: "830-FS-08", qty: 4, sort: 10 },
  { ...DEFAULTS.fittings_products(), id: "839-fs-04", name: "37° JIC Plug 1/4 MJ", type: "jic-plug", part_number: "839-FS-04", qty: 2, sort: 20 },
);

const val = (raw) => (raw.startsWith('"') && raw.endsWith('"') ? raw.slice(1, -1) : raw);
function matcher(params) {
  const tests = [];
  for (const [k, raw] of params) {
    if (["select", "order", "limit", "offset", "on_conflict", "columns"].includes(k)) continue;
    const same = (a, b) => String(a) === String(b);
    if (raw.startsWith("eq.")) { const v = val(raw.slice(3)); tests.push((r) => same(r[k], v)); }
    else if (raw.startsWith("in.(")) { const list = raw.slice(4, -1).split(",").map(val); tests.push((r) => list.some((v) => same(r[k], v))); }
    else if (raw.startsWith("neq.")) { const v = val(raw.slice(4)); tests.push((r) => !same(r[k], v)); }
    else if (raw === "not.is.null") tests.push((r) => r[k] !== null && r[k] !== undefined);
    else if (raw === "is.null") tests.push((r) => r[k] === null || r[k] === undefined);
    else if (raw.startsWith("cs.{")) { const list = raw.slice(4, -1).split(",").map(val); tests.push((r) => list.every((v) => (r[k] ?? []).includes(v))); }
    else if (raw.startsWith("gt.")) { const v = Number(raw.slice(3)); tests.push((r) => Number(r[k]) > v); }
    else if (/^(gte|lt|lte)\./.test(raw)) {
      // Numbers compare as numbers; anything else (ISO dates) compares as text.
      const [op, ...rest] = raw.split("."); const v = val(rest.join("."));
      const num = v !== "" && !Number.isNaN(Number(v));
      const cmp = (x) => (num ? Number(x) - Number(v) : String(x) < v ? -1 : String(x) > v ? 1 : 0);
      tests.push((r) => (op === "gte" ? cmp(r[k]) >= 0 : op === "lt" ? cmp(r[k]) < 0 : cmp(r[k]) <= 0));
    }
    else throw new Error(`fake: unsupported filter ${k}=${raw}`);
  }
  return (r) => tests.every((t) => t(r));
}
const body = (req) => new Promise((resolve) => { const chunks = []; req.on("data", (c) => chunks.push(c)); req.on("end", () => resolve(Buffer.concat(chunks))); });
const send = (res, status, data, headers = {}) => {
  const out = Buffer.isBuffer(data) ? data : Buffer.from(data === undefined ? "" : JSON.stringify(data));
  res.writeHead(status, { "content-type": "application/json", ...headers });
  res.end(out);
};

export const supabase = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://x");
    const params = url.search.slice(1).split("&").filter(Boolean).map((pair) => {
      const i = pair.indexOf("=");
      return [decodeURIComponent(pair.slice(0, i)), decodeURIComponent(pair.slice(i + 1).replace(/\+/g, " "))];
    });
    log.push(`${req.method} ${url.pathname}${url.search}`);
    const prefer = req.headers.prefer ?? "";
    const wantObject = (req.headers.accept ?? "").includes("vnd.pgrst.object");

    if (url.pathname.startsWith("/rest/v1/")) {
      const table = url.pathname.slice(9);
      const rows = db[table];
      if (table.startsWith("rpc/") && req.method === "POST") {
        const fn = rpcs[table.slice(4)];
        if (!fn) return send(res, 404, { code: "PGRST202", message: `Could not find the function public.${table.slice(4)}` });
        const args = JSON.parse((await body(req)).toString() || "{}");
        try { return send(res, 200, fn(args) ?? null); } catch (e) { return send(res, 400, { code: "P0001", message: e.message }); }
      }
      if (!rows) return send(res, 404, { code: "PGRST205", message: `Could not find the table 'public.${table}' in the schema cache` });
      const test = matcher(params);
      const reply = (list, status = 200) => {
        if (wantObject) {
          if (list.length !== 1) return send(res, 406, { code: "PGRST116", message: "not exactly one row", details: `${list.length} rows` });
          return send(res, status, list[0]);
        }
        return send(res, status, list, extra);
      };
      let extra = {};
      if (req.method === "HEAD") {
        const n = rows.filter(test).length;
        res.writeHead(200, { "content-type": "application/json", "content-range": `0-${Math.max(n - 1, 0)}/${n}` });
        return res.end();
      }
      if (req.method === "GET") {
        let list = rows.filter(test);
        const order = params.find(([k]) => k === "order")?.[1];
        if (order) { const [col, dir] = order.split("."); list = [...list].sort((a, b) => (a[col] > b[col] ? 1 : a[col] < b[col] ? -1 : 0) * (dir === "desc" ? -1 : 1)); }
        if (prefer.includes("count=exact")) extra = { "content-range": `0-${Math.max(list.length - 1, 0)}/${list.length}` };
        const offset = Number(params.find(([k]) => k === "offset")?.[1] ?? 0);
        const limit = params.find(([k]) => k === "limit")?.[1];
        if (offset || limit) list = list.slice(offset, limit ? offset + Number(limit) : undefined);
        return reply(list.map((r) => ({ ...r })));
      }
      if (req.method === "POST") {
        const payload = JSON.parse((await body(req)).toString() || "null");
        const incoming = Array.isArray(payload) ? payload : [payload];
        const conflict = params.find(([k]) => k === "on_conflict")?.[1]?.split(",") ?? PK[table];
        const out = [];
        for (const row of incoming) {
          const existing = rows.find((r) => conflict.every((c) => row[c] !== undefined && String(r[c]) === String(row[c])));
          if (existing) {
            if (prefer.includes("resolution=merge-duplicates")) { Object.assign(existing, row); out.push({ ...existing }); }
            else if (prefer.includes("resolution=ignore-duplicates")) { /* skipped */ }
            else return send(res, 409, { code: "23505", message: "duplicate key" });
          } else {
            const made = { ...(DEFAULTS[table]?.() ?? {}), ...row };
            rows.push(made); out.push({ ...made });
          }
        }
        return prefer.includes("return=representation") ? reply(out, 201) : send(res, 201, undefined);
      }
      if (req.method === "PATCH") {
        const patch = JSON.parse((await body(req)).toString());
        const hit = rows.filter(test);
        hit.forEach((r) => Object.assign(r, patch));
        return prefer.includes("return=representation") ? reply(hit.map((r) => ({ ...r }))) : send(res, 204, undefined);
      }
      if (req.method === "DELETE") {
        const hit = rows.filter(test);
        db[table] = rows.filter((r) => !hit.includes(r));
        if (table === "fittings_locations") db.fittings_captures = db.fittings_captures.filter((c) => !hit.some((l) => l.id === c.location_id));
        return send(res, 204, undefined);
      }
    }

    if (url.pathname.startsWith("/storage/v1/object/")) {
      const rest = decodeURIComponent(url.pathname.slice("/storage/v1/object/".length));
      if (rest.startsWith("sign/") && req.method === "POST") {
        const bucket = rest.slice(5);
        const { paths } = JSON.parse((await body(req)).toString());
        return send(res, 200, paths.map((p) => ({ error: files.has(`${bucket}/${p}`) ? null : "not found", path: p, signedURL: files.has(`${bucket}/${p}`) ? `/object/sign/${bucket}/${p}?token=t` : null })));
      }
      const key = rest.replace(/^(sign|public|authenticated)\//, "");
      if (req.method === "GET") {
        const f = files.get(key);
        if (!f) return send(res, 404, { message: "Object not found" });
        return send(res, 200, f.bytes, { "content-type": f.type, "access-control-allow-origin": "*" });
      }
      if (req.method === "POST" || req.method === "PUT") {
        const bytes = await body(req);
        if (files.has(key) && req.headers["x-upsert"] !== "true") return send(res, 409, { statusCode: "409", error: "Duplicate", message: "The resource already exists" });
        files.set(key, { bytes, type: (req.headers["content-type"] ?? "application/octet-stream").split(";")[0] });
        return send(res, 200, { Id: crypto.randomUUID(), Key: key });
      }
      if (req.method === "DELETE") {
        const { prefixes } = JSON.parse((await body(req)).toString());
        const bucket = key;
        const gone = [];
        for (const p of prefixes) if (files.delete(`${bucket}/${p}`)) gone.push({ name: p });
        return send(res, 200, gone);
      }
    }
    send(res, 404, { message: `fake: unhandled ${req.method} ${url.pathname}` });
  } catch (e) {
    console.error("FAKE ERROR", req.method, req.url, e.message);
    send(res, 500, { message: e.message });
  }
});

export const anthropic = http.createServer(async (req, res) => {
  const payload = JSON.parse((await body(req)).toString());
  const image = payload.messages?.[0]?.content?.[0];
  log.push(`VISION model=${payload.model} tool=${payload.tools?.[0]?.name} choice=${payload.tool_choice?.type} strict=${payload.tools?.[0]?.strict} image=${image?.type}/${image?.source?.media_type}/${image?.source?.data?.length}b64 key=${req.headers["x-api-key"]}`);
  const next = visionQueue.shift();
  if (next === "FAIL") return send(res, 529, { error: { message: "Overloaded" } });
  const input = next ?? { part_number: "", other_numbers: [], upc: "", description: "unlabelled parts", part_type: "fitting", aisle: "", bin: "", qty_on_card: null, count_seen: 5, count_confidence: "low", count_note: "piled", notes: "" };
  send(res, 200, { content: [{ type: "tool_use", id: "t1", name: payload.tools?.[0]?.name ?? "record_reading", input }] });
});
export { DEFAULTS };
