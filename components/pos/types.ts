// Shared by the counter's screens.
import type { PortalStock } from "@/app/api/dealer/route";
import type { PosData } from "@/lib/pos-server";

export type Reply = { ok: boolean; message?: string; result?: Record<string, unknown> };
export type Call = (body: Record<string, unknown>) => Promise<Reply>;
export type Me = { name: string; manager: boolean };
export type { PosData, PortalStock };

/** "Nov 29, 2026" from a YYYY-MM-DD day. */
export const dayText = (day: string | null) => (day ? new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : "");
