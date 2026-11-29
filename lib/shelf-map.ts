// A dealer's own shelf map: the rules for adding, changing, moving and removing
// the aisles, shelves and bins in that dealer's shop. Pure, so the dealer page,
// the server and the tests agree.
//
// A shelf map is one tree of spots. Its top spot carries the shop's location,
// and each location has one top spot. A dealer works only inside the maps of
// its own locations: nothing here lets one shop touch another shop's map.
import { LEVELS, codeTaken, moveProblem, normCode, normLevel, spotCode, spotLine, spotPath, type Spot } from "./shelf.ts";

export type MapSpot = Spot & { location_id?: string | null };

/** The most spots one "add several" can make. */
export const RUN_MAX = 50;

/** The location a spot's shelf map belongs to, or null. */
export function mapOf(spots: MapSpot[], spotId: string | null | undefined): string | null {
  const top = spotPath(spots, spotId)[0] as MapSpot | undefined;
  return top?.location_id ?? null;
}

/** Every spot on the shelf maps of these locations. */
export function mySpots(spots: MapSpot[], mine: string[]): MapSpot[] {
  const own = new Set(mine);
  return spots.filter((s) => {
    const loc = mapOf(spots, s.id);
    return !!loc && own.has(loc);
  });
}

/** The top spot of a location's shelf map, or null when it has none yet. */
export function topFor(spots: MapSpot[], locationId: string): MapSpot | null {
  return spots.find((s) => !s.parent_id && s.location_id === locationId) ?? null;
}

/**
 * The codes for adding `n` spots in a row, counting up from `code`:
 * "1" gives 1, 2, 3; "B08" gives B08, B09, B10. Null when the code doesn't
 * end in a number or a code would not fit.
 */
export function codeRun(code: string, n: number): string[] | null {
  if (n <= 1) return [code];
  const m = /^(.*?)(\d+)$/.exec(code);
  if (!m) return null;
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    const c = normCode(`${m[1]}${String(Number(m[2]) + i).padStart(m[2].length, "0")}`);
    if (!c) return null;
    out.push(c);
  }
  return out;
}

/** A code to offer for a shop's top spot: the shop's own code if it is free, else with a number added. */
export function suggestTopCode(spots: MapSpot[], locationCode: string, locationName: string): string {
  const base = normCode(locationCode) ?? normCode(locationName.replace(/[^A-Za-z0-9]/g, "").slice(0, 4)) ?? "SHOP";
  if (!codeTaken(spots, null, base)) return base;
  for (let i = 2; i < 100; i++) {
    const c = normCode(`${base.slice(0, 6 - String(i).length)}${i}`);
    if (c && !codeTaken(spots, null, c)) return c;
  }
  return base;
}

export type MapDraft = {
  id?: string | null;
  parent_id?: string | null;
  /** For the first spot of a shop with no shelf map yet. */
  location_id?: string | null;
  level: string;
  code: string;
  label: string;
  /** Add this many in a row (new spots only). */
  count?: number;
};

type Row = { parent_id: string | null; level: string; code: string; label: string; sort: number; location_id?: string };
export type MapPlan =
  | { ok: true; kind: "add"; rows: Row[]; location_id: string; codes: string[] }
  | { ok: true; kind: "change"; id: string; row: Omit<Row, "location_id">; location_id: string; code: string; was: string }
  | { ok: false; message: string; status: number };

const no = (message: string, status = 400): MapPlan => ({ ok: false, message, status });
export const NOT_YOURS = "That spot isn't on your shelf map.";

