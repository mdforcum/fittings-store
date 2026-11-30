"use client";
// Equipment: the machines this dealer has for sale. Every unit stays in the
// dealer's own records; two switches on each one say where the public may see
// it. Rules are in lib/equipment.ts and supabase/add-equipment.sql.
import { useCallback, useEffect, useRef, useState } from "react";
import { photoUrl } from "@/lib/catalog";
import {
  CONDITIONS, CONDITION_WORDS, EQUIPMENT_NOT_SET_UP, MAX_PHOTOS, STATUS_WORDS, eventLine, hoursText, priceText, shownText, unitName,
  type Condition, type Unit, type UnitEvent,
} from "@/lib/equipment";
import type { EquipmentData } from "@/lib/equipment-server";
import { shrinkPhoto } from "@/lib/shrink";

type Reply = { ok: boolean; message?: string; result?: Record<string, unknown> };
type Call = (body: Record<string, unknown>) => Promise<Reply>;
type Draft = { stock_number: string; make: string; model: string; year: string; serial: string; hours: string; condition: Condition; description: string; location_id: string; price: string };
type Filter = "lot" | "sold" | "removed";
type Ask = "hold" | "sell" | "remove" | null;

const dayText = (day: string | null) => (day ? new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : "");
const whenText = (iso: string) => (iso ? new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }) : "");
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const draftOf = (u: Unit | null, firstLot: string): Draft => ({
  stock_number: u?.stock_number ?? "",
  make: u?.make ?? "",
  model: u?.model ?? "",
  year: u?.year ? String(u.year) : "",
  serial: u?.serial ?? "",
  hours: u?.hours != null ? String(u.hours) : "",
  condition: u?.condition ?? "used",
  description: u?.description ?? "",
  location_id: u ? (u.location_id ?? "") : firstLot,
  price: u?.price_cents != null ? String(u.price_cents / 100) : "",
});

