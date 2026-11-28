"use client";
// Put parts in bins by scan: stand at a bin, scan its label (or tap it), then
// scan each part that lives there. Each scan gives the part that bin on the
// shelf map. Scanning another bin's label moves on to that bin.
import { useCallback, useEffect, useRef, useState } from "react";
import type { PortalData } from "@/app/api/dealer/route";
import type { CountBin } from "@/lib/counting";
import type { LookupIndex, LookupPart } from "@/lib/lookup";
import { afterPut, binOf, putScan, putText, realBins } from "@/lib/putaway";
import LiveScan from "./LiveScan";

type Reply = { ok: boolean; message?: string; result?: Record<string, unknown> };
type Call = (body: Record<string, unknown>) => Promise<Reply>;

export default function DealerPutAway({ locations, parts, index, call, onBack }: { locations: PortalData["locations"]; parts: LookupPart[]; index: LookupIndex; call: Call; onBack: () => void }) {
  const [bins, setBins] = useState<CountBin[] | null>(null);
  const [loc, setLoc] = useState(locations[0]?.id ?? "");
  const [binId, setBinId] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [pick, setPick] = useState<string[]>([]);
  const [live, setLive] = useState(false);
  const [canScan, setCanScan] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null);
  const [log, setLog] = useState<string[]>([]);
  const box = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    const r = await call({ action: "count.load" });
    if (r.ok && Array.isArray(r.result?.bins)) setBins(r.result.bins as CountBin[]);
    else setNote({ text: r.message ?? "The bins could not be loaded. Try again.", bad: true });
  }, [call]);
  useEffect(() => {
    const t = setTimeout(() => {
      setCanScan(typeof navigator !== "undefined" && !!navigator.mediaDevices?.getUserMedia);
      void load();
    }, 0);
    return () => clearTimeout(t);
  }, [load]);

  const here = realBins(bins ?? []).filter((b) => b.location_id === loc);
  const bin = here.find((b) => b.id === binId) ?? null;
  const loose = (bins ?? []).find((b) => b.id === `loose:${loc}`)?.parts.length ?? 0;

  async function put(productId: string, into: CountBin) {
    setBusy(true);
    const r = await call({ action: "bin.assign", product_id: productId, bin_id: into.id });
    setBusy(false);
    setPick([]);
    if (!r.ok) return setNote({ text: r.message ?? "That didn't save. Try again.", bad: true });
    const name = String(r.result?.name ?? "The part");
    const line = putText(name, into.code, typeof r.result?.was === "string" ? r.result.was : null);
    setBins((all) => afterPut(all ?? [], { id: productId, name, part_number: String(r.result?.part_number ?? "") }, into.id));
    setNote({ text: line, bad: false });
    setLog((l) => [line, ...l].slice(0, 30));
  }

  /** A scanned or typed code: a bin's label picks the bin; anything else is a part to put in it. */
  function resolve(raw: string): boolean {
    const s = putScan(here, parts, index, raw, binId);
    if (s.kind === "bin") {
      setBinId(s.bin.id);
      setPick([]);
      setNote({ text: `Now filling bin ${s.bin.code}. Scan each part that lives here.`, bad: false });
      return true;
    }
    if (s.kind === "part" && bin) {
      void put(s.id, bin);
      return true;
    }
    if (s.kind === "pick") {
      setPick(s.ids);
      setNote(bin ? { text: "More than one part matches. Tap the right one.", bad: false } : { text: "Scan or tap a bin first, then the part.", bad: true });
      return !!bin;
    }
    if (s.kind === "need_bin") setNote({ text: "Scan or tap a bin first, then the part.", bad: true });
    else setNote({ text: `Nothing here has the code ${raw.trim()}. Check it, or type more of the part number.`, bad: true });
    return false;
  }
  function enter(e: React.FormEvent) {
    e.preventDefault();
    if (resolve(code)) setCode("");
    else box.current?.select();
  }
  const partName = (id: string) => {
    const p = parts.find((x) => x.id === id);
    return p ? `${p.part_number ? `${p.part_number} ` : ""}${p.name}` : id;
  };

  return (
    <section className="ds dc" aria-labelledby="pa-title">
      <div className="home-row">
        <h2 id="pa-title">Put parts in bins</h2>
        <button type="button" className="btn ghost" onClick={onBack}>
          Back to my stock
        </button>
      </div>
      <p className="hint">
        Stand at a bin. Scan its label or tap it below, then scan each part that lives there. Each scan gives the part that bin on your shelf map. To move on,
        scan the next bin. This sets where a part lives; it doesn&apos;t change any count.
      </p>
      {!bins ? (
        <p className={note?.bad ? "err" : "hint"} role={note?.bad ? "alert" : "status"}>
          {note?.text ?? "Loading your bins…"}
        </p>
      ) : here.length === 0 ? (
        <p className="empty">This location has no bins on the shelf map yet. Add them in Shop layout, print their labels, then come back.</p>
      ) : (
        <>
          {locations.length > 1 && (
            <label className="ds-field" htmlFor="pa-loc">
              Location
              <select
                id="pa-loc"
                value={loc}
                onChange={(e) => {
                  setLoc(e.target.value);
                  setBinId(null);
                  setPick([]);
                }}
              >
                {locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="dc-next" role="status">
            <p>
              {bin ? (
                <>
                  Filling bin <b className="mono">{bin.code}</b> <span className="hint">· {bin.line} · {bin.parts.length} part{bin.parts.length === 1 ? "" : "s"} so far</span>
                </>
              ) : (
                "No bin picked yet."
              )}
            </p>
          </div>
          <form onSubmit={enter} className="dc-scan">
            <label htmlFor="pa-code">
              {bin ? "Scan or type a part, or the next bin" : "Scan or type a bin's code"}
              <input id="pa-code" ref={box} autoComplete="off" autoCapitalize="characters" enterKeyHint="go" disabled={busy} value={code} onChange={(e) => setCode(e.target.value)} />
            </label>
            {canScan && !live && (
              <button type="button" className="btn ghost" onClick={() => setLive(true)}>
                Scan with camera
              </button>
            )}
          </form>
          {live && <LiveScan onCode={(c) => void resolve(c)} onClose={() => setLive(false)} />}
          {note && (
            <p className={note.bad ? "err" : "po-saved"} role={note.bad ? "alert" : "status"}>
              {note.text}
            </p>
          )}
          {pick.length > 0 && bin && (
            <ul className="home-list pa-pick">
              {pick.map((id) => (
                <li key={id}>
                  <span>
                    {partName(id)}
                    {binOf(bins, id) && <span className="hint"> · in {binOf(bins, id)?.code} now</span>}
                  </span>
                  <button type="button" className="btn ghost" disabled={busy} onClick={() => void put(id, bin)}>
                    Put in {bin.code}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {bin && bin.parts.length > 0 && (
            <p className="hint">
              In {bin.code} now: {bin.parts.map((p) => p.part_number || p.name).join(", ")}.
            </p>
          )}
          {loose > 0 && (
            <p className="hint">
              {loose} part{loose === 1 ? "" : "s"} on this shelf {loose === 1 ? "has" : "have"} no bin yet.
            </p>
          )}
          {log.length > 1 && (
            <details className="dc-all">
              <summary>What you&apos;ve put away this time ({log.length})</summary>
              <ul>
                {log.map((l, i) => (
                  <li key={i}>{l}</li>
                ))}
              </ul>
            </details>
          )}
          <details className="dc-all" open={!bin}>
            <summary>Tap a bin instead ({here.length})</summary>
            <ul className="home-list">
              {here.map((b) => (
                <li key={b.id}>
                  <span>
                    <b className="mono">{b.code}</b> <span className="hint">· {b.line} · {b.parts.length} part{b.parts.length === 1 ? "" : "s"}</span>
                  </span>
                  <button type="button" className="btn ghost" aria-label={`Fill bin ${b.code}`} aria-pressed={b.id === binId} onClick={() => resolve(b.code)}>
                    {b.id === binId ? "Filling" : "Fill"}
                  </button>
                </li>
              ))}
            </ul>
          </details>
        </>
      )}
    </section>
  );
}
