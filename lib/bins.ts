// Where a part is kept: one bin per part per location. Pure helpers, so the
// pages, the server and the tests agree.
//
// After supabase/add-part-bins.sql each shop has its own bin for a part.
// Before it, a part had one bin for the whole network (its spot_id); that one
// bin is read as "its bin at the shop that bin's shelf map belongs to", so the
// same code works either side of the change.
//
// A part's own spot_id still exists: after the change the database keeps it as
// the part's bin at Backroad Iron's own shop, for the storefront and the back
// office's pick list.
import { spotPath, type Spot } from "./shelf.ts";

/** A part's bin at one location. `location_id` is null for a shelf map with no location. */
export type Placement = { product_id: string; spot_id: string; location_id: string | null };

type SpotRow = Spot & { location_id?: string | null };

/** The location a spot's shelf map belongs to: the location on its top-level spot. */
export function spotLocation(spots: SpotRow[], spotId: string): string | null {
  const top = spotPath(spots, spotId)[0] as SpotRow | undefined;
  return top?.location_id ?? null;
}

/** The old single bin per part, read as a bin at that bin's own shop. */
export function legacyPlacements(products: Array<{ id: string; spot_id: string | null }>, spots: SpotRow[]): Placement[] {
  const known = new Set(spots.map((s) => s.id));
  return products.filter((p) => p.spot_id && known.has(p.spot_id)).map((p) => ({ product_id: p.id, spot_id: p.spot_id as string, location_id: spotLocation(spots, p.spot_id as string) }));
}

const key = (productId: string, locationId: string | null) => `${productId}\u0000${locationId ?? ""}`;

/** Look up a part's bin at a location. */
export function binFinder(rows: Placement[]): (productId: string, locationId: string | null) => string | null {
  const at = new Map(rows.map((r) => [key(r.product_id, r.location_id), r.spot_id]));
  return (productId, locationId) => at.get(key(productId, locationId)) ?? null;
}

/** The parts kept in each spot. */
export function partsBySpot(rows: Placement[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const r of rows) out.set(r.spot_id, [...(out.get(r.spot_id) ?? []), r.product_id]);
  return out;
}
