// Server-only helpers: environment, database clients, config storage.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import {
  DEFAULT_SETTINGS,
  bySort,
  normalizeProduct,
  normalizeSettings,
  type Product,
  type Settings,
} from "./catalog";
import type { ShopCharge, ShopFit, ShopXref } from "./browse";
import type { Category } from "./foundation";
import { findIt, type FindIt, type Spot } from "./shelf";
import { availableQty, heldMap } from "./holds";
import { shelfPlaces, type ShelfPlace } from "./storefront";

// Pasted values often pick up stray spaces, line breaks or wrapping quotes.
const clean = (v: string | undefined) =>
  (v ?? "")
    .trim()
    .replace(/^["']+|["']+$/g, "")
    .trim();

export const env = {
  get url() {
    return clean(process.env.NEXT_PUBLIC_SUPABASE_URL);
  },
  get publishable() {
    return clean(process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY);
  },
  get secret() {
    return clean(process.env.SUPABASE_SECRET_KEY);
  },
  get adminPassword() {
    return (process.env.ADMIN_PASSWORD ?? "").trim();
  },
  get stripe() {
    return clean(process.env.STRIPE_SECRET_KEY);
  },
  get shippo() {
    return clean(process.env.SHIPPO_API_TOKEN);
  },
  /** Anthropic API key: lets the survey read photos of inventory cards and bins. */
  get anthropic() {
    return clean(process.env.ANTHROPIC_API_KEY);
  },
  get anthropicBase() {
    return (clean(process.env.ANTHROPIC_BASE_URL) || "https://api.anthropic.com").replace(/\/+$/, "");
  },
  get anthropicModel() {
    return clean(process.env.ANTHROPIC_MODEL) || "claude-sonnet-5-5";
  },
};

/**
 * Asks Supabase whether it accepts the saved secret key. Returns a plain
 * description of what is wrong (never the key itself), or null when it works.
 */
export async function secretKeyProblem(): Promise<string | null> {
  const key = env.secret;
  if (!key || !env.url) return null;
  const odd = (key.match(/[^A-Za-z0-9_.-]/g) ?? []).length;
  let rejected = odd > 0;
  if (!rejected) {
    try {
      const res = await fetch(`${env.url}/rest/v1/fittings_settings?select=id&limit=1`, {
        headers: { apikey: key, Authorization: `Bearer ${key}`, "Accept-Profile": "shop" },
        cache: "no-store",
      });
      rejected = res.status === 401 || res.status === 403;
    } catch {
      return null; // network trouble, not a key problem
    }
  }
  if (!rejected) return null;
  const kind = key.startsWith("sb_secret_")
    ? "secret key"
    : key.startsWith("sb_publishable_")
      ? "publishable key, which is the wrong kind"
      : key.startsWith("eyJ")
        ? "legacy key"
        : "value, which does not look like a Supabase key";
  const oddNote = odd
    ? ` and contains ${odd} character${odd === 1 ? "" : "s"} a key never has (dots, spaces or symbols)`
    : "";
  // A real key is random throughout. A copied on-screen placeholder repeats one symbol.
  const tail = key.slice(15);
  const masked = tail.length > 6 && new Set(tail).size <= 2;
  const verdict = masked
    ? " Everything after the first few characters is one repeated symbol, so this is the hidden placeholder Supabase shows on screen and not the key itself."
    : /^sb_secret_[A-Za-z0-9_-]{22}_[A-Za-z0-9_-]{8}$/.test(key)
      ? " It has the right shape for a key, so it most likely belongs to a different Supabase project or has been deleted there."
      : " A complete secret key is sb_secret_ followed by about 31 more letters, digits and underscores, roughly 41 characters in all.";
  return `Supabase rejected the saved ${kind}. It is ${key.length} characters long${oddNote}.${verdict}`;
}

export const T = {
  products: "fittings_products",
  costs: "fittings_product_costs",
  settings: "fittings_settings",
  config: "fittings_private_config",
  orders: "fittings_orders",
  items: "fittings_order_items",
  bucket: "fittings-photos",
  locations: "fittings_locations",
  captures: "fittings_captures",
  supplierIndex: "fittings_supplier_index",
  supplierPhotos: "fittings_supplier_photos",
  /** Private: survey photos and supplier photos still on hold. */
  privateBucket: "fittings-private",
} as const;

// The shop's tables live in their own schema, `shop`, beside Backroad Iron's
// `public` (see supabase/schema.sql). Storage is unaffected by this setting.
const clientOptions = { auth: { persistSession: false, autoRefreshToken: false }, db: { schema: "shop" } };

/** Read-only client for the public catalog. Null until the public keys are set. */
export function publicDb(): SupabaseClient | null {
  if (!env.url || !env.publishable) return null;
  return createClient(env.url, env.publishable, clientOptions) as unknown as SupabaseClient;
}

/** Full-access client. Only ever used on the server. */
export function adminDb(): SupabaseClient {
  if (!env.url || !env.secret) throw new Error("SUPABASE_SECRET_KEY is not set");
  return createClient(env.url, env.secret, clientOptions) as unknown as SupabaseClient;
}

export async function getCatalog(): Promise<{ products: Product[]; settings: Settings; ok: boolean }> {
  const db = publicDb();
  if (!db) return { products: [], settings: DEFAULT_SETTINGS, ok: false };
  const [p, s, h] = await Promise.all([
    db.from(T.products).select("*"),
    db.from(T.settings).select("*").eq("id", 1).maybeSingle(),
    // Parts in someone's checkout right now. Before the holds are set up this
    // call fails and nothing is subtracted.
    db.rpc("fittings_held"),
  ]);
  if (p.error) return { products: [], settings: normalizeSettings(s.data), ok: false };
  const held = heldMap(h.error ? [] : (h.data as Array<{ product_id: unknown; held: unknown }>));
  return {
    // Shoppers see what they can buy: the shelf count less what is held.
    products: (p.data ?? [])
      .map(normalizeProduct)
      .map((x) => (held[x.id] ? { ...x, qty: availableQty(x.qty, held[x.id]) } : x))
      .sort(bySort),
    settings: normalizeSettings(s.data),
    ok: true,
  };
}

export async function getConfig<V>(db: SupabaseClient, key: string): Promise<V | null> {
  const { data } = await db.from(T.config).select("value").eq("key", key).maybeSingle();
  return data ? (data.value as V) : null;
}

export async function setConfig(db: SupabaseClient, key: string, value: unknown): Promise<void> {
  const { error } = await db
    .from(T.config)
    .upsert({ key, value, updated_at: new Date().toISOString() });
  if (error) throw new Error(error.message);
}

export type { ShipFrom, ParcelPreset } from "./admin-types";

export function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export type ShopCatalog = {
  products: Product[];
  settings: Settings;
  ok: boolean;
  categories: Category[];
  xrefs: Record<string, ShopXref[]>;
  fits: Record<string, ShopFit[]>;
  /** Cores and other charges, by item. */
  charges: Record<string, ShopCharge[]>;
  /** What each kit or package holds. */
  kits: Record<string, Array<{ product_id: string; qty: number }>>;
  /** Where each placed item sits on our shelf, as the part page prints it. */
  spots: Record<string, FindIt>;
};

/**
 * Everything the shop page needs in one read: items, settings, the live
 * category tree, the numbers each item replaces, and which machines each
 * fits. The catalog tables are optional: without them the shop still sells.
 */
/**
 * The shop's catalog. With ownDealer: only that dealer's shelves. Otherwise the
 * shared pool for poolDealer's store (null: Backroad Iron's own store) —
 * Backroad Iron's shelves plus dealers who take routed orders. Before routing
 * is set up in the database, every shelf, as before.
 */
export async function getShopCatalog(dealerId: string | null = null, poolDealer: string | null = null): Promise<ShopCatalog> {
  const base = await getCatalog();
  if (!dealerId && base.ok) {
    const db0 = publicDb();
    const pool = db0 ? await db0.rpc("fittings_pool_stock", { p_dealer: poolDealer }) : null;
    if (pool && !pool.error) {
      const inPool = new Map<string, number>();
      for (const r of (pool.data as Array<{ product_id: string; qty: number }>) ?? []) inPool.set(r.product_id, Number(r.qty) || 0);
      // A part kept only on shelves outside the pool belongs to another dealer's store: leave it off.
      base.products = base.products
        .filter((p) => inPool.has(p.id) || p.qty === 0)
        .map((p) => ({ ...p, qty: Math.min(p.qty, inPool.get(p.id) ?? 0) }));
    }
  }
  // A dealer's storefront sells only what is on that dealer's shelves.
  if (dealerId && base.ok) {
    const db0 = publicDb();
    const ds = db0 ? await db0.rpc("fittings_dealer_stock", { p_dealer: dealerId }) : null;
    const theirs = new Map<string, number>();
    for (const r of (ds && !ds.error ? (ds.data as Array<{ product_id: string; qty: number }>) : []) ?? []) theirs.set(r.product_id, Number(r.qty) || 0);
    base.products = base.products.filter((p) => theirs.has(p.id)).map((p) => ({ ...p, qty: Math.min(p.qty, theirs.get(p.id) ?? 0) }));
  }
  const empty = { categories: [], xrefs: {}, fits: {}, charges: {}, kits: {}, spots: {} };
  const db = publicDb();
  if (!db || !base.ok) return { ...base, ...empty };
  const ids = new Set(base.products.map((p) => p.id));
  const [c, x, f, sc, k, sp] = await Promise.all([
    db.from("fittings_categories").select("id, parent_id, name, sort, spec_fields, fitment, default_ship, live, note").eq("live", true),
    db.from("fittings_xrefs").select("product_id, kind, brand, number, number_norm").limit(20000),
    db.from("fittings_fitment").select("product_id, machine_id, serial_prefix, serial_from, serial_to, position").limit(20000),
    db.from("fittings_surcharges").select("product_id, kind, amount_cents, refundable, label").gt("amount_cents", 0).limit(20000),
    db.from("fittings_kit_items").select("kit_id, product_id, qty, sort").order("sort").limit(20000),
    db.from("fittings_shelf_spots").select("id, parent_id, level, code, label, sort").limit(20000),
  ]);
  const spotRows = sp.error ? [] : ((sp.data ?? []) as Spot[]);
  // The main store shows Backroad Iron's own bin (kept on the part). A dealer's
  // storefront shows that dealer's bin, once supabase/add-part-bins.sql has run:
  // "find it in our shop" means the shop whose store this is, even when the
  // store also sells from the rest of the network.
  const binDealer = dealerId ?? poolDealer;
  const theirBins = binDealer ? await db.rpc("fittings_dealer_bins", { p_dealer: binDealer }) : null;
  const dealerBin = theirBins && !theirBins.error ? new Map(((theirBins.data ?? []) as Array<{ product_id: string; spot_id: string }>).map((r) => [r.product_id, r.spot_id])) : null;
  const spots: Record<string, FindIt> = {};
  for (const p of base.products) {
    const at = dealerBin ? dealerBin.get(p.id) : p.spot_id;
    const where = at ? findIt(spotRows, at) : null;
    if (where) spots[p.id] = where;
  }
  const kits: Record<string, Array<{ product_id: string; qty: number }>> = {};
  for (const r of k.error ? [] : ((k.data ?? []) as Array<{ kit_id: string; product_id: string; qty: number }>)) {
    if (ids.has(r.kit_id)) (kits[r.kit_id] ??= []).push({ product_id: r.product_id, qty: r.qty });
  }
  const group = <T extends { product_id: string }>(rows: T[] | null) => {
    const out: Record<string, Array<Omit<T, "product_id">>> = {};
    for (const { product_id, ...rest } of rows ?? []) if (ids.has(product_id)) (out[product_id] ??= []).push(rest);
    return out;
  };
  return {
    ...base,
    categories: c.error ? [] : ((c.data ?? []) as Category[]),
    xrefs: x.error ? {} : (group(x.data as Array<ShopXref & { product_id: string }>) as Record<string, ShopXref[]>),
    fits: f.error ? {} : (group(f.data as Array<ShopFit & { product_id: string }>) as Record<string, ShopFit[]>),
    charges: sc.error ? {} : (group(sc.data as Array<ShopCharge & { product_id: string }>) as Record<string, ShopCharge[]>),
    kits,
    spots,
  };
}

/**
 * What is on the shelf at each open store location, for the shoppers'
 * location filter: one dealer's locations, or every dealer's. Empty before
 * supabase/add-storefront-options.sql has run.
 */
export async function getShelves(dealerId: string | null, poolDealer: string | null = null): Promise<ShelfPlace[]> {
  const db = publicDb();
  if (!db) return [];
  // A store showing only its dealer's stock lists that dealer's locations;
  // any other store lists the locations in its pool.
  let res = dealerId
    ? await db.rpc("fittings_location_stock", { p_dealer: dealerId })
    : await db.rpc("fittings_pool_location_stock", { p_dealer: poolDealer });
  if (res.error && !dealerId) res = await db.rpc("fittings_location_stock", { p_dealer: null });
  if (res.error) return [];
  return shelfPlaces(res.data as Parameters<typeof shelfPlaces>[0]);
}
