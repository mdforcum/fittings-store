// Guided counting, one bin at a time: which bins there are to count, which is
// next, what a count screen sends, and how far the shop has got. Pure, so the
// page, the server and the tests agree.
import { treeRows, type Spot } from "./shelf.ts";

export type CountPart = { id: string; name: string; part_number: string };

/** One stop on the count walk: a bin and the parts kept in it. */
export type CountBin = {
  id: string;
  code: string;
  line: string;
  location_id: string;
  parts: CountPart[];
  /** When it was last counted and by whom; null when never (or the record isn't kept yet). */
  last_at: string | null;
  last_by: string;
};

/** What one saved count did to one part. */
export type CountOutcome = { product_id: string; name: string; from: number; to: number; held: boolean };

type SpotRow = Spot & { location_id?: string | null };
type ProductRow = { id: string; name: string; part_number: string | null; spot_id?: string | null };
type BinRow = { product_id: string; spot_id: string };

/** Parts on a location's shelf with no bin there are counted as one last stop. */
export const looseId = (locationId: string) => `loose:${locationId}`;
export const isLoose = (binId: string) => binId.startsWith("loose:");

const byNumber = (a: CountPart, b: CountPart) => (a.part_number || a.name).localeCompare(b.part_number || b.name, "en", { numeric: true });

/**
 * The count walk for these locations, in walking order: every bin (a spot with
 * nothing under it, or any spot parts are kept in directly), then one stop per
 * location for parts stocked there that have no bin there.
 *
 * `placed` is each part's bin at each shop (lib/bins.ts). Left out, each
 * part's own single bin is used.
 */
export function countBins(spots: SpotRow[], products: ProductRow[], stocked: Array<{ product_id: string; location_id: string }>, locations: string[], placed?: BinRow[]): CountBin[] {
  const named = new Map(products.map((p) => [p.id, p]));
  const rows: BinRow[] = placed ?? products.filter((p) => p.spot_id).map((p) => ({ product_id: p.id, spot_id: p.spot_id as string }));
  const inSpot = new Map<string, CountPart[]>();
  for (const r of rows) {
    const p = named.get(r.product_id);
    if (!p) continue;
    const list = inSpot.get(r.spot_id) ?? [];
    list.push({ id: p.id, name: p.name, part_number: p.part_number ?? "" });
    inSpot.set(r.spot_id, list);
  }
  const parents = new Set(spots.map((s) => s.parent_id).filter((p): p is string => !!p));
  const out: CountBin[] = [];
  /** part → the locations it has a bin at (each shop keeps its own bin for a part). */
  const binnedAt = new Map<string, Set<string>>();
  let at = "";
  for (const row of treeRows(spots)) {
    if (row.depth === 0) at = (row.spot as SpotRow).location_id ?? "";
    if (!at || !locations.includes(at)) continue;
    const parts = inSpot.get(row.spot.id) ?? [];
    for (const p of parts) binnedAt.set(p.id, (binnedAt.get(p.id) ?? new Set<string>()).add(at));
    if (parents.has(row.spot.id) && !parts.length) continue;
    out.push({ id: row.spot.id, code: row.code, line: row.line, location_id: at, parts: [...parts].sort(byNumber), last_at: null, last_by: "" });
  }
  const walk: CountBin[] = [];
  for (const loc of locations) {
    walk.push(...out.filter((b) => b.location_id === loc));
    const loose: CountPart[] = [];
    const seen = new Set<string>();
    for (const s of stocked) {
      if (s.location_id !== loc || seen.has(s.product_id) || binnedAt.get(s.product_id)?.has(loc)) continue;
      seen.add(s.product_id);
      const p = named.get(s.product_id);
      if (p) loose.push({ id: p.id, name: p.name, part_number: p.part_number ?? "" });
    }
    if (loose.length) walk.push({ id: looseId(loc), code: "", line: "Parts with no bin yet", location_id: loc, parts: loose.sort(byNumber), last_at: null, last_by: "" });
  }
  return walk;
}

/** Fills in when each bin was last counted, from the activity record (newest first). */
export function withLastCounts(bins: CountBin[], events: Array<{ created_at: string; user_name: string; detail?: Record<string, unknown> | null }>): CountBin[] {
  const last = new Map<string, { at: string; by: string }>();
  for (const e of events) {
    const id = typeof e.detail?.bin_id === "string" ? e.detail.bin_id : "";
    if (id && !last.has(id)) last.set(id, { at: e.created_at, by: e.user_name });
  }
  return bins.map((b) => ({ ...b, last_at: last.get(b.id)?.at ?? null, last_by: last.get(b.id)?.by ?? "" }));
}

