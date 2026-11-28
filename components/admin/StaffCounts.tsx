"use client";
// Home, for a manager: counts staff have sent, to approve or decline.
import { useCallback, useEffect, useState } from "react";
import type { Act, Say } from "../Admin";
import type { StaffCount } from "@/lib/staff";

export default function StaffCounts({ act, say }: { act: Act; say: Say }) {
  const [counts, setCounts] = useState<StaffCount[]>([]);
  const [busy, setBusy] = useState(0);
  const load = useCallback(async () => {
    const r = await act("count.list");
    if (r) setCounts((r.counts as StaffCount[]) ?? []);
  }, [act]);
  useEffect(() => {
    const t = setTimeout(() => void load(), 0);
    return () => clearTimeout(t);
  }, [load]);
  if (!counts.length) return null;

  async function decide(c: StaffCount, approve: boolean) {
    setBusy(c.id);
    const r = await act("count.decide", { id: c.id, approve });
    setBusy(0);
    if (r) say(approve ? `${c.name} is now ${c.to_qty}${c.place ? ` at ${c.place}` : ""}.` : `Declined. ${c.name} stays at ${c.from_qty}.`);
    await load();
  }

  return (
    <section aria-labelledby="home-counts">
      <h2 id="home-counts">Counts from staff to approve</h2>
      <ul className="home-list">
        {counts.map((c) => (
          <li key={c.id}>
            <span>
              {c.part_number && <span className="mono">{c.part_number} </span>}
              {c.name}
              {c.place ? ` at ${c.place}` : ""}: {c.asked_name} counted <b>{c.to_qty}</b> (it says {c.from_qty})
              {c.note && <span className="hint"> · {c.note}</span>}
            </span>
            <span className="inline">
              <button type="button" className="btn ghost" disabled={busy === c.id} onClick={() => void decide(c, true)}>
                Approve: set to {c.to_qty}
              </button>
              <button type="button" className="btn ghost" disabled={busy === c.id} onClick={() => void decide(c, false)}>
                Decline
              </button>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
