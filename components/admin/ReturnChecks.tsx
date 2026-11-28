"use client";
// On an order's return panel: ask the dealer whose shelf the parts came from
// to check them first, see its answer, and use it. The dealer puts the parts
// that are fit to sell back on its own shelf; the refund stays here.
import { useCallback, useEffect, useState } from "react";
import type { Act } from "@/components/Admin";
import type { AdminData, Order } from "@/lib/admin-types";
import { askable, backLines, linesText, resultText, type ReturnCheck } from "@/lib/return-checks";

type Say = (text: string, bad?: boolean) => void;

export default function ReturnChecks({
  o,
  data,
  lines,
  reason,
  act,
  say,
  onUse,
}: {
  o: Order;
  data: AdminData;
  /** The parts picked on the return panel. */
  lines: Array<{ product_id: string; qty: number }>;
  reason: string;
  act: Act;
  say: Say;
  /** Fill the return panel from a dealer's answer. */
  onUse: (check: ReturnCheck) => void;
}) {
  const [checks, setChecks] = useState<ReturnCheck[] | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState("");
  const house = data.routing?.house_dealer_id ?? null;
  const locations = data.places?.locations ?? [];
  // The dealers' shelves this order's parts came off (not Backroad Iron's own).
  const dealerLocs = [...new Set((o.from ?? []).map((f) => f.location_id))]
    .map((id) => locations.find((l) => l.id === id))
    .filter((l): l is NonNullable<typeof l> => !!l && !!l.dealer_id && l.dealer_id !== house);
  const dealerName = (dealerId: string) => data.places?.dealers.find((d) => d.id === dealerId)?.name ?? "the dealer";

  const load = useCallback(async () => {
    const r = await act("return.checks", { order_id: o.id });
    if (!r) return;
    setReady(r.ready === true);
    setChecks((r.checks as ReturnCheck[]) ?? []);
  }, [act, o.id]);
  useEffect(() => {
    if (!dealerLocs.length) return;
    const t = setTimeout(() => void load(), 0);
    return () => clearTimeout(t);
  }, [load, dealerLocs.length]);

  if (!dealerLocs.length || !checks || !ready) return null;

  async function send(key: string, action: string, payload: Record<string, unknown>, okText: string) {
    setBusy(key);
    const r = await act(action, payload);
    setBusy("");
    if (r) {
      say(okText);
      await load();
    }
  }
  const when = (at: string | null) => (at ? new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "");

  return (
    <div className="rc">
      <h4>Parts from a dealer&apos;s shelf</h4>
      {dealerLocs.map((loc) => {
        const name = dealerName(loc.dealer_id);
        const open = checks.find((c) => c.location_id === loc.id && (c.status === "waiting" || c.status === "checked"));
        const can = askable(o.from ?? [], [], loc.id);
        const mine = lines.filter((l) => can[l.product_id]);
        return (
          <div key={loc.id} className="rc-loc">
            {!open && (
              <>
                <p>
                  Parts pulled at <b>{loc.name}</b> go back to {name}. Ask {name} to check them first: its manager says how many came back and puts the good
                  ones back on its own shelf. You still do the refund here.
                </p>
                <button
                  type="button"
                  className="btn ghost"
                  disabled={!!busy || !mine.length}
                  onClick={() => void send(`ask${loc.id}`, "return.ask", { order_id: o.id, location_id: loc.id, lines: mine, reason }, `Asked ${name} to check ${mine.reduce((n, l) => n + l.qty, 0)} part${mine.reduce((n, l) => n + l.qty, 0) === 1 ? "" : "s"}.`)}
                >
                  {busy === `ask${loc.id}` ? "Asking…" : `Ask ${name} to check the parts`}
                </button>
                {!mine.length && <p className="hint">Enter how many of each part are coming back above, then ask.</p>}
              </>
            )}
            {open?.status === "waiting" && (
              <>
                <p>
                  Waiting on <b>{name}</b> to check: {linesText(open.lines)} (asked {when(open.asked_at)}). Its manager sees this on the dealer page&apos;s Home.
                </p>
                <button type="button" className="btn ghost" disabled={!!busy} onClick={() => void send(`x${open.id}`, "return.check.close", { id: open.id, cancel: true }, "The ask is cancelled.")}>
                  {busy === `x${open.id}` ? "Cancelling…" : "Cancel the ask"}
                </button>
              </>
            )}
            {open?.status === "checked" && (
              <>
                <p>
                  <b>
                    {open.decided_name} at {name} checked on {when(open.decided_at)}:
                  </b>{" "}
                  {resultText(open)}
                  {open.dealer_note ? ` Note: ${open.dealer_note}` : ""}
                </p>
                {backLines(open).length > 0 ? (
                  <>
                    <p className="hint">The parts good to sell are already back on {name}&apos;s shelf, so this return won&apos;t put them back again.</p>
                    <button type="button" className="btn ghost" disabled={!!busy} onClick={() => onUse(open)}>
                      Use {name}&apos;s answer
                    </button>
                  </>
                ) : (
                  <button type="button" className="btn ghost" disabled={!!busy} onClick={() => void send(`d${open.id}`, "return.check.close", { id: open.id }, "Check finished. Nothing came back, so nothing was returned.")}>
                    {busy === `d${open.id}` ? "Saving…" : "Finish: nothing came back"}
                  </button>
                )}
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}
