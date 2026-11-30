"use client";
// New sale: find parts, set the customer and the tax, take payment. Two steps
// on one screen: build the sale, then "Take payment". Prices and the tax rate
// come from the server; this screen only shows what the server will charge.
import { useMemo, useState } from "react";
import {
  EXEMPT_REASONS, EXEMPT_WORDS, NO_RATE, PAY_WORDS, WAITING_ON_COUNT, addDays, chargeAmount, changeDue, money, parseMoney, paymentProblem, rateOn, rateText, saleTotals, shelfProblem, shortAt, termsText, type ChargeLine, type ExemptReason, type PayKind, type Payment,
} from "@/lib/pos";
import { dayText, type Call, type Me, type PortalStock, type PosData } from "./types";

type Line = { product_id: string; qty: number; price: string };
type PayRow = { kind: PayKind; amount: string; ref: string };
/** Labor or another charge as typed: kept as text until the sale is sent, so the server checks it the way a work order's line is checked. */
type Charge = { key: number; kind: "labor" | "other"; description: string; qty: string; price: string; taxable: boolean; no_charge: boolean };
const hoursOk = (t: string) => /^\d{1,3}(\.\d{1,2})?$/.test(t.trim()) && Number(t) > 0;
const howManyOk = (t: string) => /^\d{1,4}(\.\d{1,2})?$/.test(t.trim()) && Number(t) > 0;

