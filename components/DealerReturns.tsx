"use client";
// Home's "Returns to check": Backroad Iron asks this dealer to look at parts
// coming back. A manager says how many came back and whether each is fit to
// sell again. The good ones go back on the shelf count right away; the refund
// stays with Backroad Iron.
import { useState } from "react";
import type { PortalData } from "@/app/api/dealer/route";
import { decide, type ReturnCheck } from "@/lib/return-checks";

type Reply = { ok: boolean; message?: string; data?: PortalData };
type Call = (body: Record<string, unknown>) => Promise<Reply>;
type Row = PortalData["returns"][number];

function Check({ c, manager, locName, call, onData }: { c: Row; manager: boolean; locName: string; call: Call; onData: (d: PortalData) => void }) {
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [fit, setFit] = useState<Record<string, boolean>>({});
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const plan = decide(c as ReturnCheck, typed, fit);
    if (plan.problem) return setError(plan.problem);
    setBusy(true);
    setError("");
    const r = await call({ action: "return.decide", id: c.id, result: plan.result, note });
    setBusy(false);
    if (r.ok && r.data) return onData(r.data);
    setError(r.message ?? "That didn't save. Try again.");
  }

  return (
    <li className="card dr-check">
      <p>
        <b>Order #{c.order_number ?? "?"}</b>
        {locName ? <span className="hint"> · {locName}</span> : null}
        {c.reason ? <span className="hint"> · Reason given: {c.reason}</span> : null}
      </p>
      {!manager ? (
        <>
          <ul className="dr-lines">
            {c.lines.map((l) => (
              <li key={l.product_id}>
                {l.qty} × {l.part_number && <span className="mono">{l.part_number} </span>}
                {l.name}
              </li>
            ))}
          </ul>
          <p className="hint">A manager checks returns. Set the parts aside for them.</p>
        </>
      ) : (
        <form onSubmit={save} className="dr-form">
          {c.lines.map((l) => (
            <div key={l.product_id} className="dr-line">
              <label htmlFor={`dr-q-${c.id}-${l.product_id}`}>
                <span>
                  {l.part_number && <span className="mono">{l.part_number} </span>}
                  {l.name}: how many came back, of {l.qty}
                </span>
                <input
                  id={`dr-q-${c.id}-${l.product_id}`}
                  inputMode="numeric"
                  pattern="[0-9]*"
                  autoComplete="off"
                  placeholder={String(l.qty)}
                  value={typed[l.product_id] ?? ""}
                  onChange={(e) => setTyped({ ...typed, [l.product_id]: e.target.value.replace(/\D/g, "").slice(0, 6) })}
                />
              </label>
              <label className="dr-fit">
                <input type="checkbox" checked={fit[l.product_id] !== false} onChange={(e) => setFit({ ...fit, [l.product_id]: e.target.checked })} /> Fit to sell again: put back on my
                shelf
              </label>
            </div>
          ))}
          <label htmlFor={`dr-n-${c.id}`}>
            Anything Backroad Iron should know (optional)
            <input id={`dr-n-${c.id}`} maxLength={300} autoComplete="off" value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          {error && (
            <p className="err" role="alert">
              {error}
            </p>
          )}
          <button type="submit" className="btn" disabled={busy}>
            {busy ? "Saving…" : "Save this check"}
          </button>
        </form>
      )}
    </li>
  );
}

export default function DealerReturns({ data, call, onData }: { data: PortalData; call: Call; onData: (d: PortalData) => void }) {
  const [saved, setSaved] = useState("");
  if (!data.returns.length && !saved) return null;
  const manager = data.me.role === "manager";
  const locName = (id: string) => (data.locations.length > 1 ? (data.locations.find((l) => l.id === id)?.name ?? "") : "");
  return (
    <section aria-labelledby="dh-returns">
      <h2 id="dh-returns">Returns to check</h2>
      {saved && (
        <p className="po-saved" role="status">
          {saved}
        </p>
      )}
      {data.returns.length > 0 && (
        <>
          <p className="hint">
            Backroad Iron is asking about parts coming back that were pulled from your shelf. Leave a box blank if all of them came back. Parts you mark fit to
            sell go back on your shelf count right away. Backroad Iron does the refund; you don&apos;t have to.
          </p>
          <ul className="dr-list">
            {data.returns.map((c) => (
              <Check
                key={c.id}
                c={c}
                manager={manager}
                locName={locName(c.location_id)}
                call={call}
                onData={(d) => {
                  setSaved(`Return on order #${c.order_number ?? "?"} checked. Backroad Iron takes it from here.`);
                  onData(d);
                }}
              />
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
