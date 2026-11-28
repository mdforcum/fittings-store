"use client";
// Counting bin by bin: walk the shelves one bin at a time. Scan the bin's
// label (or tap the bin), type what's there for each part, save, and the page
// names the next bin. The old number isn't shown while counting, so each count
// is a fresh one. Big changes by a worker still wait for a manager.
import { useCallback, useEffect, useRef, useState } from "react";
import type { PortalData } from "@/app/api/dealer/route";
import {
  COUNT_DAY_CHOICES,
  agoText,
  countLines,
  countProgress,
  countedLately,
  findBin,
  isLoose,
  nextBin,
  outcomeText,
  type CountBin,
  type CountOutcome,
  type CountPart,
} from "@/lib/counting";
import { exactLookup, smartSearch, type LookupIndex, type LookupPart } from "@/lib/lookup";
import LiveScan from "./LiveScan";

type Reply = { ok: boolean; message?: string; result?: Record<string, unknown> };
type Call = (body: Record<string, unknown>) => Promise<Reply>;
type Done = { bin: CountBin; outcomes: CountOutcome[]; blank: number; holdOver: number };

const binName = (b: CountBin) => (isLoose(b.id) ? "Parts with no bin" : `Bin ${b.code}`);

export default function DealerCount({
  locations,
  manager,
  myName,
  parts,
  index,
  call,
  onSaved,
  onBack,
}: {
  locations: PortalData["locations"];
  manager: boolean;
  /** The signed-in person, for "counted today by …" before the page next loads. */
  myName: string;
  /** The catalog, for a part found in a bin that isn't on its list. */
  parts: LookupPart[];
  index: LookupIndex;
  call: Call;
  /** Counts were saved: the stock list and the page's own data are out of date. */
  onSaved: (stock: unknown, held: number) => void;
  onBack: () => void;
}) {
  const [bins, setBins] = useState<CountBin[] | null>(null);
  const [days, setDays] = useState(0);
  const [tracked, setTracked] = useState(true);
  const [loc, setLoc] = useState(locations[0]?.id ?? "");
  const [open, setOpen] = useState<CountBin | null>(null);
  const [extras, setExtras] = useState<CountPart[]>([]);
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [code, setCode] = useState("");
  const [live, setLive] = useState(false);
  const [canScan, setCanScan] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const [now, setNow] = useState(0);
  const scanBox = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    const r = await call({ action: "count.load" });
    if (r.ok && Array.isArray(r.result?.bins)) {
      setBins(r.result.bins as CountBin[]);
      setDays(Number(r.result.days ?? 0));
      setTracked(r.result.tracked !== false);
      setNow(Date.now());
    } else setNote({ text: r.message ?? "The bins could not be loaded. Try again.", bad: true });
  }, [call]);
  useEffect(() => {
    const t = setTimeout(() => {
      setCanScan(typeof navigator !== "undefined" && !!navigator.mediaDevices?.getUserMedia);
      void load();
    }, 0);
    return () => clearTimeout(t);
  }, [load]);

  const here = (bins ?? []).filter((b) => b.location_id === loc);
  const progress = countProgress(here, now, days);
  const next = bins ? nextBin(bins, loc, done?.bin.id ?? null, now, days) : null;
  const list: CountPart[] = open ? [...open.parts, ...extras] : [];

  function start(b: CountBin) {
    setOpen(b);
    setLoc(b.location_id);
    setExtras([]);
    setTyped({});
    setDone(null);
    setNote(null);
    setCode("");
    setLive(false);
    setTimeout(() => (document.querySelector(".dc-parts input") as HTMLInputElement | null)?.focus(), 80);
  }
  function leave() {
    setOpen(null);
    setExtras([]);
    setTyped({});
    setCode("");
    setLive(false);
  }
  const focusPart = (id: string) => setTimeout(() => document.getElementById(`dc-c-${id}`)?.focus(), 60);

  /** A scanned or typed code. On the bin list it opens a bin; inside a bin it jumps to a part. */
  function resolve(raw: string): boolean {
    const text = raw.trim();
    if (!text) return false;
    if (!open) {
      const b = findBin(bins ?? [], text);
      if (b) {
        start(b);
        return true;
      }
      setNote({ text: `No bin on your shelf map has the code ${text}. Check the label, or tap the bin in the list.`, bad: true });
      return false;
    }
    const other = findBin(bins ?? [], text);
    if (other) {
      setNote(other.id === open.id ? { text: `You're already counting ${binName(open)}.`, bad: false } : { text: `That's ${binName(other)}. Save or leave ${binName(open)} first.`, bad: true });
      return other.id === open.id;
    }
    const hit = exactLookup(text, parts, index);
    const ids = hit && hit.kind === "part" ? hit.ids : smartSearch(text, parts, index, undefined, 2).map((f) => f.id);
    if (ids.length !== 1) {
      setNote({ text: ids.length ? "More than one part matches that. Type more of the part number." : "No part matches that. Check the number.", bad: true });
      return false;
    }
    const id = ids[0];
    const p = parts.find((x) => x.id === id);
    if (!p) return false;
    if (!list.some((x) => x.id === id)) {
      setExtras((e) => [...e, { id: p.id, name: p.name, part_number: p.part_number }]);
      setNote({ text: `${p.name} isn't on the list for this bin. It's added below: type how many are here.`, bad: false });
    } else setNote(null);
    focusPart(id);
    return true;
  }
  function enter(e: React.FormEvent) {
    e.preventDefault();
    if (resolve(code)) setCode("");
    // A code that meant nothing stays in the box, selected, so the next scan types over it.
    else scanBox.current?.select();
  }

  async function save() {
    if (!open || busy) return;
    const plan = countLines(list, typed);
    if (plan.problem) return setNote({ text: plan.problem, bad: true });
    setBusy(true);
    const r = await call({ action: "stock.count", location_id: open.location_id, bin_id: open.id, lines: plan.lines });
    setBusy(false);
    if (!r.ok) return setNote({ text: r.message ?? "The counts didn't save. Try again.", bad: true });
    const outcomes = (r.result?.outcomes as CountOutcome[] | undefined) ?? [];
    const held = Number(r.result?.waiting ?? 0);
    onSaved(r.result?.stock, held);
    const at = new Date();
    setBins((all) => (all ?? []).map((b) => (b.id === open.id ? { ...b, last_at: at.toISOString(), last_by: myName } : b)));
    setNow(at.getTime());
    setDone({ bin: open, outcomes, blank: plan.blank, holdOver: Number(r.result?.hold_over ?? 0) });
    setNote(null);
    leave();
  }

  async function saveDays(v: number) {
    const was = days;
    setDays(v);
    const r = await call({ action: "count.days.save", days: v });
    if (!r.ok) {
      setDays(was);
      setNote({ text: r.message ?? "That didn't save. Try again.", bad: true });
    } else setNote({ text: `Every bin is now due once every ${v} days.`, bad: false });
  }

  if (!bins)
    return (
      <section className="ds dc">
        <h2>Count bin by bin</h2>
        <p className={note?.bad ? "err" : "hint"} role={note?.bad ? "alert" : "status"}>
          {note?.text ?? "Loading your bins…"}
        </p>
        <button type="button" className="btn ghost" onClick={onBack}>
          Back to my stock
        </button>
      </section>
    );

  // ---- Inside one bin.
  if (open) {
    const plan = countLines(list, typed);
    const entered = plan.problem ? 0 : plan.lines.length;
    return (
      <section className="ds dc" aria-labelledby="dc-bin">
        <p className="eyebrow">Counting</p>
        <h2 id="dc-bin">{binName(open)}</h2>
        {!isLoose(open.id) && <p className="sub">{open.line}</p>}
        <p className="hint">
          Count what is really here and type it for each part. The old number isn&apos;t shown, so your count is a fresh one. Leave a box blank to skip that
          part; type 0 if there are none.
        </p>
        <form onSubmit={enter} className="dc-scan">
          <label htmlFor="dc-code">
            Scan a part to jump to its box
            <input id="dc-code" ref={scanBox} autoComplete="off" autoCapitalize="characters" enterKeyHint="go" value={code} onChange={(e) => setCode(e.target.value)} />
          </label>
          {canScan && !live && (
            <button type="button" className="btn ghost" onClick={() => setLive(true)}>
              Scan with camera
            </button>
          )}
        </form>
        {live && (
          <LiveScan
            onCode={(c) => {
              if (resolve(c)) setLive(false);
            }}
            onClose={() => setLive(false)}
          />
        )}
        {note && (
          <p className={note.bad ? "err" : "po-saved"} role={note.bad ? "alert" : "status"}>
            {note.text}
          </p>
        )}
        {list.length === 0 ? (
          <p className="empty">No part is kept in this bin on your shelf map. If it is empty, save it as counted. If something is here, scan it above.</p>
        ) : (
          <ul className="dc-parts">
            {list.map((p, i) => (
              <li key={p.id}>
                <label htmlFor={`dc-c-${p.id}`}>
                  <span>
                    {p.part_number && <span className="mono">{p.part_number} </span>}
                    {p.name}
                    {i >= open.parts.length && <span className="hint"> · not on this bin&apos;s list</span>}
                  </span>
                  <input
                    id={`dc-c-${p.id}`}
                    inputMode="numeric"
                    pattern="[0-9]*"
                    autoComplete="off"
                    enterKeyHint={i === list.length - 1 ? "done" : "next"}
                    aria-label={`Count of ${p.name}`}
                    value={typed[p.id] ?? ""}
                    onChange={(e) => setTyped({ ...typed, [p.id]: e.target.value.replace(/\D/g, "").slice(0, 6) })}
                    onKeyDown={(e) => {
                      if (e.key !== "Enter") return;
                      e.preventDefault();
                      const nextPart = list[i + 1];
                      if (nextPart) document.getElementById(`dc-c-${nextPart.id}`)?.focus();
                      else document.getElementById("dc-save")?.focus();
                    }}
                  />
                </label>
              </li>
            ))}
          </ul>
        )}
        {extras.length > 0 && <p className="hint">A part added here keeps its own bin on the shelf map. To move it for good, change its bin in Shop layout.</p>}
        <div className="inline">
          <button id="dc-save" type="button" className="btn" disabled={busy} onClick={() => void save()}>
            {busy ? "Saving…" : list.length === 0 ? "Save as counted: empty" : `Save this bin (${entered} of ${list.length} counted)`}
          </button>
          <button type="button" className="btn ghost" disabled={busy} onClick={leave}>
            Leave without saving
          </button>
        </div>
      </section>
    );
  }

  // ---- The bin list.
  const changed = done?.outcomes.filter((o) => !o.held && o.from !== o.to) ?? [];
  const held = done?.outcomes.filter((o) => o.held) ?? [];
  return (
    <section className="ds dc" aria-labelledby="dc-title">
      <div className="home-row">
        <h2 id="dc-title">Count bin by bin</h2>
        <button type="button" className="btn ghost" onClick={onBack}>
          Back to my stock
        </button>
      </div>
      <p className="hint">
        Walk the shelves one bin at a time. Scan the bin&apos;s label or tap the bin, type what is there, and save. A count that changes a number by a lot
        waits for a manager, as it does on the Stock list.
      </p>
      {locations.length > 1 && (
        <label className="ds-field" htmlFor="dc-loc">
          Location
          <select
            id="dc-loc"
            value={loc}
            onChange={(e) => {
              setLoc(e.target.value);
              setDone(null);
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
      {done && (
        <div className="po-saved dc-done" role="status">
          <p>
            <b>{outcomeText(binName(done.bin), done.outcomes, done.blank)}</b>
          </p>
          {changed.length > 0 && (
            <ul>
              {changed.map((o) => (
                <li key={o.product_id}>
                  {o.name}: was {o.from}, now {o.to}
                </li>
              ))}
            </ul>
          )}
          {held.length > 0 && (
            <ul>
              {held.map((o) => (
                <li key={o.product_id}>
                  {o.name}: you counted {o.to}. It stays at {o.from} until a manager says yes, because the change is more than {done.holdOver}.
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {note && (
        <p className={note.bad ? "err" : "po-saved"} role={note.bad ? "alert" : "status"}>
          {note.text}
        </p>
      )}
      {here.length === 0 ? (
        <p className="empty">This location has no bins on the shelf map and no parts on the shelf yet. Add bins in Shop layout, then come back to count.</p>
      ) : (
        <>
          <p role="status" className="dc-progress">
            {tracked ? (
              <>
                <b>{progress.done}</b> of <b>{progress.total}</b> bin{progress.total === 1 ? "" : "s"} counted in the last {days} days.
              </>
            ) : (
              "Counts save, but which bins are done can't be kept yet. Email Backroad Iron about the activity record."
            )}
          </p>
          {next ? (
            <div className="dc-next">
              <p>
                {done ? "Next" : "Start with"}: <b className="mono">{isLoose(next.id) ? "Parts with no bin" : next.code}</b>
                {!isLoose(next.id) && <span className="hint"> · {next.line}</span>}
              </p>
              <button type="button" className="btn" onClick={() => start(next)}>
                Count {isLoose(next.id) ? "them" : `bin ${next.code}`}
              </button>
            </div>
          ) : (
            tracked && <p className="po-saved">Every bin here has been counted in the last {days} days. Nothing is due.</p>
          )}
          <form onSubmit={enter} className="dc-scan">
            <label htmlFor="dc-code">
              Or scan or type any bin&apos;s code
              <input id="dc-code" ref={scanBox} autoComplete="off" autoCapitalize="characters" enterKeyHint="go" value={code} onChange={(e) => setCode(e.target.value)} />
            </label>
            {canScan && !live && (
              <button type="button" className="btn ghost" onClick={() => setLive(true)}>
                Scan with camera
              </button>
            )}
          </form>
          {live && (
            <LiveScan
              onCode={(c) => {
                if (resolve(c)) setLive(false);
              }}
              onClose={() => setLive(false)}
            />
          )}
          {manager && tracked && (
            <label className="ds-field" htmlFor="dc-days">
              Count every bin once every
              <select id="dc-days" value={days} onChange={(e) => void saveDays(Number(e.target.value))}>
                {COUNT_DAY_CHOICES.map((d) => (
                  <option key={d} value={d}>
                    {d} days
                  </option>
                ))}
              </select>
            </label>
          )}
          <details className="dc-all">
            <summary>
              All bins here ({here.length})
            </summary>
            <ul className="home-list">
              {here.map((b) => {
                const ok = countedLately(b, now, days);
                return (
                  <li key={b.id}>
                    <span>
                      <b className="mono">{isLoose(b.id) ? "No bin" : b.code}</b> <span className="hint">· {b.line} · {b.parts.length} part{b.parts.length === 1 ? "" : "s"}</span>
                      <br />
                      <span className={ok ? "dc-ok" : "hint"}>
                        {b.last_at ? `Counted ${agoText(b.last_at, now)}${b.last_by ? ` by ${b.last_by}` : ""}${ok ? "" : ", due again"}` : tracked ? "Not counted yet" : ""}
                      </span>
                    </span>
                    <button type="button" className="btn ghost" onClick={() => start(b)} aria-label={`Count ${isLoose(b.id) ? "the parts with no bin" : `bin ${b.code}`}`}>
                      Count
                    </button>
                  </li>
                );
              })}
            </ul>
          </details>
        </>
      )}
    </section>
  );
}
