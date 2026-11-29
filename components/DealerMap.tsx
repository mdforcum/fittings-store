"use client";
// My shelf map: a dealer's own aisles, shelves and bins. A manager adds,
// renames, moves and removes spots; everyone else can look. Only this
// dealer's shops are ever shown or changed. Rules are in lib/shelf-map.ts.
import { useCallback, useEffect, useMemo, useState } from "react";
import type { PortalData } from "@/app/api/dealer/route";
import { LEVELS, descendants, findIt, nextLevel, normCode, spotName, treeRows, type Spot } from "@/lib/shelf";
import { RUN_MAX, TOP_LEVEL, codeRun, mapOf, type MapSpot } from "@/lib/shelf-map";

type Reply = { ok: boolean; message?: string; result?: Record<string, unknown> };
type Call = (body: Record<string, unknown>) => Promise<Reply>;
type View = { spots: MapSpot[]; counts: Record<string, number>; starts: Record<string, string>; can_change: boolean };
type Draft = { id: string | null; parent_id: string | null; level: string; code: string; label: string; count: string };

const readView = (r: Record<string, unknown> | undefined): View | null =>
  r && Array.isArray(r.spots)
    ? { spots: r.spots as MapSpot[], counts: (r.counts ?? {}) as Record<string, number>, starts: (r.starts ?? {}) as Record<string, string>, can_change: r.can_change === true }
    : null;