export default function Sale({ pos, stock, me, call, onData, onDone }: { pos: PosData; stock: PortalStock; me: Me; call: Call; onData: (r: Record<string, unknown>) => void; onDone: (r: Record<string, unknown>, change: number) => void }) {
  const [loc, setLoc] = useState(pos.locations[0]?.id ?? "");
  const [find, setFind] = useState("");
  const [lines, setLines] = useState<Line[]>([]);
  const [customerId, setCustomerId] = useState("");
  const [taxed, setTaxed] = useState(pos.settings.tax_default_on);
  const [reason, setReason] = useState<ExemptReason | "">("");
  const [why, setWhy] = useState("");
  const [paying, setPaying] = useState(false);
  const [pays, setPays] = useState<PayRow[]>([]);
  const [given, setGiven] = useState("");
  // The seller's own shelf count, for a part being sold past its count.
  const [counted, setCounted] = useState<Record<string, string>>({});
  // Who picked it up, or the customer's purchase order number: printed on the receipt.
  const [memo, setMemo] = useState("");
  const [adding, setAdding] = useState<{ name: string; phone: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [charges, setCharges] = useState<Charge[]>([]);
  const [chargeForm, setChargeForm] = useState<Charge | null>(null);

  const byId = useMemo(() => new Map(stock.products.map((p) => [p.id, p])), [stock]);
  const have = (id: string) => stock.onhand[id]?.[loc] ?? 0;
  const waiting = (id: string) => shortAt(pos.oversells, id, loc) > 0;
  /** What the page shows: below zero while a part sold past its count waits on a manager. */
  const onShelf = (id: string) => have(id) - shortAt(pos.oversells, id, loc);
  const counts = Object.entries(counted).filter(([, v]) => /^\d{1,7}$/.test(v)).map(([product_id, v]) => ({ product_id, counted: Number(v) }));
  const customers = pos.customers.filter((c) => c.active);
  const customer = customers.find((c) => c.id === customerId) ?? null;
  const rate = rateOn(pos.rates, loc, pos.today);

  // Parts that match what was typed: a part number typed or scanned whole comes first.
  const q = find.trim().toLowerCase();
  const exact = q ? stock.products.find((p) => p.part_number.toLowerCase() === q) : undefined;
  const words = q.split(/\s+/).filter(Boolean);
  const matches = q
    ? stock.products
        .filter((p) => words.every((w) => `${p.name} ${p.part_number}`.toLowerCase().includes(w)))
        .sort((a, b) => Number(onShelf(b.id) > 0) - Number(onShelf(a.id) > 0))
        .slice(0, 8)
    : [];

  function add(id: string) {
    const p = byId.get(id);
    if (!p) return;
    setNote(null);
    setFind("");
    setLines((cur) => (cur.some((l) => l.product_id === id) ? cur.map((l) => (l.product_id === id ? { ...l, qty: l.qty + 1 } : l)) : [...cur, { product_id: id, qty: 1, price: p.price_cents === null ? "" : (p.price_cents / 100).toFixed(2) }]));
  }
  const setQty = (id: string, qty: number) => setLines((cur) => (qty < 1 ? cur.filter((l) => l.product_id !== id) : cur.map((l) => (l.product_id === id ? { ...l, qty } : l))));

  const cart = lines.map((l) => ({ product_id: l.product_id, qty: l.qty, price_cents: parseMoney(l.price) ?? -1 }));
  const badPrice = cart.find((l) => l.price_cents < 0);
  const shopRate = pos.charges.labor_rate_cents;
  /** A charge as the server will price it: labor at the shop's rate unless a manager typed another. */
  const priced = (c: Charge): ChargeLine => ({ kind: c.kind, description: c.description, qty: Number(c.qty) || 0, price_cents: c.kind === "labor" && !(me.manager && c.price.trim()) ? shopRate : (parseMoney(c.price) ?? 0), taxable: c.kind === "labor" ? pos.charges.tax_labor : c.taxable, no_charge: me.manager && c.no_charge });
  const sum = saleTotals(cart.filter((l) => l.price_cents >= 0), charges.map(priced), taxed, rate?.rate ?? null);

  function newCharge(kind: "labor" | "other") {
    setNote(null);
    setChargeForm({ key: Date.now(), kind, description: "", qty: kind === "labor" ? "" : "1", price: "", taxable: false, no_charge: false });
  }
  function keepCharge() {
    const c = chargeForm;
    if (!c) return;
    if (!c.description.trim()) return setNote(c.kind === "labor" ? "Say what the work was." : "Say what the charge is for.");
    if (c.kind === "labor") {
      if (!hoursOk(c.qty)) return setNote("Type the hours as a number, like 1.5.");
      if (me.manager && c.price.trim() && parseMoney(c.price) === null) return setNote("Type the rate for an hour in dollars, like 95.");
      if (!shopRate && !(me.manager && (c.price.trim() || c.no_charge))) return setNote(me.manager ? "Set the shop's labor rate under Service, Service settings, or type a rate here." : "A manager needs to set the shop's labor rate first, under Service, Service settings.");
    } else {
      if (!howManyOk(c.qty)) return setNote("Type how many, like 1.");
      if (parseMoney(c.price) === null) return setNote("Type the price in dollars, like 25.");
    }
    setNote(null);
    setCharges((cur) => [...cur, { ...c, description: c.description.trim().replace(/\s+/g, " ") }]);
    setChargeForm(null);
  }

  function pickCustomer(id: string) {
    setCustomerId(id);
    const c = customers.find((x) => x.id === id);
    // A customer set up with no sales tax starts the sale that way; anyone else starts the shop's usual way.
    if (c?.tax_exempt) {
      setTaxed(false);
      setReason(c.exempt_reason);
      setWhy(c.exempt_note);
    } else {
      setTaxed(pos.settings.tax_default_on);
      setReason("");
      setWhy("");
    }
  }

  const payments: Payment[] = pays.map((p) => ({ kind: p.kind, amount_cents: parseMoney(p.amount) ?? 0, ref: p.ref.trim() }));
  const paid = payments.reduce((n, p) => n + p.amount_cents, 0);
  const left = sum.total_cents - paid;
  const cashDue = payments.filter((p) => p.kind === "cash").reduce((n, p) => n + p.amount_cents, 0);
  const change = changeDue(parseMoney(given) ?? 0, cashDue);
  const terms = customer?.terms_days ?? pos.settings.terms_days;
  const payProblem = paying ? paymentProblem(payments, sum.total_cents, pos.settings, customer ? { on_account: customer.on_account, credit_limit_cents: customer.credit_limit_cents, owed_cents: customer.owed_cents } : null) : null;

  function startPaying() {
    if (!lines.length && !charges.length) return setNote("Add at least one part.");
    if (badPrice) return setNote(`Enter a price for ${byId.get(badPrice.product_id)?.name ?? "that part"}.`);
    if (taxed && !rate) return setNote(NO_RATE);
    if (!taxed && !reason) return setNote("Pick why there is no sales tax on this sale.");
    if (!taxed && reason === "other" && !why.trim()) return setNote("Say why there is no sales tax in a few words.");
    // Selling past the count is on once supabase/add-pos-oversell.sql has run; before that the server refuses it.
    const shelf = !pos.oversell_ready ? null : shelfProblem(lines.map((l) => ({ product_id: l.product_id, name: byId.get(l.product_id)?.name ?? "that part", qty: l.qty, have: have(l.product_id), waiting: waiting(l.product_id) })), counts);
    if (shelf) return setNote(shelf);
    setNote(null);
    setPays([{ kind: pos.settings.pay_kinds[0], amount: (sum.total_cents / 100).toFixed(2), ref: "" }]);
    setGiven("");
    setPaying(true);
  }

  async function finish() {
    setBusy(true);
    const r = await call({
      action: "pos.sale",
      location_id: loc,
      lines: cart.map((l) => {
        const list = byId.get(l.product_id)?.price_cents ?? null;
        // Send a price only when it differs from the price list (a manager's change).
        return l.price_cents === list ? { product_id: l.product_id, qty: l.qty } : { product_id: l.product_id, qty: l.qty, price_cents: l.price_cents };
      }),
      ...(charges.length ? { charges: charges.map((c) => ({ kind: c.kind, description: c.description, qty: c.qty.trim(), price: c.price.trim(), taxable: c.taxable, no_charge: c.no_charge })) } : {}),
      customer_id: customerId || null,
      taxed,
      exempt_reason: taxed ? "" : reason,
      exempt_note: taxed ? "" : why.trim(),
      payments: payments.filter((p) => p.amount_cents > 0),
      oversold: !pos.oversell_ready ? [] : counts.filter((c) => lines.some((l) => l.product_id === c.product_id && l.qty > have(c.product_id))),
      note: memo.trim(),
      expect_total_cents: sum.total_cents,
    });
    setBusy(false);
    if (!r.ok || !r.result) return setNote(r.message ?? "That didn't save. Try again.");
    onDone(r.result, change);
  }

  async function saveCustomer() {
    if (!adding) return;
    setBusy(true);
    const r = await call({ action: "pos.customer.save", customer: { name: adding.name, phone: adding.phone } });
    setBusy(false);
    if (!r.ok || !r.result) return setNote(r.message ?? "That didn't save. Try again.");
    onData(r.result);
    setCustomerId(String(r.result.customer_id ?? ""));
    setAdding(null);
    setNote(null);
  }

  const totalsBox = (
    <dl className="pos-totals">
      <div>
        <dt>Parts</dt>
        <dd>{money(sum.parts_cents)}</dd>
      </div>
      {sum.labor_cents > 0 && (
        <div>
          <dt>Labor</dt>
          <dd>{money(sum.labor_cents)}</dd>
        </div>
      )}
      {sum.other_cents > 0 && (
        <div>
          <dt>Other charges</dt>
          <dd>{money(sum.other_cents)}</dd>
        </div>
      )}
      <div>
        <dt>{taxed ? `Sales tax${rate ? ` (${rateText(rate.rate)}${sum.taxable_cents !== sum.subtotal_cents ? ` on ${money(sum.taxable_cents)}` : ""})` : ""}` : "Sales tax"}</dt>
        <dd>{taxed ? money(sum.tax_cents) : "None"}</dd>
      </div>
      <div className="pos-total">
        <dt>Total</dt>
        <dd>{money(sum.total_cents)}</dd>
      </div>
    </dl>
  );

  if (paying)
    return (
      <div className="pos-step">
        <h3>Take payment</h3>
        {totalsBox}
        {pays.map((p, i) => (
          <fieldset key={i} className="pos-pay">
            <legend>{pays.length > 1 ? `Payment ${i + 1}` : "How they are paying"}</legend>
            <div className="pos-kinds" role="group" aria-label="Kind of payment">
              {pos.settings.pay_kinds.map((k) => (
                <button key={k} type="button" className={p.kind === k ? "btn" : "btn ghost"} aria-pressed={p.kind === k} onClick={() => setPays(pays.map((x, j) => (j === i ? { ...x, kind: k } : x)))}>
                  {PAY_WORDS[k]}
                </button>
              ))}
            </div>
            <label>
              Amount
              <input className="field" inputMode="decimal" value={p.amount} onChange={(e) => setPays(pays.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)))} />
            </label>
            {p.kind !== "cash" && (
              <label>
                {p.kind === "check" ? "Check number" : "Note or slip number (optional)"}
                <input className="field" value={p.ref} maxLength={60} onChange={(e) => setPays(pays.map((x, j) => (j === i ? { ...x, ref: e.target.value } : x)))} />
              </label>
            )}
            {pays.length > 1 && (
              <button type="button" className="btn ghost" onClick={() => setPays(pays.filter((_, j) => j !== i))}>
                Remove this payment
              </button>
            )}
          </fieldset>
        ))}
        <div className="inline">
          <button type="button" className="btn ghost" onClick={() => setPays([...pays, { kind: pos.settings.pay_kinds[0], amount: left > 0 ? (left / 100).toFixed(2) : "", ref: "" }])}>
            Add another payment
          </button>
          {pos.settings.allow_account && customer?.on_account && (
            <button type="button" className="btn ghost" onClick={() => setPays([])}>
              Put it all on account
            </button>
          )}
        </div>
        {cashDue > 0 && (
          <label>
            Cash handed over (to work out change)
            <input className="field" inputMode="decimal" value={given} onChange={(e) => setGiven(e.target.value)} />
          </label>
        )}
        {change > 0 && <p className="pos-change">Change due: {money(change)}</p>}
        {left > 0 && !payProblem && (
          <p className="po-saved" role="status">
            {money(left)} goes on {customer?.name}&apos;s account. {terms > 0 ? `Due ${dayText(addDays(pos.today, terms))}.` : termsText(0) + "."}
          </p>
        )}
        {(payProblem ?? note) && (
          <p className="err" role="alert">
            {payProblem ?? note}
          </p>
        )}
        <div className="inline">
          <button type="button" className="btn pos-main" disabled={busy || !!payProblem} onClick={() => void finish()}>
            Finish sale
          </button>
          <button type="button" className="btn ghost" onClick={() => setPaying(false)}>
            Back to the sale
          </button>
        </div>
      </div>
    );

  return (
    <div className="pos-step">
      {pos.locations.length > 1 && (
        <label>
          Shop
          <select className="field" value={loc} onChange={(e) => setLoc(e.target.value)}>
            {pos.locations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          // A scanner types the part number and presses Enter.
          if (exact) add(exact.id);
          else if (matches.length === 1) add(matches[0].id);
        }}
      >
        <label htmlFor="pos-find">Find a part by name or part number, or scan it</label>
        <input id="pos-find" className="field" value={find} autoComplete="off" onChange={(e) => setFind(e.target.value)} />
      </form>
      {q && (
        <ul className="pos-found">
          {matches.length === 0 && <li className="hint">No part matches that.</li>}
          {matches.map((p) => (
            <li key={p.id}>
              <button type="button" className="btn ghost" onClick={() => add(p.id)}>
                <span>
                  {p.name}
                  {p.part_number ? ` · ${p.part_number}` : ""}
                </span>
                <span className="hint">
                  {onShelf(p.id)} on shelf{p.price_cents === null ? "" : ` · ${money(p.price_cents)}`}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {pos.charges.ready && (
        <div className="inline pos-add-charge">
          <button type="button" className="btn ghost" onClick={() => newCharge("labor")}>
            Add labor
          </button>
          <button type="button" className="btn ghost" onClick={() => newCharge("other")}>
            Add another charge
          </button>
        </div>
      )}
      {chargeForm && (
        <fieldset className="pos-pay">
          <legend>{chargeForm.kind === "labor" ? "Labor" : "Another charge"}</legend>
          <label>
            {chargeForm.kind === "labor" ? "What was the work?" : "What is it for?"}
            <input className="field" value={chargeForm.description} maxLength={300} onChange={(e) => setChargeForm({ ...chargeForm, description: e.target.value })} placeholder={chargeForm.kind === "labor" ? "Hook up a trailer plug" : "Shop supplies, a part not in the catalog, work sent out"} />
          </label>
          <label>
            {chargeForm.kind === "labor" ? "Hours" : "How many"}
            <input className="field" inputMode="decimal" value={chargeForm.qty} maxLength={7} onChange={(e) => setChargeForm({ ...chargeForm, qty: e.target.value })} />
          </label>
          {chargeForm.kind === "labor" ? (
            me.manager ? (
              <label>
                Rate for an hour, in dollars{shopRate ? ` (blank: the shop rate, ${money(shopRate)})` : ""}
                <input className="field" inputMode="decimal" value={chargeForm.price} maxLength={9} onChange={(e) => setChargeForm({ ...chargeForm, price: e.target.value })} />
              </label>
            ) : (
              <p className="hint">{shopRate ? `It goes on at the shop rate, ${money(shopRate)} an hour.` : "A manager needs to set the shop's labor rate first, under Service, Service settings."}</p>
            )
          ) : (
            <>
              <label>
                Price of one, in dollars
                <input className="field" inputMode="decimal" value={chargeForm.price} maxLength={10} onChange={(e) => setChargeForm({ ...chargeForm, price: e.target.value })} />
              </label>
              <label className="pos-check">
                <input type="checkbox" checked={chargeForm.taxable} onChange={(e) => setChargeForm({ ...chargeForm, taxable: e.target.checked })} />
                Figure sales tax on this charge
              </label>
            </>
          )}
          {chargeForm.kind === "labor" && <p className="hint">{pos.charges.tax_labor ? "Sales tax is figured on labor, as the shop's Service settings say." : "No sales tax on labor, as the shop's Service settings say."}</p>}
          {me.manager && (
            <label className="pos-check">
              <input type="checkbox" checked={chargeForm.no_charge} onChange={(e) => setChargeForm({ ...chargeForm, no_charge: e.target.checked })} />
              Don&apos;t charge for this
            </label>
          )}
          <div className="inline">
            <button type="button" className="btn" onClick={keepCharge}>
              {chargeForm.kind === "labor" ? "Add this labor" : "Add this charge"}
            </button>
            <button type="button" className="btn ghost" onClick={() => { setChargeForm(null); setNote(null); }}>
              Cancel
            </button>
          </div>
        </fieldset>
      )}

      {lines.length === 0 && charges.length === 0 ? (
        <p className="empty">Nothing rung up yet. Find a part to start the sale{pos.charges.ready ? ", or add labor or another charge" : ""}.</p>
      ) : lines.length === 0 ? null : (
        <ul className="pos-lines">
          {lines.map((l) => {
            const p = byId.get(l.product_id);
            const cents = parseMoney(l.price);
            return (
              <li key={l.product_id}>
                <div className="pos-line-name">
                  <strong>{p?.name ?? l.product_id}</strong>
                  <span className="hint">
                    {p?.part_number ? `${p.part_number} · ` : ""}
                    {onShelf(l.product_id)} on shelf
                  </span>
                  {waiting(l.product_id) ? (
                    <span className="err">{p?.name ?? "This part"} {WAITING_ON_COUNT}</span>
                  ) : (
                    l.qty > have(l.product_id) &&
                    (!pos.oversell_ready ? (
                      <span className="err">More than the shelf count. Set the count first if that&apos;s wrong.</span>
                    ) : (
                      <label className="pos-count">
                        The count says {have(l.product_id)}. Count the shelf now, before you hand these over. How many are there, counting the ones you are selling?
                        <input className="field" inputMode="numeric" value={counted[l.product_id] ?? ""} onChange={(e) => setCounted({ ...counted, [l.product_id]: e.target.value.replace(/\D/g, "") })} />
                        <span className="hint">Your count goes to a manager with your name. The part can&apos;t be sold again until a manager sets the true count.</span>
                      </label>
                    ))
                  )}
                </div>
                <div className="pos-qty">
                  <button type="button" className="btn ghost" aria-label={`One fewer ${p?.name ?? ""}`} onClick={() => setQty(l.product_id, l.qty - 1)}>
                    −
                  </button>
                  <input className="field" inputMode="numeric" aria-label={`How many ${p?.name ?? ""}`} value={l.qty} onChange={(e) => setQty(l.product_id, Math.max(1, Math.min(10000, Number(e.target.value.replace(/\D/g, "")) || 1)))} />
                  <button type="button" className="btn ghost" aria-label={`One more ${p?.name ?? ""}`} onClick={() => setQty(l.product_id, l.qty + 1)}>
                    +
                  </button>
                </div>
                <div className="pos-price">
                  {me.manager ? (
                    <label>
                      Price each
                      <input className="field" inputMode="decimal" value={l.price} onChange={(e) => setLines(lines.map((x) => (x.product_id === l.product_id ? { ...x, price: e.target.value } : x)))} />
                    </label>
                  ) : (
                    <span>{cents === null ? "No price" : `${money(cents)} each`}</span>
                  )}
                  <strong>{cents === null ? "" : money(cents * l.qty)}</strong>
                </div>
                <button type="button" className="btn ghost" onClick={() => setQty(l.product_id, 0)}>
                  Take off
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {charges.length > 0 && (
        <ul className="pos-lines">
          {charges.map((c) => {
            const p = priced(c);
            return (
              <li key={c.key}>
                <div className="pos-line-name">
                  <strong>
                    {c.kind === "labor" ? "Labor: " : ""}
                    {c.description}
                  </strong>
                  <span className="hint">
                    {c.kind === "labor" ? `${c.qty} hr at ${money(p.price_cents)} an hour` : `${c.qty} at ${money(p.price_cents)}`}
                    {p.taxable ? " · taxed" : " · no sales tax"}
                  </span>
                </div>
                <div className="pos-price">
                  <span />
                  <strong>{p.no_charge ? "No charge" : money(chargeAmount(p))}</strong>
                </div>
                <button type="button" className="btn ghost" onClick={() => setCharges((cur) => cur.filter((x) => x.key !== c.key))}>
                  Take off
                </button>
              </li>
            );
          })}
        </ul>
      )}

      <div className="pos-who">
        <label htmlFor="pos-customer">Customer (optional)</label>
        <select id="pos-customer" className="field" value={customerId} onChange={(e) => pickCustomer(e.target.value)}>
          <option value="">Walk-in, no name</option>
          {customers.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
              {c.company ? ` · ${c.company}` : ""}
              {c.owed_cents ? ` · owes ${money(c.owed_cents)}` : ""}
            </option>
          ))}
        </select>
        {!adding ? (
          <button type="button" className="btn ghost" onClick={() => setAdding({ name: "", phone: "" })}>
            Add a new customer
          </button>
        ) : (
          <div className="panel">
            <label>
              Customer&apos;s name
              <input className="field" value={adding.name} maxLength={120} onChange={(e) => setAdding({ ...adding, name: e.target.value })} />
            </label>
            <label>
              Phone (optional)
              <input className="field" inputMode="tel" value={adding.phone} maxLength={40} onChange={(e) => setAdding({ ...adding, phone: e.target.value })} />
            </label>
            <div className="inline">
              <button type="button" className="btn" disabled={busy} onClick={() => void saveCustomer()}>
                Save customer
              </button>
              <button type="button" className="btn ghost" onClick={() => setAdding(null)}>
                Cancel
              </button>
            </div>
          </div>
        )}
      </div>

      <label htmlFor="pos-memo">Who picked it up, or their PO number (optional)</label>
      <input id="pos-memo" className="field" value={memo} maxLength={200} onChange={(e) => setMemo(e.target.value)} />

      <div className="pos-tax">
        <label className="pos-check">
          <input type="checkbox" checked={taxed} onChange={(e) => setTaxed(e.target.checked)} />
          <span>Charge sales tax{rate ? ` (${rateText(rate.rate)})` : ""}</span>
        </label>
        {taxed && !rate && <p className="err">{NO_RATE}</p>}
        {!taxed && (
          <>
            <label htmlFor="pos-reason">Why no sales tax?</label>
            <select id="pos-reason" className="field" value={reason} onChange={(e) => setReason(e.target.value as ExemptReason | "")}>
              <option value="">Pick one</option>
              {EXEMPT_REASONS.map((r) => (
                <option key={r} value={r}>
                  {EXEMPT_WORDS[r]}
                </option>
              ))}
            </select>
            <label htmlFor="pos-why">{reason === "other" ? "Say why in a few words" : "What it is for (optional)"}</label>
            <input id="pos-why" className="field" value={why} maxLength={200} onChange={(e) => setWhy(e.target.value)} />
          </>
        )}
      </div>

      {totalsBox}
      {note && (
        <p className="err" role="alert">
          {note}
        </p>
      )}
      <button type="button" className="btn pos-main" disabled={busy} onClick={startPaying}>
        Take payment
      </button>
    </div>
  );
}
