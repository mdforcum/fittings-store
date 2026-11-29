// The public side of equipment: what a shopper may see, read through
// fittings_equipment_listed() (supabase/add-equipment.sql). That function is
// the only door: it returns units in stock or on hold whose switch for this
// place is on, and never a serial number, a buyer, or a test shop's unit.
import { readPublicUnit, type PublicUnit } from "./equipment";
import { adminDb, env } from "./server";
import type { Storefront } from "./storefront";

export type Channel = "dealer" | "backroad";

/** Which listing a store shows: a dealer's own site shows its own units; the Backroad Iron store shows every dealer's. */
export function channelFor(storefront: Storefront | null): { channel: Channel; dealerId: string | null } {
  return storefront?.dealer_id ? { channel: "dealer", dealerId: storefront.dealer_id } : { channel: "backroad", dealerId: null };
}

/** The units the public may see here, newest change first. Empty before the SQL has run. */
export async function listedUnits(channel: Channel, dealerId: string | null): Promise<PublicUnit[]> {
  if (!env.secret) return [];
  if (channel === "dealer" && !dealerId) return [];
  const r = await adminDb().rpc("fittings_equipment_listed", { p_channel: channel, p_dealer: dealerId });
  if (r.error) return [];
  return ((r.data ?? []) as Array<Record<string, unknown>>).map(readPublicUnit).filter((u) => u.id);
}

export const equipmentPath = (id: string) => `/equipment/${encodeURIComponent(id)}`;

/** "Sullivan, IL", or whichever part is known. */
export function townOf(u: Pick<PublicUnit, "city" | "state">): string {
  return [u.city, u.state].filter(Boolean).join(", ");
}
