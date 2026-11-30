"use client";
// The shop's side of service requests (supabase/add-service-requests.sql):
// the requests people sent this shop, and the switches that say whether it
// takes them. A request is written up as an estimate, which puts the person
// in the shop's own customers, or a manager passes on it with a reason.
import { useState } from "react";
import { URGENCY_SHORT, VIA_WORDS, milesText, requestMachine, requestNumber, type ShopListing } from "@/lib/service-requests";
import type { ServiceData } from "@/lib/service-server";

type Reply = { ok: boolean; message?: string; result?: Record<string, unknown> };
type Call = (body: Record<string, unknown>) => Promise<Reply>;
type Say = (text: string, bad?: boolean) => void;
type Take = (r: Record<string, unknown> | undefined) => void;

const whenText = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "");

export function Requests({ svc, manager, test, call, onData, say, onOpenJob }: { svc: ServiceData; manager: boolean; test: boolean; call: Call; onData: Take; say: Say; onOpenJob: (id: number) => void }) {
  const [busy, setBusy] = useState(false);
  const [panel, setPanel] = useState<{ id: number; kind: "start" | "pass" } | null>(null);
  const [customerId, setCustomerId] = useState("");
  const [why, setWhy] = useState("");
  const waiting = svc.requests.list.filter((r) => r.status === "new");
  const answered = svc.requests.list.filter((r) => r.status !== "new");
  const shopName = (id: string) => (svc.locations.length > 1 ? (svc.locations.find((l) => l.id === id)?.name ?? "") : "");
  const taking = svc.requests.shops.some((s) => s.on_backroad || s.on_dealer_site);

  async function run(body: Record<string, unknown>, done: string) {
    setBusy(true);
    const r = await call(body);
    setBusy(false);
    if (!r.ok) return say(r.message ?? "That didn't save. Try again.", true);
    setPanel(null);
    onData(r.result);
    say(done);
  }

  return (
    <>
      {waiting.length === 0 ? (
        <p className="empty">
          {taking ? "No requests are waiting. When someone asks this shop for service, it shows up here." : manager ? "This shop isn't taking service requests yet. Switch them on under Service settings." : "This shop isn't taking service requests yet. A manager switches them on under Service settings."}
        </p>
      ) : (
        <ul className="pos-list sv-list">
          {waiting.map((r) => {
            const number = requestNumber(r.id);
            const machine = requestMachine(r);
            const open = panel?.id === r.id ? panel.kind : null;
            return (
              <li key={r.id} className={`svr-card${r.urgency === "down" ? " down" : ""}`}>
                <div className="svr-who">
                  <strong>
                    {number} · {r.name}
                  </strong>
                  <span>{[r.phone, r.email].filter(Boolean).join(" · ")}</span>
                  <span>{machine || "No machine written down"}{r.machine_hours !== null ? ` · ${r.machine_hours} hours` : ""}</span>
                  <span className={r.urgency === "down" ? "sv-late" : "hint"}>
                    {[URGENCY_SHORT[r.urgency], r.can_move ? "Can bring it in" : "Can't be moved: needs someone to come out"].join(" · ")}
                  </span>
                  <span className="hint">{[`ZIP code ${r.zip}`, milesText(r.miles), shopName(r.location_id), VIA_WORDS[r.via], `Sent ${whenText(r.created_at)}`].filter(Boolean).join(" · ")}</span>
                </div>
                <p className="svr-problem">{r.problem}</p>
                {r.photo_urls.length > 0 && (
                  <ul className="svr-photos">
                    {r.photo_urls.map((u, i) => (
                      <li key={u}>
                        <a href={u} target="_blank" rel="noreferrer">
                          {/* eslint-disable-next-line @next/next/no-img-element -- a private photo behind a short-lived link */}
                          <img src={u} alt={`Photo ${i + 1} from ${r.name}`} loading="lazy" />
                        </a>
                      </li>
                    ))}
                  </ul>
                )}
                {open === "start" ? (
                  <fieldset className="pos-pay" disabled={busy}>
                    <legend>Write up {number} as an estimate</legend>
                    <label>
                      Customer
                      <select className="field" value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
                        <option value="">Add {r.name} as a new customer</option>
                        {svc.customers.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                            {c.company ? ` (${c.company})` : ""}
                            {c.id === r.match_customer_id ? ": same phone or email" : ""}
                          </option>
                        ))}
                      </select>
                    </label>
                    <p className="hint">The estimate starts with what they wrote. Call them, then add the labor and parts. Nothing is billed until the job is done.</p>
                    <div className="svr-acts">
                      <button type="button" className="btn pos-main" onClick={() => void run({ action: "service.request.start", id: r.id, customer_id: customerId || null }, "The request is written up as an estimate. Call the customer, then add the labor and parts.")}>
                        {busy ? "Saving…" : "Write up the estimate"}
                      </button>
                      <button type="button" className="btn ghost" onClick={() => setPanel(null)}>
                        Cancel
                      </button>
                    </div>
                  </fieldset>
                ) : open === "pass" ? (
                  <fieldset className="pos-pay" disabled={busy}>
                    <legend>Pass on {number}</legend>
                    <label>
                      Why is the shop passing on this one?
                      <input className="field" value={why} maxLength={200} onChange={(e) => setWhy(e.target.value)} />
                    </label>
                    <p className="hint">Backroad Iron sees the reason, so the person can be pointed to another shop. Let them know yourself if you can.</p>
                    <div className="svr-acts">
                      <button type="button" className="btn pos-main" onClick={() => void run({ action: "service.request.pass", id: r.id, why }, `${number} is passed on.`)}>
                        {busy ? "Saving…" : "Pass on this request"}
                      </button>
                      <button type="button" className="btn ghost" onClick={() => setPanel(null)}>
                        Cancel
                      </button>
                    </div>
                  </fieldset>
                ) : (
                  <div className="svr-acts">
                    <button
                      type="button"
                      className="btn"
                      aria-label={`Write up ${number} as an estimate`}
                      onClick={() => {
                        setCustomerId(r.match_customer_id ?? "");
                        setPanel({ id: r.id, kind: "start" });
                      }}
                    >
                      Write up an estimate
                    </button>
                    {manager && (
                      <button
                        type="button"
                        className="btn ghost"
                        aria-label={`Pass on ${number}`}
                        onClick={() => {
                          setWhy("");
                          setPanel({ id: r.id, kind: "pass" });
                        }}
                      >
                        Pass on it
                      </button>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {test && (
        <button type="button" className="btn ghost" disabled={busy} onClick={() => void run({ action: "service.request.practice" }, "A practice request is in.")}>
          Send this shop a practice request
        </button>
      )}
      {answered.length > 0 && (
        <>
          <h3>Answered in the last two months ({answered.length})</h3>
          <ul className="pos-list sv-list">
            {answered.map((r) => (
              <li key={r.id} className="sv-card">
                <div className="sv-what">
                  <strong>
                    {requestNumber(r.id)} · {r.name}
                  </strong>
                  <span>{requestMachine(r) || "No machine written down"}</span>
                  <span className="hint">
                    {r.status === "started" ? `Written up by ${r.handled_by || "someone"}` : `Passed on by ${r.handled_by || "someone"}: ${r.pass_why}`}
                    {r.handled_at ? ` · ${whenText(r.handled_at)}` : ""}
                  </span>
                </div>
                {r.status === "started" && r.order_id !== null && (
                  <button type="button" className="btn" onClick={() => onOpenJob(r.order_id as number)} aria-label={`Open the job from ${requestNumber(r.id)}`}>
                    Open the job
                  </button>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

/** A manager's switches: whether each shop takes requests, and what people are told about it. */
export function ListingSettings({ svc, call, onData, say }: { svc: ServiceData; call: Call; onData: Take; say: Say }) {
  if (!svc.requests.listing_ready) return null;
  return (
    <>
      {svc.requests.shops.map((s) => (
        <ShopSwitches key={s.location_id} listing={s} name={svc.locations.find((l) => l.id === s.location_id)?.name ?? "This shop"} many={svc.requests.shops.length > 1} asking={svc.requests.ready} call={call} onData={onData} say={say} />
      ))}
    </>
  );
}

/**
 * One shop's switches. asking: requests are taken through the site, so the
 * switches mean "take requests". Otherwise they only list the shop on the
 * Service page, where people call or email it themselves.
 */
function ShopSwitches({ listing, name, many, asking, call, onData, say }: { listing: ShopListing; name: string; many: boolean; asking: boolean; call: Call; onData: Take; say: Say }) {
  const [l, setL] = useState({ ...listing, truck_miles: listing.truck_miles !== null ? String(listing.truck_miles) : "" });
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    const r = await call({ action: "service.shops.save", location_id: listing.location_id, on_backroad: l.on_backroad, on_dealer_site: l.on_dealer_site, phone: l.phone, email: l.email, works_on: l.works_on, truck: l.truck, truck_miles: l.truck_miles });
    setBusy(false);
    if (!r.ok) return say(r.message ?? "That didn't save. Try again.", true);
    onData(r.result);
    const on = l.on_backroad || l.on_dealer_site;
    say(asking ? (on ? `${name} is taking service requests. They show up under Requests.` : `${name} is not taking service requests.`) : on ? `${name} is listed on the Service page.` : `${name} is not listed on the Service page.`);
  }
  return (
    <fieldset className="pos-pay svr-shop" disabled={busy}>
      <legend>
        {asking ? "Service requests" : "Service page listing"}
        {many ? `: ${name}` : ""}
      </legend>
      <p className="hint">
        {asking
          ? "People with a machine that needs work can ask this shop for service. They see the closest shops first and pick the one they want. Backroad Iron does not charge your shop for these requests."
          : "People looking for a repair shop see listed shops on the Service page, closest first: the shop's name, town, phone, email, what it works on and whether it has a service truck. They call or email you themselves. Backroad Iron does not charge your shop to be listed."}
      </p>
      <label className="pos-check">
        <input type="checkbox" checked={l.on_backroad} onChange={(e) => setL({ ...l, on_backroad: e.target.checked })} />
        {asking ? "Take requests from people on Backroad Iron" : "List this shop on Backroad Iron"}
      </label>
      <label className="pos-check">
        <input type="checkbox" checked={l.on_dealer_site} onChange={(e) => setL({ ...l, on_dealer_site: e.target.checked })} />
        {asking ? "Take requests from people on your own website" : "List this shop on your own website"}
      </label>
      <label>
        Phone for service (leave blank to use the shop&apos;s own number)
        <input className="field" type="tel" inputMode="tel" value={l.phone} maxLength={30} onChange={(e) => setL({ ...l, phone: e.target.value })} />
      </label>
      <label>
        Email for service
        <input className="field" type="email" inputMode="email" value={l.email} maxLength={120} onChange={(e) => setL({ ...l, email: e.target.value })} />
      </label>
      <label>
        What this shop works on, in a few words
        <input className="field" value={l.works_on} maxLength={300} onChange={(e) => setL({ ...l, works_on: e.target.value })} placeholder="Tractors, combines, diesel engines, hydraulics" />
      </label>
      <label className="pos-check">
        <input type="checkbox" checked={l.truck} onChange={(e) => setL({ ...l, truck: e.target.checked })} />
        This shop has a service truck that goes out to a machine
      </label>
      {l.truck && (
        <label>
          How many miles the truck will go (leave blank if it depends)
          <input className="field" inputMode="numeric" value={l.truck_miles} maxLength={3} onChange={(e) => setL({ ...l, truck_miles: e.target.value })} />
        </label>
      )}
      <button type="button" className="btn pos-main" onClick={() => void save()}>
        {busy ? "Saving…" : asking ? (many ? `Save for ${name}` : "Save service requests") : many ? `Save the listing for ${name}` : "Save the listing"}
      </button>
    </fieldset>
  );
}
