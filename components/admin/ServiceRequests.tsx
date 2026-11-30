"use client";
// Back office: the service requests people sent to dealers' shops. Backroad
// Iron's own staff see who asked, which shop they picked and what the shop
// did, so a person whose shop passed on them can be pointed to another one.
// Answering a request is the shop's job, on its own Service tab.
import { useState } from "react";
import type { AdminData } from "@/lib/admin-types";
import { URGENCY_SHORT, VIA_WORDS, milesText, requestMachine, requestNumber } from "@/lib/service-requests";

type View = "new" | "passed" | "started";
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "");

export default function ServiceRequests({ data }: { data: AdminData }) {
  const [view, setView] = useState<View>("new");
  const all = data.service_requests.filter((r) => r.via !== "practice");
  const list = all.filter((r) => r.status === view);
  const views: Array<[View, string]> = [
    ["new", "Waiting on the shop"],
    ["passed", "Shop passed on it"],
    ["started", "Written up"],
  ];
  return (
    <section className="quotes">
      <div className="inv-head">
        <div>
          <p className="eyebrow">Back office</p>
          <h1>Service requests</h1>
        </div>
      </div>
      <p className="hint">People ask a shop for service on the store&apos;s Service page. The shop answers on its own Service tab. A request a shop passed on needs someone here to point the person to another shop.</p>
      <div className="chips" role="group" aria-label="Which requests">
        {views.map(([id, label]) => (
          <button key={id} type="button" className="chip" aria-pressed={view === id} onClick={() => setView(id)}>
            {label}
            <span className="n">{all.filter((r) => r.status === id).length}</span>
          </button>
        ))}
      </div>
      {list.length === 0 ? (
        <p className="empty">{view === "new" ? "No requests are waiting on a shop." : view === "passed" ? "No shop has passed on a request." : "No requests have been written up yet."}</p>
      ) : (
        <ul className="pos-list sv-list">
          {list.map((r) => (
            <li key={r.id} className="svr-card">
              <div className="svr-who">
                <strong>
                  {requestNumber(r.id)} · {r.name}
                </strong>
                <span>{[r.phone, r.email].filter(Boolean).join(" · ")}</span>
                <span>{[requestMachine(r) || "No machine written down", URGENCY_SHORT[r.urgency], r.can_move ? "" : "Can't be moved"].filter(Boolean).join(" · ")}</span>
                <span className="hint">{[`Picked ${r.dealer_name}${r.shop_name ? ` (${r.shop_name})` : ""}`, `ZIP code ${r.zip}`, milesText(r.miles), VIA_WORDS[r.via].replace("your own website", "the dealer's own website"), `Sent ${when(r.created_at)}`].filter(Boolean).join(" · ")}</span>
                {r.status === "passed" && (
                  <span className="sv-late">
                    {r.handled_by || "The shop"} passed on it {when(r.handled_at)}: {r.pass_why}
                  </span>
                )}
                {r.status === "started" && <span className="hint">{r.handled_by || "The shop"} wrote it up {when(r.handled_at)}</span>}
              </div>
              <p className="svr-problem">{r.problem}</p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
