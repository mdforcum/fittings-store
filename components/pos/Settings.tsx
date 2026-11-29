"use client";
// Counter settings, for a manager: whether a sale starts with tax on, the ways
// to pay, pay-later terms, the note on receipts, and each shop's tax rate.
// A rate is entered with the day it starts and where it came from; nothing
// here guesses a rate.
import { useState } from "react";
import { FOOTER_MAX, PAY_KINDS, PAY_WORDS, TERMS_CHOICES, rateComing, rateOn, rateText, termsText, type PayKind } from "@/lib/pos";
import { dayText, type Call, type PosData } from "./types";

export default function Settings({ pos, call, onData }: { pos: PosData; call: Call; onData: (r: Record<string, unknown>) => void }) {
  const [s, setS] = useState(pos.settings);
  const [rate, setRate] = useState<{ location_id: string; percent: string; from: string; source: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null);

  async function send(body: Record<string, unknown>, done: string) {
    setBusy(true);
    const r = await call(body);
    setBusy(false);
    if (!r.ok || !r.result) return setNote({ text: r.message ?? "That didn't save. Try again.", bad: true });
    onData(r.result);
    setRate(null);
    setNote({ text: done, bad: false });
  }
  const toggle = (k: PayKind) => setS({ ...s, pay_kinds: s.pay_kinds.includes(k) ? s.pay_kinds.filter((x) => x !== k) : PAY_KINDS.filter((x) => x === k || s.pay_kinds.includes(x)) });

  return (
    <div className="pos-step">
      {note && (
        <p className={note.bad ? "err" : "po-saved"} role={note.bad ? "alert" : "status"}>
          {note.text}
        </p>
      )}
      <h3>Sales tax rate for each shop</h3>
      <p className="hint">
        Enter the rate your shop charges and the day it starts. You can look it up on your state&apos;s tax rate finder, or ask your accountant. Check it again whenever your state changes rates.{" "}
        <a href="https://mytax.illinois.gov/" target="_blank" rel="noopener noreferrer">
          Open the Illinois rate finder (MyTax Illinois)
        </a>
      </p>
      <ul className="pos-list">
        {pos.locations.map((l) => {
          const now = rateOn(pos.rates, l.id, pos.today);
          const next = rateComing(pos.rates, l.id, pos.today);
          return (
            <li key={l.id} className="pos-rate">
              <strong>{l.name}</strong>
              <span>
                {now ? `${rateText(now.rate)} since ${dayText(now.effective_from)}` : "No rate yet. Sales with tax can't be rung up until one is entered."}
                {now?.source ? ` · From: ${now.source}` : ""}
                {now?.entered_by ? ` · Entered by ${now.entered_by}` : ""}
              </span>
              {next && (
                <span className="hint">
                  Changes to {rateText(next.rate)} on {dayText(next.effective_from)}.
                </span>
              )}
              {rate?.location_id !== l.id && (
                <button type="button" className="btn ghost" onClick={() => setRate({ location_id: l.id, percent: "", from: pos.today, source: "" })}>
                  {now ? "Enter a new rate" : "Enter the rate"}
                </button>
              )}
              {rate?.location_id === l.id && (
                <div className="panel">
                  <label>
                    Rate, as a percent (like 7.25)
                    <input className="field" inputMode="decimal" value={rate.percent} onChange={(e) => setRate({ ...rate, percent: e.target.value })} />
                  </label>
                  <label>
                    Day it starts
                    <input className="field" type="date" value={rate.from} onChange={(e) => setRate({ ...rate, from: e.target.value })} />
                  </label>
                  <label>
                    Where the rate came from
                    <input className="field" value={rate.source} maxLength={200} placeholder="State rate finder, looked up today" onChange={(e) => setRate({ ...rate, source: e.target.value })} />
                  </label>
                  <p className="hint">An old rate is never erased. To fix a mistake, enter the right rate with the same start day.</p>
                  <div className="inline">
                    <button type="button" className="btn" disabled={busy} onClick={() => void send({ action: "pos.rate.save", location_id: l.id, rate_percent: rate.percent, effective_from: rate.from, source: rate.source }, `The rate for ${l.name} is saved.`)}>
                      Save rate
                    </button>
                    <button type="button" className="btn ghost" onClick={() => setRate(null)}>
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ul>

      <h3>At the counter</h3>
      <label className="pos-check">
        <input type="checkbox" checked={s.tax_default_on} onChange={(e) => setS({ ...s, tax_default_on: e.target.checked })} />
        <span>Start every new sale with sales tax on</span>
      </label>
      <p className="hint">Either way, the person at the counter can turn tax on or off for one sale, and must pick a reason when it is off.</p>
      <fieldset className="pos-pay">
        <legend>Ways to pay</legend>
        {PAY_KINDS.map((k) => (
          <label key={k} className="pos-check">
            <input type="checkbox" checked={s.pay_kinds.includes(k)} onChange={() => toggle(k)} />
            <span>{PAY_WORDS[k]}</span>
          </label>
        ))}
        <p className="hint">Card means a card you ran on your own card machine. This page records it; it does not charge the card.</p>
      </fieldset>
      <label className="pos-check">
        <input type="checkbox" checked={s.drawers_required} onChange={(e) => setS({ ...s, drawers_required: e.target.checked })} />
        <span>Take cash only when a cash drawer is open</span>
      </label>
      <label className="pos-check">
        <input type="checkbox" checked={s.allow_account} onChange={(e) => setS({ ...s, allow_account: e.target.checked })} />
        <span>Let customers with an account buy now and pay later</span>
      </label>
      <label>
        Days to pay an invoice (a customer can have their own)
        <select className="field" value={s.terms_days} onChange={(e) => setS({ ...s, terms_days: Number(e.target.value) })}>
          {[...new Set([...TERMS_CHOICES, s.terms_days])].sort((a, b) => a - b).map((d) => (
            <option key={d} value={d}>
              {termsText(d)}
            </option>
          ))}
        </select>
      </label>
      <label>
        Note printed at the bottom of every receipt and invoice (optional)
        <textarea className="field" rows={3} maxLength={FOOTER_MAX} value={s.invoice_footer} onChange={(e) => setS({ ...s, invoice_footer: e.target.value })} />
      </label>
      <button type="button" className="btn pos-main" disabled={busy} onClick={() => void send({ action: "pos.settings.save", settings: s }, "The counter's settings are saved.")}>
        Save settings
      </button>
    </div>
  );
}