export default function DealerEquipment({ manager, supportEmail, testShop = false, call }: { manager: boolean; supportEmail: string; testShop?: boolean; call: Call }) {
  const [eq, setEq] = useState<EquipmentData | null>(null);
  const [filter, setFilter] = useState<Filter>("lot");
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null);

  const take = useCallback((r: Record<string, unknown> | undefined) => {
    if (r?.equipment) setEq(r.equipment as EquipmentData);
  }, []);
  useEffect(() => {
    const t = setTimeout(async () => {
      const r = await call({ action: "equip.load" });
      if (r.ok && r.result) take(r.result);
      else setNote({ text: r.message ?? "Equipment could not be loaded. Try again.", bad: true });
    }, 0);
    return () => clearTimeout(t);
  }, [call, take]);

  if (!eq) return <p className={note?.bad ? "err" : "hint"}>{note?.text ?? "Loading equipment…"}</p>;
  if (!eq.ready) return <p className="empty">{EQUIPMENT_NOT_SET_UP.replace("Email Backroad Iron", `Email ${supportEmail}`)}</p>;

  const open = openId ? eq.units.find((u) => u.id === openId) : null;
  const groups: Record<Filter, Unit[]> = {
    lot: eq.units.filter((u) => u.status === "in_stock" || u.status === "on_hold"),
    sold: eq.units.filter((u) => u.status === "sold"),
    removed: eq.units.filter((u) => u.status === "removed"),
  };
  const firstLot = eq.locations.length === 1 ? eq.locations[0].id : "";

  return (
    <section className="dc pos eq" aria-labelledby="eq-title">
      <h2 id="eq-title">Equipment</h2>
      {note && (
        <p className={note.bad ? "err" : "po-saved"} role={note.bad ? "alert" : "status"}>
          {note.text}
        </p>
      )}
      {adding ? (
        <UnitForm
          unit={null}
          draft={draftOf(null, firstLot)}
          eq={eq}
          manager={manager}
          call={call}
          onCancel={() => setAdding(false)}
          onSaved={(r) => {
            take(r);
            setAdding(false);
            setOpenId(typeof r?.id === "string" ? r.id : null);
            setNote({ text: "Unit added. Add photos next, then choose where it shows.", bad: false });
          }}
        />
      ) : open ? (
        <UnitScreen
          key={open.id}
          unit={open}
          eq={eq}
          manager={manager}
          testShop={testShop}
          call={call}
          onData={take}
          say={(text, bad = false) => setNote({ text, bad })}
          onBack={() => {
            setOpenId(null);
            setNote(null);
          }}
        />
      ) : (
        <>
          <button type="button" className="btn pos-main" onClick={() => { setAdding(true); setNote(null); }}>
            Add a unit
          </button>
          <nav className="pos-nav" aria-label="Which units">
            {(
              [
                ["lot", `On the lot (${groups.lot.length})`],
                ["sold", `Sold (${groups.sold.length})`],
                ...(groups.removed.length ? ([["removed", `Removed (${groups.removed.length})`]] as Array<[Filter, string]>) : []),
              ] as Array<[Filter, string]>
            ).map(([k, label]) => (
              <button key={k} type="button" className="tab" aria-current={filter === k ? "page" : undefined} onClick={() => setFilter(k)}>
                {label}
              </button>
            ))}
          </nav>
          {groups[filter].length === 0 ? (
            <p className="empty">
              {filter === "lot" ? "No units on the lot yet. Add your first one. Nothing shows to the public until you turn it on for that unit." : filter === "sold" ? "No units marked sold yet." : "No removed units."}
            </p>
          ) : (
            <ul className="pos-list eq-list">
              {groups[filter].map((u) => (
                <li key={u.id} className="eq-card">
                  {u.photos[0] ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img className="eq-thumb" src={photoUrl(u.photos[0])} alt="" loading="lazy" />
                  ) : (
                    <span className="eq-thumb eq-nophoto">No photo yet</span>
                  )}
                  <div className="eq-what">
                    <strong>{unitName(u)}</strong>
                    <span className="hint">{[u.stock_number && `Stock no. ${u.stock_number}`, hoursText(u.hours), CONDITION_WORDS[u.condition]].filter(Boolean).join(" · ")}</span>
                    <span>
                      {u.status === "sold" ? `Sold ${dayText(u.sold_on)}${u.sold_price_cents != null ? ` for ${priceText(u.sold_price_cents)}` : ""}` : priceText(u.price_cents)}
                      {u.status === "on_hold" && <span className="eq-tag">On hold{u.held_for ? ` for ${u.held_for}` : ""}</span>}
                    </span>
                    <span className={!testShop && u.status !== "sold" && u.status !== "removed" && (u.show_dealer_site || u.show_backroad) ? "eq-shown on" : "eq-shown"}>{shownText(u, testShop)}</span>
                  </div>
                  <button type="button" className="btn" onClick={() => { setOpenId(u.id); setNote(null); }} aria-label={`Open ${unitName(u)}`}>
                    Open
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}

function UnitForm({ unit, draft, eq, manager, call, onCancel, onSaved }: { unit: Unit | null; draft: Draft; eq: EquipmentData; manager: boolean; call: Call; onCancel: () => void; onSaved: (r: Record<string, unknown> | undefined) => void }) {
  const [d, setD] = useState<Draft>(draft);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const set = (k: keyof Draft, v: string) => setD((x) => ({ ...x, [k]: v }));

  async function save() {
    setBusy(true);
    setProblem(null);
    const r = await call({ action: "equip.save", id: unit?.id ?? null, unit: d });
    setBusy(false);
    if (!r.ok) return setProblem(r.message ?? "That didn't save. Try again.");
    onSaved(r.result);
  }

  return (
    <fieldset className="pos-pay" disabled={busy}>
      <legend>{unit ? "Change this unit" : "Add a unit"}</legend>
      <label>
        Make (optional), like Case IH
        <input className="field" value={d.make} maxLength={80} onChange={(e) => set("make", e.target.value)} />
      </label>
      <label>
        Model
        <input className="field" value={d.model} maxLength={120} onChange={(e) => set("model", e.target.value)} />
      </label>
      <label>
        Year (optional)
        <input className="field" inputMode="numeric" value={d.year} maxLength={4} onChange={(e) => set("year", e.target.value)} />
      </label>
      <label>
        Serial number (optional)
        <input className="field" value={d.serial} maxLength={60} autoCapitalize="characters" onChange={(e) => set("serial", e.target.value)} />
        <span className="hint">For your records. It is never shown to the public.</span>
      </label>
      <label>
        Hours (optional)
        <input className="field" inputMode="decimal" value={d.hours} maxLength={10} onChange={(e) => set("hours", e.target.value)} />
      </label>
      <label>
        Condition
        <select className="field" value={d.condition} onChange={(e) => set("condition", e.target.value)}>
          {CONDITIONS.map((c) => (
            <option key={c} value={c}>
              {CONDITION_WORDS[c]}
            </option>
          ))}
        </select>
      </label>
      <label>
        Your stock number (optional)
        <input className="field" value={d.stock_number} maxLength={40} onChange={(e) => set("stock_number", e.target.value)} />
      </label>
      {eq.locations.length > 1 && (
        <label>
          Which lot it is on (optional)
          <select className="field" value={d.location_id} onChange={(e) => set("location_id", e.target.value)}>
            <option value="">Not said</option>
            {eq.locations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {manager ? (
        <label>
          Asking price in dollars (optional)
          <input className="field" inputMode="decimal" value={d.price} maxLength={12} onChange={(e) => set("price", e.target.value)} />
          <span className="hint">Leave it blank to show &ldquo;Call for price&rdquo;.</span>
        </label>
      ) : (
        <p className="hint">A manager sets the asking price{unit ? `. It is ${priceText(unit.price_cents).toLowerCase() === "call for price" ? "call for price" : priceText(unit.price_cents)} now.` : " after you add the unit."}</p>
      )}
      <label>
        Description (optional)
        <textarea className="field" value={d.description} maxLength={4000} rows={4} onChange={(e) => set("description", e.target.value)} />
        <span className="hint">What a buyer would ask: tires, recent work, what it comes with. The public sees this once the unit is shown.</span>
      </label>
      {problem && (
        <p className="err" role="alert">
          {problem}
        </p>
      )}
      <button type="button" className="btn pos-main" onClick={() => void save()}>
        {busy ? "Saving…" : unit ? "Save changes" : "Add this unit"}
      </button>
      <button type="button" className="btn ghost" onClick={onCancel}>
        Cancel
      </button>
    </fieldset>
  );
}

function UnitScreen({ unit, eq, manager, testShop, call, onData, say, onBack }: { unit: Unit; eq: EquipmentData; manager: boolean; testShop: boolean; call: Call; onData: (r: Record<string, unknown> | undefined) => void; say: (text: string, bad?: boolean) => void; onBack: () => void }) {
  const [editing, setEditing] = useState(false);
  const [ask, setAsk] = useState<Ask>(null);
  const [busy, setBusy] = useState(false);
  const [heldFor, setHeldFor] = useState("");
  const [why, setWhy] = useState("");
  const [sale, setSale] = useState({ customer_id: "", price: unit.price_cents != null ? String(unit.price_cents / 100) : "", sold_on: today() });
  const [events, setEvents] = useState<UnitEvent[] | null>(null);
  const [uploading, setUploading] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const onLot = unit.status === "in_stock" || unit.status === "on_hold";
  const buyer = unit.sold_to ? eq.customers.find((c) => c.id === unit.sold_to) : null;
  const lot = unit.location_id ? eq.locations.find((l) => l.id === unit.location_id)?.name : "";

  async function send(body: Record<string, unknown>, done: string) {
    setBusy(true);
    const r = await call({ ...body, id: unit.id });
    setBusy(false);
    if (!r.ok) return say(r.message ?? "That didn't save. Try again.", true);
    onData(r.result);
    setAsk(null);
    setEvents(null);
    say(done);
  }

  async function addPhotos(files: FileList | null) {
    if (!files?.length) return;
    const room = MAX_PHOTOS - unit.photos.length;
    const list = [...files].slice(0, Math.max(0, room));
    if (!list.length) return say(`A unit can have ${MAX_PHOTOS} photos. Remove one to add another.`, true);
    let added = 0;
    let problem = "";
    for (const [i, f] of list.entries()) {
      setUploading(`Adding photo ${i + 1} of ${list.length}…`);
      try {
        const blob = await shrinkPhoto(f);
        const r = await fetch(`/api/dealer/equipment-photo?id=${encodeURIComponent(unit.id)}`, { method: "POST", headers: { "Content-Type": blob.type || "application/octet-stream" }, body: blob });
        const reply = (await r.json()) as Reply;
        if (!reply.ok) {
          problem = reply.message ?? "A photo could not be saved.";
          break;
        }
        onData(reply.result);
        added++;
      } catch {
        problem = "No connection. Try again.";
        break;
      }
    }
    setUploading(null);
    if (picker.current) picker.current.value = "";
    setEvents(null);
    const skipped = files.length - list.length;
    if (problem) say(`${added ? `${added} added. ` : ""}${problem}`, true);
    else say(`${added} ${added === 1 ? "photo" : "photos"} added.${skipped ? ` ${skipped} left out: a unit can have ${MAX_PHOTOS}.` : ""}`);
  }

  async function history() {
    const r = await call({ action: "equip.history", id: unit.id });
    if (r.ok && Array.isArray(r.result?.events)) setEvents(r.result.events as UnitEvent[]);
    else say(r.message ?? "The history could not be loaded. Try again.", true);
  }

  if (editing) {
    return (
      <UnitForm
        unit={unit}
        draft={draftOf(unit, "")}
        eq={eq}
        manager={manager}
        call={call}
        onCancel={() => setEditing(false)}
        onSaved={(r) => {
          onData(r);
          setEditing(false);
          setEvents(null);
          say("Saved.");
        }}
      />
    );
  }

  return (
    <div className="eq-unit">
      <button type="button" className="btn ghost" onClick={onBack}>
        Back to all equipment
      </button>
      <h3>{unitName(unit)}</h3>
      <p className="eq-status">
        <span className={`eq-tag ${unit.status}`}>{STATUS_WORDS[unit.status]}</span>
        {unit.status === "on_hold" && unit.held_for ? ` for ${unit.held_for}` : ""}
        {unit.status === "sold" ? ` ${dayText(unit.sold_on)}${buyer ? ` to ${buyer.name}` : ""}${unit.sold_price_cents != null ? ` for ${priceText(unit.sold_price_cents)}` : ""}` : ""}
        {unit.status === "removed" ? `: ${unit.removed_why}` : ""}
      </p>

      <dl className="eq-facts">
        <dt>Asking price</dt>
        <dd>{priceText(unit.price_cents)}</dd>
        {unit.hours != null && (
          <>
            <dt>Hours</dt>
            <dd>{hoursText(unit.hours)}</dd>
          </>
        )}
        <dt>Condition</dt>
        <dd>{CONDITION_WORDS[unit.condition]}</dd>
        {unit.serial && (
          <>
            <dt>Serial number</dt>
            <dd>{unit.serial}</dd>
          </>
        )}
        {unit.stock_number && (
          <>
            <dt>Stock number</dt>
            <dd>{unit.stock_number}</dd>
          </>
        )}
        {lot && (
          <>
            <dt>Lot</dt>
            <dd>{lot}</dd>
          </>
        )}
      </dl>
      {unit.description && <p className="eq-desc">{unit.description}</p>}
      {unit.status !== "sold" && (
        <button type="button" className="btn" disabled={busy} onClick={() => setEditing(true)}>
          Change the details
        </button>
      )}

      <h4>Photos ({unit.photos.length} of {MAX_PHOTOS})</h4>
      {unit.photos.length === 0 && <p className="hint">No photos yet. Units with photos get far more looks. The first photo is the main one.</p>}
      <ul className="eq-photos">
        {unit.photos.map((p, i) => (
          <li key={p}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={photoUrl(p)} alt={`Photo ${i + 1} of ${unitName(unit)}`} loading="lazy" />
            {unit.status !== "sold" && (
              <span className="eq-photo-acts">
                {i === 0 ? <span className="hint">Main photo</span> : (
                  <button type="button" className="btn ghost" disabled={busy} onClick={() => void send({ action: "equip.photo.first", path: p }, "That is the main photo now.")}>
                    Make main
                  </button>
                )}
                <button type="button" className="btn ghost" disabled={busy} onClick={() => void send({ action: "equip.photo.remove", path: p }, "Photo removed.")} aria-label={`Remove photo ${i + 1}`}>
                  Remove
                </button>
              </span>
            )}
          </li>
        ))}
      </ul>
      {unit.status !== "sold" && unit.photos.length < MAX_PHOTOS && (
        <label className="eq-add-photo">
          Add photos
          <input ref={picker} className="field" type="file" accept="image/*" multiple disabled={!!uploading} onChange={(e) => void addPhotos(e.target.files)} />
          <span className="hint">{uploading ?? "Where a photo was taken is removed before it is saved."}</span>
        </label>
      )}

      <h4>Where it shows</h4>
      {manager && onLot ? (
        <div className="eq-switches">
          <label className="pos-check">
            <input type="checkbox" checked={unit.show_dealer_site} disabled={busy} onChange={(e) => void send({ action: "equip.show", show_dealer_site: e.target.checked, show_backroad: unit.show_backroad }, e.target.checked ? "It now shows on your own site." : "It no longer shows on your own site.")} />
            Show on our own site
          </label>
          <label className="pos-check">
            <input type="checkbox" checked={unit.show_backroad} disabled={busy} onChange={(e) => void send({ action: "equip.show", show_dealer_site: unit.show_dealer_site, show_backroad: e.target.checked }, e.target.checked ? "It now shows on Backroad Iron." : "It no longer shows on Backroad Iron.")} />
            Show on Backroad Iron
          </label>
          <p className="hint">Pick either, both or neither. The public sees the photos, price, hours, condition, description and your town. Never the serial number.</p>
          {testShop && <p className="hint">This is a test shop, so its units are never shown to the public, whatever is ticked here.</p>}
        </div>
      ) : (
        <p className="hint">
          {shownText(unit, testShop)}.{onLot && !manager ? " A manager chooses where a unit shows." : ""}
        </p>
      )}

      {onLot && (
        <>
          <h4>What happens next</h4>
          {ask === null && (
            <div className="eq-acts">
              {unit.status === "in_stock" ? (
                <button type="button" className="btn" disabled={busy} onClick={() => setAsk("hold")}>
                  Put on hold
                </button>
              ) : (
                <button type="button" className="btn" disabled={busy} onClick={() => void send({ action: "equip.release" }, "It is off hold and back in stock.")}>
                  Take off hold
                </button>
              )}
              {manager && (
                <>
                  <button type="button" className="btn" disabled={busy} onClick={() => setAsk("sell")}>
                    Mark sold
                  </button>
                  <button type="button" className="btn ghost" disabled={busy} onClick={() => setAsk("remove")}>
                    Remove from equipment
                  </button>
                </>
              )}
            </div>
          )}
          {ask === "hold" && (
            <fieldset className="pos-pay" disabled={busy}>
              <legend>Put on hold</legend>
              <label>
                Who is it held for, and until when?
                <input className="field" value={heldFor} maxLength={120} onChange={(e) => setHeldFor(e.target.value)} />
              </label>
              <p className="hint">A unit on hold still shows where you have it shown, marked &ldquo;On hold&rdquo;. The public does not see who it is held for.</p>
              <button type="button" className="btn pos-main" onClick={() => void send({ action: "equip.hold", held_for: heldFor }, "It is on hold.")}>
                Put it on hold
              </button>
              <button type="button" className="btn ghost" onClick={() => setAsk(null)}>
                Cancel
              </button>
            </fieldset>
          )}
          {ask === "sell" && (
            <fieldset className="pos-pay" disabled={busy}>
              <legend>Mark sold</legend>
              <label>
                Who bought it (optional)
                <select className="field" value={sale.customer_id} onChange={(e) => setSale({ ...sale, customer_id: e.target.value })}>
                  <option value="">Not on our customer list</option>
                  {eq.customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                      {c.company ? ` (${c.company})` : ""}
                    </option>
                  ))}
                </select>
                <span className="hint">Pick a customer and the machine goes on their record. Add new customers on the Counter tab.</span>
              </label>
              <label>
                What it sold for, in dollars (optional)
                <input className="field" inputMode="decimal" value={sale.price} maxLength={12} onChange={(e) => setSale({ ...sale, price: e.target.value })} />
              </label>
              <label>
                The day it sold
                <input className="field" type="date" value={sale.sold_on} max={today()} onChange={(e) => setSale({ ...sale, sold_on: e.target.value })} />
              </label>
              <p className="hint">A sold unit stops showing to the public right away. This keeps the record only: it does not take a payment or make an invoice.</p>
              <button type="button" className="btn pos-main" onClick={() => void send({ action: "equip.sell", ...sale }, "Marked sold.")}>
                Mark it sold
              </button>
              <button type="button" className="btn ghost" onClick={() => setAsk(null)}>
                Cancel
              </button>
            </fieldset>
          )}
          {ask === "remove" && (
            <fieldset className="pos-pay" disabled={busy}>
              <legend>Remove from equipment</legend>
              <label>
                Why is it being removed?
                <input className="field" value={why} maxLength={200} onChange={(e) => setWhy(e.target.value)} />
                <span className="hint">Like traded to another dealer, scrapped, or entered twice. The unit is kept on the record and can be put back.</span>
              </label>
              <button type="button" className="btn pos-main" onClick={() => void send({ action: "equip.remove", why }, "Removed. It is kept on the record.")}>
                Remove it
              </button>
              <button type="button" className="btn ghost" onClick={() => setAsk(null)}>
                Cancel
              </button>
            </fieldset>
          )}
        </>
      )}
      {!onLot && manager && (
        <button type="button" className="btn" disabled={busy} onClick={() => void send({ action: unit.status === "sold" ? "equip.unsell" : "equip.restore" }, "It is back in stock.")}>
          {unit.status === "sold" ? "The sale fell through: put it back in stock" : "Put it back in stock"}
        </button>
      )}

      <h4>History</h4>
      {events === null ? (
        <button type="button" className="btn ghost" onClick={() => void history()}>
          Show this unit&apos;s history
        </button>
      ) : (
        <ul className="pos-list eq-history">
          {events.map((e) => (
            <li key={e.id}>
              {eventLine(e)}
              <span className="hint"> · {whenText(e.created_at)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
