// A dealer checks a return before Backroad Iron refunds it: what can be asked
// about, what the dealer's manager answers, and how the back office reads the
// answer. Pure, so the pages, the server and the tests agree. The database
// enforces the same rules (supabase/add-return-checks.sql).

export type CheckLine = { product_id: string; name: string; part_number: string; qty: number };
export type CheckResult = { product_id: string; qty_back: number; restock: boolean };
export type CheckStatus = "waiting" | "checked" | "done" | "cancelled";

export type ReturnCheck = {
  id: number;
  order_id: string;
  location_id: string;
  dealer_id: string;
  lines: CheckLine[];
  reason: string;
  status: CheckStatus;
  result: CheckResult[];
  dealer_note: string;
  decided_name: string;
  decided_at: string | null;
  asked_at: string;
};

const text = (v: unknown) => (typeof v === "string" ? v : "");
const whole = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : 0);

/** Reads a row as stored, dropping anything that isn't the shape expected. */
export function readCheck(row: Record<string, unknown>): ReturnCheck {
  const list = (v: unknown) => (Array.isArray(v) ? (v as Array<Record<string, unknown>>).filter((x) => x && typeof x === "object") : []);
  const status = ["waiting", "checked", "done", "cancelled"].includes(text(row.status)) ? (row.status as CheckStatus) : "waiting";
  return {
    id: Number(row.id),
    order_id: text(row.order_id),
    location_id: text(row.location_id),
    dealer_id: text(row.dealer_id),
    lines: list(row.lines)
      .map((l) => ({ product_id: text(l.product_id), name: text(l.name), part_number: text(l.part_number), qty: whole(l.qty) }))
      .filter((l) => l.product_id && l.qty > 0),
    reason: text(row.reason),
    status,
    result: list(row.result).map((r) => ({ product_id: text(r.product_id), qty_back: whole(r.qty_back), restock: r.restock === true })),
    dealer_note: text(row.dealer_note),
    decided_name: text(row.decided_name),
    decided_at: typeof row.decided_at === "string" ? row.decided_at : null,
    asked_at: text(row.asked_at),
  };
}

/**
 * How many of each part can still be asked about at a location: what was
 * pulled from that shelf for the order, less what has already come back there.
 */
export function askable(pulled: Array<{ product_id: string; location_id: string; qty: number }>, back: Array<{ product_id: string; location_id: string | null; qty: number }>, locationId: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const a of pulled) if (a.location_id === locationId) out[a.product_id] = (out[a.product_id] ?? 0) + a.qty;
  for (const r of back) if (r.location_id === locationId && r.product_id in out) out[r.product_id] -= r.qty;
  for (const id of Object.keys(out)) if (out[id] <= 0) delete out[id];
  return out;
}

/** Why these parts can't be asked about, or null when they can. */
export function askProblem(lines: Array<{ product_id: string; qty: number }>, allowed: Record<string, number>, nameOf: (id: string) => string): string | null {
  if (!lines.length) return "Pick the parts coming back.";
  for (const l of lines) {
    if (!Number.isInteger(l.qty) || l.qty < 1) return "Enter how many are coming back, 1 or more.";
    const most = allowed[l.product_id] ?? 0;
    if (!most) return `${nameOf(l.product_id)} didn't come off that dealer's shelf for this order.`;
    if (l.qty > most) return `Only ${most} of ${nameOf(l.product_id)} came off that dealer's shelf and can still come back.`;
  }
  return null;
}

/**
 * The manager's answer from what was typed: every part asked about, how many
 * came back (blank means all of them), and whether they are fit to sell again.
 */
export function decide(check: ReturnCheck, typed: Record<string, string>, fit: Record<string, boolean>): { result: CheckResult[]; problem: string | null } {
  const result: CheckResult[] = [];
  for (const l of check.lines) {
    const raw = (typed[l.product_id] ?? "").trim();
    const n = raw === "" ? l.qty : /^\d{1,6}$/.test(raw) ? Number(raw) : -1;
    if (n < 0 || n > l.qty) return { result: [], problem: `For ${l.name || l.part_number}, enter how many came back: 0 to ${l.qty}.` };
    result.push({ product_id: l.product_id, qty_back: n, restock: n > 0 && fit[l.product_id] !== false });
  }
  return { result, problem: null };
}

/** The dealer's answer, split into what goes back on the shelf and what doesn't. */
export function resultGroups(check: ReturnCheck): { good: Array<{ product_id: string; qty: number }>; bad: Array<{ product_id: string; qty: number }> } {
  const back = check.result.filter((r) => r.qty_back > 0);
  return {
    good: back.filter((r) => r.restock).map((r) => ({ product_id: r.product_id, qty: r.qty_back })),
    bad: back.filter((r) => !r.restock).map((r) => ({ product_id: r.product_id, qty: r.qty_back })),
  };
}

/** What the back office records as returned after a dealer's check: everything that came back. */
export function backLines(check: ReturnCheck): Array<{ product_id: string; qty: number }> {
  return check.result.filter((r) => r.qty_back > 0).map((r) => ({ product_id: r.product_id, qty: r.qty_back }));
}

/** True when two lists name the same parts in the same numbers. */
export function sameLines(a: Array<{ product_id: string; qty: number }>, b: Array<{ product_id: string; qty: number }>): boolean {
  const key = (l: Array<{ product_id: string; qty: number }>) => l.map((x) => `${x.product_id}:${x.qty}`).sort().join("|");
  return key(a) === key(b);
}

/** "2 of 2 JIC cap came back, good to sell again. 0 of 1 Tee came back." */
export function resultText(check: ReturnCheck): string {
  return check.lines
    .map((l) => {
      const r = check.result.find((x) => x.product_id === l.product_id);
      const back = r?.qty_back ?? 0;
      return `${back} of ${l.qty} ${l.name || l.part_number} came back${back ? (r?.restock ? ", good to sell again" : ", not fit to sell") : ""}.`;
    })
    .join(" ");
}

/** "2 × C-1 JIC cap, 1 × T-1 Tee" */
export function linesText(lines: CheckLine[]): string {
  return lines.map((l) => `${l.qty} × ${[l.part_number, l.name].filter(Boolean).join(" ")}`).join(", ");
}

/** The database's refusals, in plain words. */
export function returnCheckProblem(message: string): string {
  if (/manager needed/.test(message)) return "A manager has to check a return.";
  if (/already decided/.test(message)) return "Someone already checked that return.";
  if (/say how many came back/.test(message)) return "Say how many of each part came back.";
  if (/more came back/.test(message)) return "That's more than were asked about. Check the numbers.";
  if (/not one of this dealer/.test(message)) return "That return isn't for one of your locations.";
  if (/no such return/.test(message)) return "That return isn't there any more.";
  return "That didn't save. Try again.";
}

export const RETURN_CHECKS_NOT_SET_UP = "Run supabase/add-return-checks.sql in the Supabase SQL Editor first.";
