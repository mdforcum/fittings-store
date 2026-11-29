"use client";
// Parts sold past their shelf count. Each one waits for a manager to set the
// true count; until then the part can't be sold again at that shop. Workers
// see the list so they know why a part is held.
import { useState } from "react";
import { leftBySellersCount, saleNumber, type Oversell } from "@/lib/pos";
import type { Call } from "./types";

export default function Oversells({ oversells, locations, manager, call, onData }: { oversells: Oversell[]; locations: Array<{ id: string; name: string; code?: string }>; manager: boolean; call: Call; onData: (r: Record<string, unknown>) => void }) {
  const [typed, setTyped] = useState<Record<number, string>>({});
  const [why, setWhy] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState(0);
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null);
  if (!oversells.length && !note) return null;
  const shop = (id: string) => locations.find((l) => l.id === id);

  async function settle(o: Oversell) {
    const raw = typed[o.id] ?? String(leftBySellersCount(o));
    if (!/^\d{1,7}$/.test(raw)) return setNote({ text: "Enter the true count as a whole number, zero or more.", bad: true });
    setBusy(o.id);
    const r = await call({ action: "pos.oversell.settle", id: o.id, qty: Number(raw), note: why[o.id] ?? "" });
    setBusy(0);
    if (!r.ok || !r.result) return setNote({ text: r.message ?? "That didn't save. Try again.", bad: true });
    setNote({ text: `${o.name} is set to ${raw}. It can be sold again.`, bad: false });
    onData(r.result);
  }

  return (
    <section className="pos-over" aria-labelledby="pos-over-title">
      <h2 id="pos-over-title">{manager ? "Sold past the shelf count: set the true count" : "Sold past the shelf count: waiting on a manager"}</h2>
      {note && (
        <p className={note.bad ? "err" : "po-saved"} role={note.bad ? "alert" : "status"}>
          {note.text}
        </p>
      )}
      {oversells.length > 0 && <p className="hint">{manager ? "Go to the bin, count what is there, and enter it. Until you do, the part can't be sold at that shop." : "A manager has to count the bin before these parts can be sold again."}</p>}
      <ul className="pos-list">
        {oversells.map((o) => (
          <li key={o.id} className="pos-rate">
            <strong>
              {o.name}
              {o.part_number ? ` · ${o.part_number}` : ""}
            </strong>
            <span>
              {o.sold_by_name || "Someone"} sold {o.sold_qty} on sale {saleNumber(shop(o.location_id)?.code ?? "", o.sale_id)}
              {locations.length > 1 && shop(o.location_id) ? ` at ${shop(o.location_id)?.name}` : ""}, {new Date(o.created_at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}.
            </span>
            <span>
              The count said {o.system_qty}. They counted {o.counted_qty} on the shelf before the sale. The count now shows {o.system_qty - o.sold_qty}.
            </span>
            {manager && (
              <>
                <label htmlFor={`pos-over-${o.id}`}>True count on the shelf now</label>
                <input id={`pos-over-${o.id}`} className="field" inputMode="numeric" value={typed[o.id] ?? String(leftBySellersCount(o))} onChange={(e) => setTyped({ ...typed, [o.id]: e.target.value.replace(/\D/g, "") })} />
                <span className="hint">By their count, {leftBySellersCount(o)} should be left. Change it if the bin says otherwise.</span>
                <label htmlFor={`pos-why-${o.id}`}>Note (optional)</label>
                <input id={`pos-why-${o.id}`} className="field" maxLength={200} value={why[o.id] ?? ""} onChange={(e) => setWhy({ ...why, [o.id]: e.target.value })} />
                <button type="button" className="btn" disabled={busy === o.id} onClick={() => void settle(o)}>
                  Set the count
                </button>
              </>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