/** How often every bin should be counted, when the dealer hasn't said. */
export const DEFAULT_COUNT_DAYS = 30;
export const COUNT_DAY_CHOICES = [7, 30, 60, 90, 180, 365];
export const countDaysKey = (dealerId: string) => `count_days:${dealerId}`;

export function readCountDays(v: unknown): number {
  const n = v && typeof v === "object" ? (v as { days?: unknown }).days : v;
  return typeof n === "number" && COUNT_DAY_CHOICES.includes(n) ? n : DEFAULT_COUNT_DAYS;
}

const DAY_MS = 86_400_000;

/** A bin is done for this round when it was counted within the dealer's days. */
export function countedLately(bin: CountBin, now: number, days: number): boolean {
  const t = bin.last_at ? Date.parse(bin.last_at) : Number.NaN;
  return Number.isFinite(t) && now - t < days * DAY_MS;
}

export function countProgress(bins: CountBin[], now: number, days: number): { done: number; total: number } {
  return { done: bins.filter((b) => countedLately(b, now, days)).length, total: bins.length };
}

/**
 * The next bin to count at a location: the first one after `afterId` in
 * walking order that isn't done, wrapping round to the start, so the walk
 * carries on down the aisle. Null when every bin there is done.
 */
export function nextBin(bins: CountBin[], locationId: string, afterId: string | null, now: number, days: number): CountBin | null {
  const here = bins.filter((b) => b.location_id === locationId);
  const from = afterId ? here.findIndex((b) => b.id === afterId) + 1 : 0;
  for (let i = 0; i < here.length; i++) {
    const b = here[(from + i) % here.length];
    if (b.id !== afterId && !countedLately(b, now, days)) return b;
  }
  return null;
}

/** The bin a scanned or typed code names, whatever its case or spacing. */
export function findBin(bins: CountBin[], text: string): CountBin | null {
  const code = text.replace(/\s+/g, "").toUpperCase();
  return code ? (bins.find((b) => b.code && b.code.toUpperCase() === code) ?? null) : null;
}

export const MAX_COUNT = 100000;

/**
 * What a bin's count screen sends. A blank box is left alone: the part wasn't
 * counted. "0" means the bin has none.
 */
export function countLines(parts: CountPart[], typed: Record<string, string>): { lines: Array<{ product_id: string; qty: number }>; blank: number; problem: string | null } {
  const lines: Array<{ product_id: string; qty: number }> = [];
  let blank = 0;
  for (const p of parts) {
    const v = (typed[p.id] ?? "").trim();
    if (v === "") {
      blank++;
      continue;
    }
    if (!/^\d{1,6}$/.test(v) || Number(v) > MAX_COUNT) return { lines: [], blank: 0, problem: `Enter each count as a whole number from 0 to ${MAX_COUNT}.` };
    lines.push({ product_id: p.id, qty: Number(v) });
  }
  return { lines, blank, problem: null };
}

/** "today", "yesterday", "12 days ago". */
export function agoText(at: string | null, now: number): string {
  const t = at ? Date.parse(at) : Number.NaN;
  if (!Number.isFinite(t)) return "";
  const days = Math.floor((now - t) / DAY_MS);
  return days <= 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago`;
}

/** What a saved bin count did, in a sentence or two. */
export function outcomeText(binName: string, outcomes: CountOutcome[], blank: number): string {
  const same = outcomes.filter((o) => !o.held && o.from === o.to).length;
  const changed = outcomes.filter((o) => !o.held && o.from !== o.to).length;
  const held = outcomes.filter((o) => o.held).length;
  const say = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const bits: string[] = [];
  if (same) bits.push(`${say(same, "count", "counts")} matched`);
  if (changed) bits.push(`${say(changed, "count", "counts")} changed`);
  if (held) bits.push(`${say(held, "count is", "counts are")} waiting for a manager`);
  if (blank) bits.push(`${say(blank, "part was", "parts were")} left as ${blank === 1 ? "it was" : "they were"}`);
  return `${binName} saved. ${bits.length ? `${bits.join(", ")}.` : "Nothing to count here."}`;
}
