// Where parts are kept, read and changed on the server. See lib/bins.ts.
import type { SupabaseClient } from "@supabase/supabase-js";
import { legacyPlacements, type Placement } from "./bins";
import type { Spot } from "./shelf";

const missing = (e: { code?: string; message?: string } | null) => !!e && (e.code === "PGRST205" || e.code === "PGRST202" || e.code === "42P01" || e.code === "42883" || /could not find|does not exist|schema cache/i.test(e.message ?? ""));

/**
 * Every part's bin at each location. `ready` is true once
 * supabase/add-part-bins.sql has run; before then each part's one old bin is
 * read as its bin at that bin's own shop.
 */
export async function loadPlacements(db: SupabaseClient, productIds?: string[]): Promise<{ ready: boolean; rows: Placement[] }> {
  if (productIds && !productIds.length) {
    const probe = await db.from("fittings_part_bins").select("product_id").limit(1);
    return { ready: !probe.error, rows: [] };
  }
  const rows: Placement[] = [];
  const ids = productIds ? [...new Set(productIds)] : null;
  // Asked for in chunks so a long id list never overflows the request.
  const chunks = ids ? Array.from({ length: Math.ceil(ids.length / 300) }, (_, i) => ids.slice(i * 300, i * 300 + 300)) : [null];
  let ready = true;
  for (const chunk of chunks) {
    let q = db.from("fittings_part_bins").select("product_id, spot_id, location_id").limit(50000);
    if (chunk) q = q.in("product_id", chunk);
    const r = await q;
    if (r.error) {
      ready = false;
      break;
    }
    rows.push(...((r.data ?? []) as Placement[]));
  }
  if (ready) return { ready, rows };
  // Before the change: the part's own single bin.
  const [pr, sp] = await Promise.all([
    (() => {
      let q = db.from("fittings_products").select("id, spot_id").not("spot_id", "is", null).limit(20000);
      if (ids) q = q.in("id", ids.slice(0, 1000));
      return q;
    })(),
    db.from("fittings_shelf_spots").select("*").limit(20000),
  ]);
  if (pr.error || sp.error) return { ready: false, rows: [] };
  return { ready: false, rows: legacyPlacements((pr.data ?? []) as Array<{ id: string; spot_id: string | null }>, (sp.data ?? []) as Spot[]) };
}

export type PutResult = { ok: true; was: string | null; ready: boolean } | { ok: false; message: string };

/**
 * Puts a part in a bin. After the change it replaces the part's bin at that
 * bin's shop only. Before it, it sets the part's one bin.
 */
export async function putInBin(db: SupabaseClient, productId: string, spotId: string): Promise<PutResult> {
  const r = await db.rpc("fittings_put_in_bin", { p_product: productId, p_spot: spotId });
  if (!r.error) return { ok: true, was: typeof r.data === "string" ? r.data : null, ready: true };
  if (!missing(r.error)) return { ok: false, message: /no such bin/.test(r.error.message) ? "That bin no longer exists." : /no such part/.test(r.error.message) ? "That part no longer exists." : "That didn't save. Try again." };
  const cur = await db.from("fittings_products").select("spot_id").eq("id", productId).maybeSingle();
  if (cur.error || !cur.data) return { ok: false, message: "That part no longer exists." };
  const w = await db.from("fittings_products").update({ spot_id: spotId }).eq("id", productId);
  if (w.error) return { ok: false, message: "That didn't save. Try again." };
  return { ok: true, was: (cur.data as { spot_id: string | null }).spot_id, ready: false };
}

/** Takes a part out of a bin, leaving its bins at other shops alone. */
export async function takeFromBin(db: SupabaseClient, productId: string, spotId: string | null): Promise<boolean> {
  if (spotId) {
    const r = await db.rpc("fittings_take_from_bin", { p_product: productId, p_spot: spotId });
    if (!r.error) return true;
    if (!missing(r.error)) return false;
  }
  let q = db.from("fittings_products").update({ spot_id: null }).eq("id", productId);
  if (spotId) q = q.eq("spot_id", spotId);
  const w = await q;
  return !w.error;
}
