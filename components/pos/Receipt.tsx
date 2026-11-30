"use client";
// One sale as a receipt or invoice: what was sold, the tax, how it was paid
// and what is still owed. Prints on its own. A manager can void it here.
import { useState } from "react";
import { EXEMPT_WORDS, PAY_WORDS, lineTotals, money, owedOn, rateText, saleNumber, termsText, type Sale } from "@/lib/pos";
import { workOrderNumber } from "@/lib/service";
import { dayText, type Call, type Me, type PosData } from "./types";

/** The job behind a work order's invoice, printed on it when it is known. */
export type ReceiptJob = { machine: string; serial: string; hours_in: number | null; complaint: string; cause: string; correction: string };

export default function Receipt({ sale, pos, dealerName, me, change, call, onData, onBack, backLabel = "New sale", job = null }: { sale: Sale; pos: PosData; dealerName: string; me: Me; change: number; call: Call; onData: (r: Record<string, unknown>) => void; onBack: () => void; backLabel?: string; job?: ReceiptJob | null }) {
  const [voiding, setVoiding] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const shop = pos.locations.find((l) => l.id === sale.location_id);
  const owed = owedOn(sale);
  const number = saleNumber(shop?.code ?? "", sale.id);
  const split = lineTotals(sale.lines);
  const service = sale.work_order_id !== null;
  const charged = sale.lines.some((l) => l.kind !== "part");

  async function voidIt() {
    setBusy(true);
    const r = await call({ action: "pos.void", sale_id: sale.id, reason });
    setBusy(false);
    if (!r.ok || !r.result) return setNote(r.message ?? "That didn't save. Try again.");
    setVoiding(false);
    setNote(null);
    onData(r.result);
  }

  return (
    <div className="pos-step">
      {change > 0 && <p className="pos-change">Change due: {money(change)}</p>}
      <article className="rc" aria-label={`${owed > 0 ? "Invoice" : "Receipt"} ${number}`}>
        <header>
          <strong>{dealerName}</strong>
          {shop && <span>{shop.name}</span>}
          <span>
            {owed > 0 ? "Invoice" : "Receipt"} {number} · {dayText(sale.sold_on)}
          </span>
          {sale.customer_name && <span>Sold to: {sale.customer_name}</span>}
          {service ? <span>Work order {workOrderNumber(shop?.code ?? "", sale.work_order_id ?? 0)}</span> : sale.note && <span>Picked up by or PO: {sale.note}</span>}
          {sale.rung_by_name && <span>Rung up by: {sale.rung_by_name}</span>}
        </header>
        {job && (
          <dl className="rc-job">
            {job.machine && (
              <div>
                <dt>Machine</dt>
                <dd>
                  {job.machine}
                  {job.serial ? ` · serial ${job.serial}` : ""}
                  {job.hours_in !== null ? ` · ${job.hours_in.toLocaleString("en-US")} hours` : ""}
                </dd>
              </div>
            )}
            <div>
              <dt>What was wrong</dt>
              <dd>{job.complaint}</dd>
            </div>
            {job.cause && (
              <div>
                <dt>What was found</dt>
                <dd>{job.cause}</dd>
              </div>
            )}
            {job.correction && (
              <div>
                <dt>What was done</dt>
                <dd>{job.correction}</dd>
              </div>
            )}
          </dl>
        )}
        {sale.voided && (
          <p className="rc-void">
            VOID{sale.void_reason ? `: ${sale.void_reason}` : ""}
            {sale.voided_by ? ` (${sale.voided_by})` : ""}
          </p>
        )}
        <table>
          <thead>
            <tr>
              <th scope="col">{service || charged ? "Work and parts" : "Part"}</th>
              <th scope="col">Qty</th>
              <th scope="col">Each</th>
              <th scope="col">Amount</th>
            </tr>
          </thead>
          <tbody>
            {sale.lines.map((l, i) => (
              <tr key={`${l.product_id}-${i}`}>
                <td>
                  {l.kind === "labor" ? "Labor: " : ""}
                  {l.name}
                  {l.part_number ? <span className="hint"> {l.part_number}</span> : null}
                  {l.kind === "labor" && l.tech_name ? <span className="hint"> ({l.tech_name})</span> : null}
                </td>
                <td>{l.kind === "labor" ? `${l.qty} hr` : l.qty}</td>
                <td>{money(l.price_cents)}</td>
                <td>{l.no_charge ? "No charge" : money(l.amount_cents)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <dl className="pos-totals">
          {split.labor > 0 && (
            <div>
              <dt>Labor</dt>
              <dd>{money(split.labor)}</dd>
            </div>
          )}
          <div>
            <dt>Parts</dt>
            <dd>{money(split.part)}</dd>
          </div>
          {split.other > 0 && (
            <div>
              <dt>Other charges</dt>
              <dd>{money(split.other)}</dd>
            </div>
          )}
          <div>
            <dt>{sale.taxed ? `Sales tax (${rateText(sale.tax_rate)}${sale.taxable_cents !== null && sale.taxable_cents !== sale.subtotal_cents ? ` on ${money(sale.taxable_cents)}` : ""})` : `No sales tax${sale.exempt_reason ? `: ${EXEMPT_WORDS[sale.exempt_reason]}` : ""}`}</dt>
            <dd>{money(sale.tax_cents)}</dd>
          </div>
          {!sale.taxed && sale.exempt_note && (
            <div>
              <dt>For</dt>
              <dd>{sale.exempt_note}</dd>
            </div>
          )}
          <div className="pos-total">
            <dt>Total</dt>
            <dd>{money(sale.total_cents)}</dd>
          </div>
          {sale.payments.map((p, i) => (
            <div key={i}>
              <dt>
                {p.amount_cents < 0 ? "Handed back" : p.on_account ? "Paid on account" : "Paid"}: {PAY_WORDS[p.kind]}
                {p.ref && p.ref !== "Void" ? ` ${p.ref}` : ""}
                {p.on_account ? ` · ${dayText(p.created_at.slice(0, 10))}` : ""}
              </dt>
              <dd>{money(p.amount_cents)}</dd>
            </div>
          ))}
          {owed > 0 && (
            <div className="pos-total">
              <dt>
                Still owed{sale.due_on ? ` · due ${dayText(sale.due_on)}` : ""} ({termsText(sale.terms_days)})
              </dt>
              <dd>{money(owed)}</dd>
            </div>
          )}
        </dl>
        {pos.settings.invoice_footer && <p className="rc-foot">{pos.settings.invoice_footer}</p>}
      </article>
      {note && (
        <p className="err" role="alert">
          {note}
        </p>
      )}
      <div className="inline pos-noprint">
        <button type="button" className="btn pos-main" onClick={onBack}>
          {backLabel}
        </button>
        <button type="button" className="btn ghost" onClick={() => window.print()}>
          Print
        </button>
        {me.manager && !sale.voided && !voiding && (
          <button type="button" className="btn ghost" onClick={() => setVoiding(true)}>
            Void this sale
          </button>
        )}
      </div>
      {voiding && (
        <div className="panel pos-noprint">
          <p>Voiding puts the parts back on the shelf and writes the money as handed back. The sale stays on the record.</p>
          <label>
            Why is it being voided?
            <input className="field" value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} />
          </label>
          <div className="inline">
            <button type="button" className="btn" disabled={busy} onClick={() => void voidIt()}>
              Yes, void it
            </button>
            <button type="button" className="btn ghost" onClick={() => setVoiding(false)}>
              Keep the sale
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
