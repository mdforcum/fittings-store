// The service report: what the shop's billed jobs came to over a stretch of
// days. Read from the invoices the jobs were billed on (a voided invoice
// doesn't count) and from the jobs themselves. No new data is kept for it.
import type { Sale } from "./pos.ts";

export type TechHours = { tech: string; hours: number; labor_cents: number; no_charge_hours: number };
export type ServiceReport = {
  from: string;
  to: string;
  /** Jobs billed in the stretch (invoices not voided). */
  jobs: number;
  labor_cents: number;
  parts_cents: number;
  other_cents: number;
  tax_cents: number;
  total_cents: number;
  /** Hours billed (charged or not), per tech, most hours first. */
  techs: TechHours[];
  /** Days from writing a job up to marking it done, for the jobs billed: the middle one, and the longest. */
  days_in_shop: { middle: number | null; longest: number | null };
  /** Billed jobs whose total ran past what the customer said yes to. */
  over_ok: number;
};

const day = (iso: string) => iso.slice(0, 10);
const daysBetween = (a: string, b: string) => Math.max(0, Math.round((Date.parse(day(b)) - Date.parse(day(a))) / 86400000));

export function serviceReport(
  sales: Array<Pick<Sale, "id" | "sold_on" | "voided" | "work_order_id" | "lines" | "tax_cents" | "total_cents" | "subtotal_cents">>,
  jobs: Array<{ id: number; created_at: string; done_at: string | null; approved_cents: number | null }>,
  from: string,
  to: string,
): ServiceReport {
  const billed = sales.filter((s) => s.work_order_id !== null && !s.voided && s.sold_on >= from && s.sold_on <= to);
  const sum = (k: "labor" | "part" | "other") => billed.reduce((n, s) => n + s.lines.filter((l) => l.kind === k).reduce((m, l) => m + l.amount_cents, 0), 0);
  const by = new Map<string, TechHours>();
  for (const s of billed)
    for (const l of s.lines) {
      if (l.kind !== "labor") continue;
      const name = l.tech_name || "No tech written down";
      const t = by.get(name) ?? { tech: name, hours: 0, labor_cents: 0, no_charge_hours: 0 };
      t.hours = Math.round((t.hours + l.qty) * 100) / 100;
      t.labor_cents += l.amount_cents;
      if (l.no_charge) t.no_charge_hours = Math.round((t.no_charge_hours + l.qty) * 100) / 100;
      by.set(name, t);
    }
  const ids = new Set(billed.map((s) => s.work_order_id));
  const mine = jobs.filter((j) => ids.has(j.id));
  const spans = mine.filter((j) => j.done_at).map((j) => daysBetween(j.created_at, j.done_at as string)).sort((a, b) => a - b);
  const middle = spans.length ? (spans.length % 2 ? spans[(spans.length - 1) / 2] : Math.round((spans[spans.length / 2 - 1] + spans[spans.length / 2]) / 2)) : null;
  const totalOf = new Map(billed.map((s) => [s.work_order_id, s.total_cents]));
  return {
    from,
    to,
    jobs: billed.length,
    labor_cents: sum("labor"),
    parts_cents: sum("part"),
    other_cents: sum("other"),
    tax_cents: billed.reduce((n, s) => n + s.tax_cents, 0),
    total_cents: billed.reduce((n, s) => n + s.total_cents, 0),
    techs: [...by.values()].sort((a, b) => b.hours - a.hours || a.tech.localeCompare(b.tech)),
    days_in_shop: { middle, longest: spans.length ? spans[spans.length - 1] : null },
    over_ok: mine.filter((j) => j.approved_cents !== null && (totalOf.get(j.id) ?? 0) > (j.approved_cents ?? 0)).length,
  };
}
