"use client";
// A job on paper. Two copies:
//
//   customer  an estimate (before the work) or a work order (during it): the
//             machine, what is wrong, the work and parts with prices, what it
//             comes to so far, a place to sign, and the shop's own words.
//   tech      the same job for the bench: no prices, the shop's own note, the
//             parts as a checklist, and room to write what was found and done.
//
// Nothing is billed from this paper; the bill is the invoice made when the
// job is billed. It prints on its own, the way a receipt does.
import { money } from "@/lib/pos";
import { APPROVAL_WORDS, STATUS_WORDS, machineName, paperTotals, workOrderNumber } from "@/lib/service";
import type { OrderDetail, ServiceData } from "@/lib/service-server";

export type PaperCopy = "customer" | "tech";

const dayText = (day: string | null) => (day ? new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : "");

export default function ServicePaper({ d, svc, dealerName, copy, onBack }: { d: OrderDetail; svc: ServiceData; dealerName: string; copy: PaperCopy; onBack: () => void }) {
  const { order: o, customer } = d;
  const shop = svc.locations.find((l) => l.id === o.location_id);
  const number = workOrderNumber(shop?.code ?? "", o.id);
  const lines = d.lines.filter((l) => !l.removed);
  const estimate = o.status === "estimate";
  const title = copy === "tech" ? "Work order" : estimate ? "Estimate" : "Work order";
  const sum = paperTotals(d.lines, estimate, { on: svc.tax_default_on, rate: shop?.rate ?? null, exempt: customer?.tax_exempt === true });
  const parts = lines.filter((l) => l.kind === "part");
  const labor = lines.filter((l) => l.kind === "labor");
  const machine = machineName(o);
  // The tech gets a phone number to call; the customer's own copy also carries their email and address.
  const reach = o.kind === "shop" ? "" : [customer?.phone, copy === "customer" ? customer?.email : "", copy === "customer" ? customer?.address : ""].filter(Boolean).join(" · ");

  return (
    <div className="pos-step">
      <article className="rc sp" aria-label={`${title} ${number}${copy === "tech" ? ", tech's copy" : ""}`}>
        <header>
          <strong>{dealerName}</strong>
          {shop && <span>{[svc.locations.length > 1 ? shop.name : "", shop.street, shop.town].filter(Boolean).join(" · ")}</span>}
          {shop?.phone && <span>{shop.phone}</span>}
          <span className="sp-title">
            {title} {number}
            {copy === "tech" ? " · tech's copy" : ""}
          </span>
          <span>
            Printed {dayText(svc.today)}
            {copy === "tech" ? ` · ${STATUS_WORDS[o.status]}${o.status === "waiting" && o.waiting_on ? `: ${o.waiting_on}` : ""}` : ""}
          </span>
        </header>
        <dl className="rc-job">
          <div>
            <dt>{o.kind === "shop" ? "Job" : "Customer"}</dt>
            <dd>
              {o.kind === "shop" ? "One of our own units" : [customer?.name || o.customer_name, customer?.company].filter(Boolean).join(" · ")}
              {reach ? `\n${reach}` : ""}
            </dd>
          </div>
          <div>
            <dt>Machine</dt>
            <dd>
              {machine || "None written down"}
              {o.machine_serial ? ` · serial ${o.machine_serial}` : ""}
              {o.hours_in !== null ? ` · ${o.hours_in.toLocaleString("en-US")} hours` : ""}
            </dd>
          </div>
          {(o.promised_on || (copy === "tech" && o.assigned_name)) && (
            <div>
              <dt>{copy === "tech" ? "Tech and promised day" : "Promised"}</dt>
              <dd>{[copy === "tech" ? o.assigned_name || "No tech yet" : "", o.promised_on ? dayText(o.promised_on) : copy === "tech" ? "No day promised" : ""].filter(Boolean).join(" · ")}</dd>
            </div>
          )}
          <div>
            <dt>What is wrong</dt>
            <dd>{o.complaint}</dd>
          </div>
          {copy === "tech" ? (
            <>
              <div>
                <dt>What was found</dt>
                <dd>{o.cause || <span className="sp-write" aria-label="Room to write what was found" />}</dd>
              </div>
              <div>
                <dt>What was done</dt>
                <dd>{o.correction || <span className="sp-write" aria-label="Room to write what was done" />}</dd>
              </div>
              {o.note && (
                <div>
                  <dt>Shop note (not for the customer)</dt>
                  <dd>{o.note}</dd>
                </div>
              )}
            </>
          ) : (
            <>
              {o.cause && (
                <div>
                  <dt>What was found</dt>
                  <dd>{o.cause}</dd>
                </div>
              )}
              {o.correction && (
                <div>
                  <dt>What was done</dt>
                  <dd>{o.correction}</dd>
                </div>
              )}
            </>
          )}
        </dl>

        {copy === "tech" ? (
          <>
            <h4>Parts</h4>
            {parts.length === 0 ? (
              <p>No parts on the job yet.</p>
            ) : (
              <ul className="sp-checks">
                {parts.map((l) => (
                  <li key={l.id}>
                    <span className="sp-box" aria-hidden="true" />
                    <span>
                      {l.qty} × {l.description}
                      {l.part_number ? ` (${l.part_number})` : ""} · {l.pulled ? "pulled from the shelf" : "NOT pulled yet"}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <p>Parts used that aren&apos;t on this list:</p>
            <span className="sp-write" aria-hidden="true" />
            <h4>Labor</h4>
            {labor.length > 0 && (
              <ul className="rc-list">
                {labor.map((l) => (
                  <li key={l.id}>
                    {l.qty} hr · {l.description}
                    {l.tech_name ? ` (${l.tech_name})` : ""}
                  </li>
                ))}
              </ul>
            )}
            <p>Hours worked, and on what:</p>
            <span className="sp-write" aria-hidden="true" />
          </>
        ) : (
          <>
            {lines.length === 0 ? (
              <p>No work or parts are written on this job yet.</p>
            ) : (
              <table>
                <thead>
                  <tr>
                    <th scope="col">Work and parts</th>
                    <th scope="col">Qty</th>
                    <th scope="col">Each</th>
                    <th scope="col">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((l) => (
                    <tr key={l.id}>
                      <td>
                        {l.kind === "labor" ? "Labor: " : ""}
                        {l.description}
                        {l.part_number ? <span className="hint"> {l.part_number}</span> : null}
                      </td>
                      <td>{l.kind === "labor" ? `${l.qty} hr` : l.qty}</td>
                      <td>{money(l.price_cents)}</td>
                      <td>{l.no_charge ? "No charge" : money(l.amount_cents)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {lines.length > 0 && (
              <dl className="pos-totals">
                {sum.labor_cents > 0 && (
                  <div>
                    <dt>Labor</dt>
                    <dd>{money(sum.labor_cents)}</dd>
                  </div>
                )}
                {sum.parts_cents > 0 && (
                  <div>
                    <dt>Parts</dt>
                    <dd>{money(sum.parts_cents)}</dd>
                  </div>
                )}
                {sum.other_cents > 0 && (
                  <div>
                    <dt>Other charges</dt>
                    <dd>{money(sum.other_cents)}</dd>
                  </div>
                )}
                <div>
                  <dt>{sum.tax_line}</dt>
                  <dd>{sum.tax_cents > 0 ? money(sum.tax_cents) : ""}</dd>
                </div>
                <div className="pos-total">
                  <dt>{sum.total_line}</dt>
                  <dd>{money(sum.total_cents)}</dd>
                </div>
              </dl>
            )}
            <p>{estimate ? "This is an estimate, not a bill." : "This is a work order, not a bill. The bill is the invoice you get when the job is done."}</p>
            {o.kind !== "shop" && (
              <div className="sp-sign">
                {o.approved_by && (
                  <p>
                    OK already given: {o.approved_by}
                    {o.approved_how ? `, ${APPROVAL_WORDS[o.approved_how].toLowerCase()}` : ""}
                    {o.approved_cents !== null ? `, up to ${money(o.approved_cents)}` : ""}
                    {o.approved_at ? `, ${new Date(o.approved_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}` : ""}
                  </p>
                )}
                <p className="sp-line">
                  <span>Customer&apos;s OK to do this work, up to $</span>
                  <span className="sp-blank short" />
                </p>
                <p className="sp-line">
                  <span>Signature</span>
                  <span className="sp-blank" />
                  <span>Date</span>
                  <span className="sp-blank short" />
                </p>
              </div>
            )}
            {svc.settings.print_note && <p className="rc-foot">{svc.settings.print_note}</p>}
          </>
        )}
      </article>
      <div className="inline pos-noprint">
        <button type="button" className="btn pos-main" onClick={() => window.print()}>
          Print
        </button>
        <button type="button" className="btn ghost" onClick={onBack}>
          Back to the job
        </button>
      </div>
      {copy === "customer" && o.kind !== "shop" && <p className="hint pos-noprint">When the customer signs, write down their OK on the job: who, how (Signed the estimate) and up to how much.</p>}
    </div>
  );
}