export default function DealerMap({ locations, call, onBack }: { locations: PortalData["locations"]; call: Call; onBack: () => void }) {
  const [view, setView] = useState<View | null>(null);
  const [loc, setLoc] = useState(locations[0]?.id ?? "");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [start, setStart] = useState<{ code: string; label: string } | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null);

  const load = useCallback(async () => {
    const r = await call({ action: "map.load" });
    const v = readView(r.result);
    if (r.ok && v) setView(v);
    else setNote({ text: r.message ?? "The shelf map could not be loaded. Try again.", bad: true });
  }, [call]);
  useEffect(() => {
    const t = setTimeout(() => void load(), 0);
    return () => clearTimeout(t);
  }, [load]);

  const spots = useMemo(() => view?.spots ?? [], [view]);
  const rows = useMemo(() => treeRows(spots).filter((r) => mapOf(spots, r.spot.id) === loc), [spots, loc]);
  const top = rows[0]?.spot ?? null;
  const locName = locations.find((l) => l.id === loc)?.name ?? "this shop";
  const can = !!view?.can_change;

  async function send(body: Record<string, unknown>, done: (r: Reply) => string) {
    setBusy(true);
    const r = await call(body);
    setBusy(false);
    const v = readView(r.result);
    if (v) setView(v);
    if (!r.ok) return setNote({ text: r.message ?? "That didn't save. Try again.", bad: true });
    setDraft(null);
    setStart(null);
    setRemoving(null);
    setNote({ text: done(r), bad: false });
  }

  function save() {
    if (!draft) return;
    const count = draft.id ? 1 : Math.trunc(Number(draft.count)) || 1;
    void send({ action: "map.save", id: draft.id, parent_id: draft.parent_id, level: draft.level, code: draft.code, label: draft.label, count }, (r) => {
      const codes = Array.isArray(r.result?.codes) ? (r.result.codes as string[]) : [];
      if (draft.id) return `Saved${codes[0] ? ` as ${codes[0]}` : ""}. Print a new label if the code changed.`;
      return codes.length > 1 ? `Added ${codes.length} spots: ${codes[0]} to ${codes[codes.length - 1]}. Print labels for them.` : `Added ${codes[0] ?? "the spot"}. Print a label for it.`;
    });
  }

  if (!view) return <p className={note?.bad ? "err" : "hint"}>{note?.text ?? "Loading your shelf map…"}</p>;

  // What the spot being added or changed will read as on a label.
  const preview = draft
    ? findIt([...spots.filter((s) => s.id !== draft.id), { id: draft.id ?? "new", parent_id: draft.parent_id, level: draft.level, code: normCode(draft.code) ?? (draft.code || "?"), label: draft.label, sort: 0 }], draft.id ?? "new")
    : null;
  const many = draft && !draft.id ? Math.trunc(Number(draft.count)) || 1 : 1;
  const run = draft && many > 1 ? codeRun(normCode(draft.code) ?? "", Math.min(many, RUN_MAX)) : null;
  // A spot can move anywhere on this shop's map except inside itself.
  const homes = draft?.id && draft.parent_id ? rows.filter((r) => r.spot.id !== draft.id && !descendants(spots as Spot[], draft.id as string).has(r.spot.id)) : [];

  return (
    <section className="dc dm" aria-labelledby="dm-title">
      <div className="home-row">
        <h2 id="dm-title">My shelf map</h2>
        <button type="button" className="btn ghost" onClick={onBack}>
          Back to my stock
        </button>
      </div>
      <p className="hint">
        {can
          ? "Add, rename, move or remove the aisles, shelves and bins in your shop. A part stays in its bin until you move it."
          : "This is how your shop's aisles, shelves and bins are set up. A manager can change it."}
      </p>

      {locations.length > 1 && (
        <label className="dm-shop">
          Shop
          <select
            className="field"
            value={loc}
            onChange={(e) => {
              setLoc(e.target.value);
              setDraft(null);
              setStart(null);
              setRemoving(null);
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

      {note && (
        <p className={note.bad ? "err" : "po-saved"} role={note.bad ? "alert" : "status"}>
          {note.text}
        </p>
      )}

      {!top && !can && <p className="empty">{locName} has no shelf map yet. Ask a manager to start one.</p>}
      {!top && can && !start && (
        <div className="panel">
          <p>{locName} has no shelf map yet.</p>
          <button type="button" className="btn" onClick={() => setStart({ code: view.starts[loc] ?? "", label: locName })}>
            Start my shelf map
          </button>
        </div>
      )}
      {!top && can && start && (
        <form
          className="panel"
          onSubmit={(e) => {
            e.preventDefault();
            void send({ action: "map.save", location_id: loc, level: TOP_LEVEL, code: start.code, label: start.label, count: 1 }, () => "Your shelf map is started. Now add what is inside: an aisle, a shelf or a bin.");
          }}
        >
          <h3>Start the shelf map for {locName}</h3>
          <label htmlFor="dm-top-code">Short code for this shop (1 to 6 letters or digits)</label>
          <input id="dm-top-code" className="field" value={start.code} maxLength={6} autoCapitalize="characters" onChange={(e) => setStart({ ...start, code: e.target.value })} />
          <p className="hint">This goes at the front of every bin code and label in this shop, like {normCode(start.code) ?? "SHOP"}-A-3.</p>
          <label htmlFor="dm-top-name">Name of the shop on labels</label>
          <input id="dm-top-name" className="field" value={start.label} maxLength={60} onChange={(e) => setStart({ ...start, label: e.target.value })} />
          <div className="inline">
            <button type="submit" className="btn" disabled={busy}>
              Start my shelf map
            </button>
            <button type="button" className="btn ghost" onClick={() => setStart(null)}>
              Cancel
            </button>
          </div>
        </form>
      )}

      {draft && (
        <form
          className="panel"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <h3>{draft.id ? "Change this spot" : draft.parent_id ? `Add inside ${spotName(spots.find((s) => s.id === draft.parent_id) ?? { id: "", parent_id: null, level: "", code: "", label: "", sort: 0 })}` : "New spot"}</h3>
          <label htmlFor="dm-level">What it is</label>
          <input id="dm-level" className="field" list="dm-levels" value={draft.level} maxLength={24} onChange={(e) => setDraft({ ...draft, level: e.target.value })} />
          <datalist id="dm-levels">
            {LEVELS.map((l) => (
              <option key={l} value={l} />
            ))}
          </datalist>
          <label htmlFor="dm-code">Code (1 to 6 letters or digits)</label>
          <input id="dm-code" className="field" value={draft.code} maxLength={6} autoCapitalize="characters" onChange={(e) => setDraft({ ...draft, code: e.target.value })} />
          {many <= 1 && (
            <>
              <label htmlFor="dm-label">Name in plain words (optional)</label>
              <input id="dm-label" className="field" value={draft.label} maxLength={60} placeholder={`${draft.level || "Bin"} ${draft.code || ""}`.trim()} onChange={(e) => setDraft({ ...draft, label: e.target.value })} />
            </>
          )}
          {!draft.id && (
            <>
              <label htmlFor="dm-count">How many to add (1 to {RUN_MAX})</label>
              <input id="dm-count" className="field" inputMode="numeric" value={draft.count} maxLength={2} onChange={(e) => setDraft({ ...draft, count: e.target.value.replace(/\D/g, "") })} />
              <p className="hint">
                {many > 1
                  ? run
                    ? `This adds ${run.length}: ${run[0]} to ${run[run.length - 1]}.`
                    : "To add more than one, end the code with a number, like 1 or B01."
                  : "To add a row of bins at once, type how many. The codes count up: 1, 2, 3."}
              </p>
            </>
          )}
          {draft.id && draft.parent_id && homes.length > 0 && (
            <>
              <label htmlFor="dm-home">Sits inside</label>
              <select id="dm-home" className="field" value={draft.parent_id} onChange={(e) => setDraft({ ...draft, parent_id: e.target.value })}>
                {homes.map((r) => (
                  <option key={r.spot.id} value={r.spot.id}>
                    {r.code} · {r.line}
                  </option>
                ))}
              </select>
            </>
          )}
          {preview && many <= 1 && (
            <p className="hint">
              Shows as: {preview.line} · Code {preview.code}
            </p>
          )}
          <div className="inline">
            <button type="submit" className="btn" disabled={busy}>
              Save
            </button>
            <button type="button" className="btn ghost" onClick={() => setDraft(null)}>
              Cancel
            </button>
          </div>
        </form>
      )}

      {top && (
        <ul className="hs-list dm-tree">
          {rows.map((r) => {
            const n = view.counts[r.spot.id] ?? 0;
            return (
              <li key={r.spot.id} className="hs-item" style={{ marginLeft: `${Math.min(r.depth, 5) * 12}px` }}>
                <div className="hs-head">
                  <strong>
                    {spotName(r.spot)} <span className="mono">{r.code}</span>
                  </strong>
                  <span className="hint">
                    {r.spot.level}
                    {n ? ` · ${n} part${n === 1 ? "" : "s"}` : ""}
                  </span>
                </div>
                {can && removing !== r.spot.id && (
                  <div className="inline">
                    <button type="button" className="btn ghost" onClick={() => setDraft({ id: null, parent_id: r.spot.id, level: nextLevel(r.spot), code: "", label: "", count: "1" })}>
                      Add inside
                    </button>
                    <button type="button" className="btn ghost" onClick={() => setDraft({ id: r.spot.id, parent_id: r.spot.parent_id, level: r.spot.level, code: r.spot.code, label: r.spot.label, count: "1" })}>
                      Change
                    </button>
                    <button type="button" className="btn ghost" onClick={() => setRemoving(r.spot.id)}>
                      Remove
                    </button>
                  </div>
                )}
                {can && removing === r.spot.id && (
                  <div className="inline">
                    <span>Remove {r.code} for good?</span>
                    <button type="button" className="btn" disabled={busy} onClick={() => void send({ action: "map.remove", id: r.spot.id }, () => `Removed ${r.code}.`)}>
                      Yes, remove it
                    </button>
                    <button type="button" className="btn ghost" onClick={() => setRemoving(null)}>
                      Keep it
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {top && (
        <p>
          <a className="btn ghost" href="/dealer/labels" target="_blank" rel="noopener">
            Print bin labels
          </a>
        </p>
      )}
    </section>
  );
}
