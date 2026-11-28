"use client";
// On a shipped order: a customer brought parts back to the counter. Anyone
// here starts the return; a manager then checks the parts under "Returns to
// check" on Home, and Backroad Iron does the refund.
import { useState } from "react";
import type { PortalData, PortalOrder } from "@/app/api/dealer/route";

type Reply = { ok: boolean; message?: string; data?: PortalData };
type Call = (body: Record<string, unknown>) => Promise<Reply>;

export default function DealerStartReturn({ o, loc, call, onData }: { o: PortalOrder; loc: string; call: Call; onData: (d: PortalData) => void }) {
  const lines = o.lines.filter((l) => l.location_id === loc);
  const [open, setOpen] = useState(false);
  const [qty, setQty] = useState<Record<string, string>>({});
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null);

  async function start(e: React.FormEvent) {
    e.preventDefault();
    const picked = lines.map((l) => ({ product_id: l.product_id, qty: Number((qty[l.product_id] ?? "").trim() || 0) })).filter((l) => l.qty > 0);
    if (!picked.length) return setNote({ text: "Enter how many of each part came back.", bad: true });
    setBusy(true);
    const r = await call({ action: "return.start", order_id: o.id, location_id: loc, lines: picked, reason });
    setBusy(false);
    if (r.ok && r.data) {
      setOpen(false);
      setQty({});
      setReason("");
      setNote({ text: "Return started. A manager checks the parts under Returns to check on Home, then Backroad Iron does the refund.", bad: false });
      return onData(r.data);
    }
    setNote({ text: r.message ?? "The return didn't start. Try again.", bad: true });
  }

  return (
    <div className="sr">
      {note && (
        <p className={note.bad ? "err" : "po-saved"} role={note.bad ? "alert" : "status"}>
          {note.text}
        </p>
      )}
      {!open ? (
        <button type="button" className="btn ghost" onClick={() => setOpen(true)}>
          A customer brought parts back
        </button>
      ) : (
        <form onSubmit={start} className="dr-form">
          <p className="hint">Enter how many of each part came back. Set them aside: a manager checks them next, and Backroad Iron does the refund.</p>
          {lines.map((l) => (
            <div key={l.product_id} className="dr-line">
              <label htmlFor={`sr-${o.id}-${l.product_id}`}>
                <span>
                  {l.part_number && <span className="mono">{l.part_number} </span>}
                  {l.name}: how many came back, of {l.qty}
                </span>
                <input
                  id={`sr-${o.id}-${l.product_id}`}
                  inputMode="numeric"
                  pattern="[0-9]*"
                  autoComplete="off"
                  placeholder="0"
                  value={qty[l.product_id] ?? ""}
                  onChange={(e) => setQty({ ...qty, [l.product_id]: e.target.value.replace(/\D/g, "").slice(0, 6) })}
                />
              </label>
            </div>
          ))}
          <label htmlFor={`sr-why-${o.id}`}>
            Why it came back (optional)
            <input id={`sr-why-${o.id}`} maxLength={160} autoComplete="off" value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
          <div className="inline">
            <button type="submit" className="btn ghost" disabled={busy}>
              {busy ? "Starting…" : "Start the return"}
            </button>
            <button type="button" className="btn ghost" onClick={() => setOpen(false)}>
              Cancel
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