/** What saving this draft would write, or why it can't be saved. */
export function planSave(spots: MapSpot[], mine: string[], draft: MapDraft): MapPlan {
  const level = normLevel(draft.level ?? "");
  if (!level) return no("Name the level in 1 to 24 characters, like Aisle or Bin.");
  const code = normCode(draft.code ?? "");
  if (!code) return no("A code is 1 to 6 letters or digits, like 07 or B.");
  const label = String(draft.label ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
  const own = new Set(mine);
  const joined = (parentId: string | null, c: string) => [...spotPath(spots, parentId).map((s) => s.code), c].join("-");

  if (draft.id) {
    const cur = spots.find((s) => s.id === draft.id);
    const loc = mapOf(spots, draft.id);
    if (!cur || !loc || !own.has(loc)) return no(NOT_YOURS, 403);
    const was = spotCode(spotPath(spots, cur.id));
    if (!cur.parent_id) {
      // The top spot stays the top of its shop's map.
      if (draft.parent_id) return no("The top of your shelf map can't go inside another spot.");
      if (codeTaken(spots, null, code, cur.id)) return no(`Code ${code} is already used by another shelf map. Pick another.`);
      return { ok: true, kind: "change", id: cur.id, row: { parent_id: null, level, code, label, sort: cur.sort }, location_id: loc, code, was };
    }
    const parent = draft.parent_id ?? cur.parent_id;
    if (mapOf(spots, parent) !== loc) return no("A spot can only move inside the same shop's shelf map.", 403);
    const problem = moveProblem(spots, cur.id, parent);
    if (problem) return no(problem);
    if (codeTaken(spots, parent, code, cur.id)) return no(`Code ${code} is already used there. Pick another.`);
    return { ok: true, kind: "change", id: cur.id, row: { parent_id: parent, level, code, label, sort: cur.sort }, location_id: loc, code: joined(parent, code), was };
  }

  const count = Math.trunc(Number(draft.count ?? 1)) || 1;
  if (count < 1 || count > RUN_MAX) return no(`Add 1 to ${RUN_MAX} at a time.`);

  if (!draft.parent_id) {
    // The first spot of a shop: the top of its shelf map.
    const loc = draft.location_id ?? "";
    if (!own.has(loc)) return no("Pick one of your shops.", 403);
    if (topFor(spots, loc)) return no("That shop already has a shelf map. Add inside it.");
    if (count !== 1) return no("A shop has one top spot. Add the rest inside it.");
    if (codeTaken(spots, null, code)) return no(`Code ${code} is already used by another shelf map. Pick another.`);
    return { ok: true, kind: "add", rows: [{ parent_id: null, level, code, label, sort: 0, location_id: loc }], location_id: loc, codes: [code] };
  }

  const loc = mapOf(spots, draft.parent_id);
  if (!loc || !own.has(loc)) return no(NOT_YOURS, 403);
  const problem = moveProblem(spots, null, draft.parent_id);
  if (problem) return no(problem);
  const codes = codeRun(code, count);
  if (!codes) return no("To add more than one, end the code with a number, like 1 or B01, and keep each code to 6 characters.");
  const clash = codes.find((c) => codeTaken(spots, draft.parent_id as string, c));
  if (clash) return no(`Code ${clash} is already used there. Pick another.`);
  // New spots list after the ones already there (ties read in code order).
  const last = Math.max(0, ...spots.filter((s) => s.parent_id === draft.parent_id).map((s) => s.sort));
  return {
    ok: true,
    kind: "add",
    // A name only fits one spot; a run of spots is named by level and code.
    rows: codes.map((c) => ({ parent_id: draft.parent_id as string, level, code: c, label: codes.length === 1 ? label : "", sort: last })),
    location_id: loc,
    codes: codes.map((c) => joined(draft.parent_id as string, c)),
  };
}

/** Why a spot can't be removed, or null when it can. `parts` is how many parts sit in it. */
export function removeProblem(spots: MapSpot[], mine: string[], id: string, parts: number): { message: string; status: number } | null {
  const loc = mapOf(spots, id);
  if (!spots.some((s) => s.id === id) || !loc || !mine.includes(loc)) return { message: NOT_YOURS, status: 403 };
  if (spots.some((s) => s.parent_id === id)) return { message: "Remove or move the spots inside it first.", status: 400 };
  if (parts > 0) return { message: `${parts} part${parts === 1 ? " sits" : "s sit"} here. Move ${parts === 1 ? "it" : "them"} to another bin first.`, status: 400 };
  return null;
}

/** The level offered for a shop's first spot. */
export const TOP_LEVEL = LEVELS[0];

/** "Aisle A, Bin 3" for one spot, for the activity record. */
export function lineOf(spots: MapSpot[], id: string): string {
  return spotLine(spotPath(spots, id));
}
