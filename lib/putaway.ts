// Put-away by scan: stand at a bin, scan its label, then scan each part that
// lives there. Pure rules for what a scan means, so the page and the tests
// agree. Each shop keeps its own bin for a part (lib/bins.ts), so putting a
// part away here never touches its bin at another shop. Until
// supabase/add-part-bins.sql has run a part has one bin in all, and one
// binned at another shop can't be moved from here.
import { findBin, isLoose, type CountBin } from "./counting.ts";
import { exactLookup, smartSearch, type LookupIndex, type LookupPart } from "./lookup.ts";

export type PutScan =
  | { kind: "bin"; bin: CountBin }
  | { kind: "part"; id: string }
  | { kind: "pick"; ids: string[] }
  | { kind: "need_bin"; id: string }
  | { kind: "none" };

/** How many near matches to offer when a typed part isn't one clear hit. */
export const PICK_LIMIT = 5;

/**
 * What a scanned or typed code means during put-away. A bin's code picks the
 * bin to fill. Anything else is looked up as a part: one clear match is put in
 * the bin, a few near matches are offered to tap, and with no bin picked yet
 * the page asks for the bin first.
 */
export function putScan(bins: CountBin[], parts: LookupPart[], index: LookupIndex, text: string, binId: string | null): PutScan {
  const raw = text.trim();
  if (!raw) return { kind: "none" };
  const bin = findBin(bins, raw);
  if (bin) return { kind: "bin", bin };
  const hit = exactLookup(raw, parts, index);
  const ids = hit && hit.kind === "part" ? hit.ids : smartSearch(raw, parts, index, undefined, PICK_LIMIT).map((f) => f.id);
  if (!ids.length) return { kind: "none" };
  if (ids.length > 1) return { kind: "pick", ids };
  return binId ? { kind: "part", id: ids[0] } : { kind: "need_bin", id: ids[0] };
}

/** Bins a part can be put in: real bins only, not the "no bin yet" stop. */
export const realBins = (bins: CountBin[]) => bins.filter((b) => !isLoose(b.id));

/** Where the part is binned now, among this dealer's bins; null when nowhere here. */
export function binOf(bins: CountBin[], productId: string): CountBin | null {
  return realBins(bins).find((b) => b.parts.some((p) => p.id === productId)) ?? null;
}

/** The bins after a part is put in one: taken out of wherever it was, added to the new bin. */
export function afterPut(bins: CountBin[], part: { id: string; name: string; part_number: string }, binId: string): CountBin[] {
  return bins.map((b) => {
    const without = b.parts.filter((p) => p.id !== part.id);
    if (b.id !== binId) return without.length === b.parts.length ? b : { ...b, parts: without };
    return { ...b, parts: [...without, part].sort((x, y) => (x.part_number || x.name).localeCompare(y.part_number || y.name, "en", { numeric: true })) };
  });
}

/** "OR-5 O-ring is now in bin M-2 (it was in M-1)." */
export function putText(name: string, binCode: string, wasCode: string | null): string {
  if (wasCode === binCode) return `${name} was already in bin ${binCode}.`;
  return `${name} is now in bin ${binCode}${wasCode ? ` (it was in ${wasCode})` : ""}.`;
}

/** Only said before supabase/add-part-bins.sql has run. */
export const ELSEWHERE = "This part already has a bin at another shop, and a part can have only one bin for now. Email Backroad Iron to move it.";
