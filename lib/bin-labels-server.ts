// Loads shelf spots for the bin label pages. Server only.
import type { SupabaseClient } from "@supabase/supabase-js";
import { binLabels, labelStylesKey, partLabels, readStyles, type BinLabel, type LabelStyles } from "./bin-labels";
import { getConfig, setConfig } from "./server";
import { spotName, type Spot } from "./shelf";

type Row = Spot & { location_id?: string | null };
export type LabelData = { labels: BinLabel[]; tops: Array<{ id: string; name: string }>; problem?: string };

/** A shop's saved choice of bar code, QR code or both for each kind of label. `owner` is a dealer id, or "house". */
export async function loadLabelStyles(db: SupabaseClient, owner: string): Promise<LabelStyles> {
  return readStyles(await getConfig<unknown>(db, labelStylesKey(owner)).catch(() => null));
}

export async function saveLabelStyles(db: SupabaseClient, owner: string, styles: unknown): Promise<LabelStyles> {
  const clean = readStyles(styles);
  await setConfig(db, labelStylesKey(owner), clean);
  return clean;
}

/**
 * Part labels. With `locations`, the parts on those shelves (a dealer's own
 * stock); without, every part in the catalog that has a part number.
 */
export async function loadPartLabels(db: SupabaseClient, locations?: string[]): Promise<BinLabel[]> {
  let ids: string[] | null = null;
  if (locations) {
    if (!locations.length) return [];
    const oh = await db.from("fittings_onhand").select("product_id").in("location_id", locations).limit(50000);
    if (oh.error) return [];
    ids = [...new Set(((oh.data ?? []) as Array<{ product_id: string }>).map((r) => r.product_id))];
    if (!ids.length) return [];
  }
  const rows: Array<{ id: string; name: string; part_number: string }> = [];
  if (ids) {
    for (let i = 0; i < ids.length; i += 300) {
      const p = await db.from("fittings_products").select("id, name, part_number").in("id", ids.slice(i, i + 300));
      rows.push(...((p.data ?? []) as typeof rows));
    }
  } else {
    const p = await db.from("fittings_products").select("id, name, part_number").order("sort").limit(5000);
    rows.push(...((p.data ?? []) as typeof rows));
  }
  return partLabels(rows.map((r) => ({ id: String(r.id), name: String(r.name ?? ""), part_number: String(r.part_number ?? "") })));
}

/**
 * Every spot's label. With `locations`, only the shelf maps of those store
 * locations (a dealer's own). The location link on a top spot came with
 * supabase/add-space-map-locations.sql; without it a dealer has nothing to print.
 */
export async function loadBinLabels(db: SupabaseClient, locations?: string[]): Promise<LabelData> {
  let rows: Row[] = [];
  const full = await db.from("fittings_shelf_spots").select("id, parent_id, level, code, label, sort, location_id").limit(20000);
  if (full.error) {
    if (locations) return { labels: [], tops: [], problem: "Shelf maps for dealer locations aren't set up yet. Email Backroad Iron." };
    const plain = await db.from("fittings_shelf_spots").select("id, parent_id, level, code, label, sort").limit(20000);
    if (plain.error) return { labels: [], tops: [], problem: "Shelf spots are not set up yet: run supabase/add-shelf-spots.sql on the database." };
    rows = (plain.data ?? []) as Row[];
  } else rows = (full.data ?? []) as Row[];
  const topRows = rows.filter((r) => !r.parent_id && (!locations || (r.location_id != null && locations.includes(r.location_id))));
  const allowed = locations ? new Set(topRows.map((r) => r.id)) : undefined;
  const labels = binLabels(rows, allowed);
  const used = new Set(labels.map((l) => l.top));
  return { labels, tops: topRows.filter((t) => used.has(t.id)).map((t) => ({ id: t.id, name: `${spotName(t)} (${t.code})` })) };
}
