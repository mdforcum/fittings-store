// Cash drawers at the dealer counter: what should be in a drawer, over and
// short, and counting by bills and coins. Pure, so the page, the server and
// the tests agree. The database repeats the rules (supabase/add-pos-drawers.sql).
import { money } from "./pos.ts";

export type MoveKind = "paid_in" | "paid_out" | "drop";
export const MOVE_KINDS: MoveKind[] = ["paid_out", "drop", "paid_in"];
export const MOVE_WORDS: Record<MoveKind, string> = { paid_in: "Put cash in", paid_out: "Pay cash out", drop: "Move cash to the safe" };
export const MOVE_DONE: Record<MoveKind, string> = { paid_in: "Cash put in", paid_out: "Cash paid out", drop: "Cash moved to the safe" };

export type DrawerMove = { id: number; drawer_id: number; kind: MoveKind; amount_cents: number; reason: string; by_name: string; created_at: string };
export type Drawer = {
  id: number;
  location_id: string;
  label: string;
  opened_by: string | null;
  opened_by_name: string;
  opened_at: string;
  start_cents: number;
  /** Cash taken at sales and on account, less cash handed back on voids. */
  cash_cents: number;
  moves: DrawerMove[];
  /** What should be in the drawer: now, for an open one; at the close, for a closed one. */
  expected_cents: number;
  closed: boolean;
  closed_at: string | null;
  closed_by_name: string;
  counted_cents: number | null;
  close_note: string;
  checked: boolean;
  checked_by: string;
  check_note: string;
};

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : Number(v) || 0);
const txt = (v: unknown) => (typeof v === "string" ? v : "");

/** What should be in a drawer: the start, plus cash taken, plus cash put in, less cash paid out and moved to the safe. */
export function expectedCash(start: number, cash: number, moves: Array<{ kind: MoveKind; amount_cents: number }>): number {
  return start + cash + moves.reduce((n, m) => n + (m.kind === "paid_in" ? m.amount_cents : -m.amount_cents), 0);
}

export function readDrawer(r: Record<string, unknown>, cash: number, moves: Array<Record<string, unknown>>): Drawer {
  const mine = moves
    .filter((m) => num(m.drawer_id) === num(r.id))
    .map((m) => ({ id: num(m.id), drawer_id: num(m.drawer_id), kind: (MOVE_KINDS.includes(m.kind as MoveKind) ? m.kind : "paid_out") as MoveKind, amount_cents: num(m.amount_cents), reason: txt(m.reason), by_name: txt(m.by_name), created_at: txt(m.created_at) }));
  const closed = !!r.closed_at;
  return {
    id: num(r.id),
    location_id: txt(r.location_id),
    label: txt(r.label),
    opened_by: typeof r.opened_by === "string" ? r.opened_by : null,
    opened_by_name: txt(r.opened_by_name),
    opened_at: txt(r.opened_at),
    start_cents: num(r.start_cents),
    cash_cents: cash,
    moves: mine,
    expected_cents: closed && typeof r.expected_cents === "number" ? r.expected_cents : expectedCash(num(r.start_cents), cash, mine),
    closed,
    closed_at: closed ? txt(r.closed_at) : null,
    closed_by_name: txt(r.closed_by_name),
    counted_cents: typeof r.counted_cents === "number" ? r.counted_cents : null,
    close_note: txt(r.close_note),
    checked: !!r.checked_at,
    checked_by: txt(r.checked_by),
    check_note: txt(r.check_note),
  };
}

/** Counted less expected: above zero is over, below zero is short. Null for an open drawer. */
export const overShort = (d: Pick<Drawer, "counted_cents" | "expected_cents">) => (d.counted_cents === null ? null : d.counted_cents - d.expected_cents);
export function overShortText(cents: number): string {
  return cents === 0 ? "Even" : cents > 0 ? `Over by ${money(cents)}` : `Short by ${money(-cents)}`;
}

/** The drawer a person's cash goes into at a shop: their own open one, else the shop's only open one. */
export function drawerFor(drawers: Drawer[], locationId: string, userId: string): Drawer | null {
  const open = drawers.filter((d) => !d.closed && d.location_id === locationId);
  return open.find((d) => d.opened_by === userId) ?? (open.length === 1 ? open[0] : null);
}

/** Bills and coins, for counting a drawer. */
export const DENOMS: Array<{ cents: number; label: string }> = [
  { cents: 10000, label: "$100 bills" },
  { cents: 5000, label: "$50 bills" },
  { cents: 2000, label: "$20 bills" },
  { cents: 1000, label: "$10 bills" },
  { cents: 500, label: "$5 bills" },
  { cents: 100, label: "$1 bills" },
  { cents: 25, label: "Quarters" },
  { cents: 10, label: "Dimes" },
  { cents: 5, label: "Nickels" },
  { cents: 1, label: "Pennies" },
];
/** The total of a count by bills and coins: how many of each. */
export function countTotal(counts: Record<number, string>): number {
  return DENOMS.reduce((n, d) => n + d.cents * (Number((counts[d.cents] ?? "").replace(/\D/g, "")) || 0), 0);
}

export const NEEDS_DRAWER = "Open a cash drawer first (Counter, then Cash drawer). This counter takes cash only into an open drawer.";
export const DRAWERS_NOT_SET_UP = "Cash drawers aren't switched on yet. Email Backroad Iron to finish setting them up.";

export function drawerError(message: string): string {
  if (/drawer already open|fittings_pos_drawers_open/.test(message)) return "You already have a drawer open at this shop. Close it before opening another.";
  if (/no open drawer/.test(message)) return "That drawer is already closed.";
  if (/say why it is off/.test(message)) return "The count doesn't match. Add a note saying why, or count again.";
  if (/say why/.test(message)) return "Say what the cash is for.";
  if (/more than in the drawer/.test(message)) return "That is more cash than the drawer should hold.";
  if (/nothing to check/.test(message)) return "That drawer has already been checked.";
  if (/not your shop/.test(message)) return "That isn't one of your shops.";
  if (/bad start|bad count|bad move/.test(message)) return "Enter the amount in dollars and cents.";
  return "That didn't save. Try again.";
}
