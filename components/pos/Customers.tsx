"use client";
// Customers: who they are, what they owe, their account terms and tax setup.
// Anyone at the counter can add a customer and take a payment. Account terms,
// the limit and the tax setup are a manager's to set.
import { useState } from "react";
import { CONSENT_WORDS, EXEMPT_REASONS, EXEMPT_WORDS, PAY_WORDS, TERMS_CHOICES, addressLine, money, owedOn, parseMoney, saleNumber, termsText, type Customer, type ExemptReason, type PayKind } from "@/lib/pos";
import CustomerRecords from "./CustomerRecords";
import Statement from "./Statement";
import { dayText, type Call, type Me, type PosData } from "./types";

type Draft = {
  id: string | null; name: string; company: string; phone: string; email: string; address: string; note: string;
  on_account: boolean; terms: string; limit: string; tax_exempt: boolean; exempt_reason: ExemptReason | ""; exempt_note: string; exempt_on_file: string; active: boolean;
  street: string; city: string; state: string; zip: string; ok_mail: boolean; ok_email: boolean; ok_text: boolean; ok_backroad: boolean; consent_how: string;
};
const draftOf = (c: Customer | null): Draft => ({
  id: c?.id ?? null, name: c?.name ?? "", company: c?.company ?? "", phone: c?.phone ?? "", email: c?.email ?? "", address: c?.address ?? "", note: c?.note ?? "",
  on_account: c?.on_account ?? false, terms: c?.terms_days === null || c?.terms_days === undefined ? "" : String(c.terms_days), limit: c?.credit_limit_cents === null || c?.credit_limit_cents === undefined ? "" : (c.credit_limit_cents / 100).toFixed(2),
  tax_exempt: c?.tax_exempt ?? false, exempt_reason: c?.exempt_reason ?? "", exempt_note: c?.exempt_note ?? "", exempt_on_file: c?.exempt_on_file ?? "", active: c?.active ?? true,
  street: c?.street ?? "", city: c?.city ?? "", state: c?.state ?? "", zip: c?.zip ?? "", ok_mail: c?.ok_mail ?? false, ok_email: c?.ok_email ?? false, ok_text: c?.ok_text ?? false, ok_backroad: c?.ok_backroad ?? false, consent_how: c?.consent_how ?? "",
});

export default function Customers({ pos, me, dealerName, call, onData, onOpenSale }: { pos: PosData; me: Me; dealerName: string; call: Call; onData: (r: Record<string, unknown>) => void; onOpenSale: (id: number) => void }) {
  // Statements to show: one customer's, or everyone who owes.
  const [statements, setStatements] = useState<string[] | null>(null);
  const [find, setFind] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [pay, setPay] = useState<{ kind: PayKind; amount: string; ref: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null);

  const q = find.trim().toLowerCase();
  const list = pos.customers.filter((c) => !q || `${c.name} ${c.company} ${c.phone}`.toLowerCase().includes(q));
  const open = pos.customers.find((c) => c.id === openId) ?? null;
  const invoices = open ? pos.sales.filter((s) => s.customer_id === open.id && owedOn(s) > 0).sort((a, b) => a.id - b.id) : [];
  const code = (locId: string) => pos.locations.find((l) => l.id === locId)?.code ?? "";

  async function send(body: Record<string, unknown>, done: string) {
    setBusy(true);
    const r = await call(body);
    setBusy(false);
    if (!r.ok || !r.result) return setNote({ text: r.message ?? "That didn't save. Try again.", bad: true });
    onData(r.result);
    setDraft(null);
    setPay(null);
    setNote({ text: done, bad: false });
    if (typeof r.result.customer_id === "string") setOpenId(r.result.customer_id);
  }

  function save() {
    if (!draft) return;
    const base = { name: draft.name, company: draft.company, phone: draft.phone, email: draft.email, address: draft.address, note: draft.note, street: draft.street, city: draft.city, state: draft.state, zip: draft.zip, ok_mail: draft.ok_mail, ok_email: draft.ok_email, ok_text: draft.ok_text, ok_backroad: draft.ok_backroad, consent_how: draft.consent_how };
    const limit = draft.limit.trim() === "" ? null : parseMoney(draft.limit);
    if (me.manager && limit === null && draft.limit.trim() !== "") return setNote({ text: "The limit must be a dollar amount, or blank for no limit.", bad: true });
    const customer = me.manager
      ? { ...base, on_account: draft.on_account, terms_days: draft.terms === "" ? null : Number(draft.terms), credit_limit_cents: limit, tax_exempt: draft.tax_exempt, exempt_reason: draft.exempt_reason, exempt_note: draft.exempt_note, exempt_on_file: draft.exempt_on_file || null, active: draft.active }
      : base;
    void send({ action: "pos.customer.save", id: draft.id, customer }, `${draft.name.trim()} is saved.`);
  }

  if (statements) return <Statement customers={pos.customers.filter((c) => statements.includes(c.id))} pos={pos} dealerName={dealerName} onBack={() => setStatements(null)} />;

  if (draft)
    return (
      <form
        className="pos-step"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <h3>{draft.id ? "Change this customer" : "Add a customer"}</h3>
        <label>
          Name
          <input className="field" value={draft.name} maxLength={120} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
        </label>
        <label>
          Farm or business name (optional)
          <input className="field" value={draft.company} maxLength={120} onChange={(e) => setDraft({ ...draft, company: e.target.value })} />
        </label>
        <label>
          Phone (optional)
          <input className="field" inputMode="tel" value={draft.phone} maxLength={40} onChange={(e) => setDraft({ ...draft, phone: e.target.value })} />
        </label>
        <label>
          Email (optional)
          <input className="field" inputMode="email" value={draft.email} maxLength={160} onChange={(e) => setDraft({ ...draft, email: e.target.value })} />
        </label>
        <fieldset className="pos-pay">
          <legend>Mailing address (optional)</legend>
          <label>
            Street or PO box
            <input className="field" value={draft.street} maxLength={160} autoComplete="off" onChange={(e) => setDraft({ ...draft, street: e.target.value })} />
          </label>
          <label>
            City
            <input className="field" value={draft.city} maxLength={80} autoComplete="off" onChange={(e) => setDraft({ ...draft, city: e.target.value })} />
          </label>
          <label>
            State (two letters)
            <input className="field" value={draft.state} maxLength={2} autoCapitalize="characters" autoComplete="off" onChange={(e) => setDraft({ ...draft, state: e.target.value })} />
          </label>
          <label>
            ZIP
            <input className="field" inputMode="numeric" value={draft.zip} maxLength={10} autoComplete="off" onChange={(e) => setDraft({ ...draft, zip: e.target.value })} />
          </label>
        </fieldset>
        <fieldset className="pos-pay">
          <legend>Offers and news: how they agreed to be contacted</legend>
          <p className="hint">Ask the customer. Tick only what they said yes to, and leave the rest blank. Their answer is saved with today&apos;s date and your name. If they change their mind later, untick it: that is saved too.</p>
          <label className="pos-check">
            <input type="checkbox" checked={draft.ok_mail} onChange={(e) => setDraft({ ...draft, ok_mail: e.target.checked })} />
            <span>By mail</span>
          </label>
          <label className="pos-check">
            <input type="checkbox" checked={draft.ok_email} onChange={(e) => setDraft({ ...draft, ok_email: e.target.checked })} />
            <span>By email</span>
          </label>
          <label className="pos-check">
            <input type="checkbox" checked={draft.ok_text} onChange={(e) => setDraft({ ...draft, ok_text: e.target.checked })} />
            <span>By text</span>
          </label>
          <label className="pos-check">
            <input type="checkbox" checked={draft.ok_backroad} onChange={(e) => setDraft({ ...draft, ok_backroad: e.target.checked })} />
            <span>{CONSENT_WORDS.ok_backroad}</span>
          </label>
          <label>
            How they agreed (optional), like said yes at the counter
            <input className="field" value={draft.consent_how} maxLength={200} onChange={(e) => setDraft({ ...draft, consent_how: e.target.value })} />
          </label>
        </fieldset>
        {me.manager ? (
          <>
            <fieldset className="pos-pay">
              <legend>Account</legend>
              <label className="pos-check">
                <input type="checkbox" checked={draft.on_account} onChange={(e) => setDraft({ ...draft, on_account: e.target.checked })} />
                <span>This customer can buy now and pay later</span>
              </label>
              {draft.on_account && (
                <>
                  <label>
                    Days to pay
                    <select className="field" value={draft.terms} onChange={(e) => setDraft({ ...draft, terms: e.target.value })}>
                      <option value="">The shop&apos;s usual ({termsText(pos.settings.terms_days)})</option>
                      {TERMS_CHOICES.map((d) => (
                        <option key={d} value={d}>
                          {termsText(d)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Most they can owe at once, in dollars (blank for no limit)
                    <input className="field" inputMode="decimal" value={draft.limit} onChange={(e) => setDraft({ ...draft, limit: e.target.value })} />
                  </label>
                </>
              )}
            </fieldset>
            <fieldset className="pos-pay">
              <legend>Sales tax</legend>
              <label className="pos-check">
                <input type="checkbox" checked={draft.tax_exempt} onChange={(e) => setDraft({ ...draft, tax_exempt: e.target.checked })} />
                <span>Start this customer&apos;s sales with no sales tax</span>
              </label>
              {draft.tax_exempt && (
                <>
                  <label>
                    Why
                    <select className="field" value={draft.exempt_reason} onChange={(e) => setDraft({ ...draft, exempt_reason: e.target.value as ExemptReason | "" })}>
                      <option value="">Pick one</option>
                      {EXEMPT_REASONS.map((r) => (
                        <option key={r} value={r}>
                          {EXEMPT_WORDS[r]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    What the certificate covers, or its number
                    <input className="field" value={draft.exempt_note} maxLength={200} onChange={(e) => setDraft({ ...draft, exempt_note: e.target.value })} />
                  </label>
                  <label>
                    Day you got the certificate
                    <input className="field" type="date" value={draft.exempt_on_file} onChange={(e) => setDraft({ ...draft, exempt_on_file: e.target.value })} />
                  </label>
                  <p className="hint">Keep the signed certificate in your own files. The person at the counter can still turn tax on or off for one sale.</p>
                </>
              )}
            </fieldset>
            {draft.id && (
              <label className="pos-check">
                <input type="checkbox" checked={draft.active} onChange={(e) => setDraft({ ...draft, active: e.target.checked })} />
                <span>Show this customer at the counter</span>
              </label>
            )}
          </>
        ) : (
          <p className="hint">A manager sets up pay-later accounts and sales tax for a customer.</p>
        )}
        {note?.bad && (
          <p className="err" role="alert">
            {note.text}
          </p>
        )}
        <div className="inline">
          <button type="submit" className="btn pos-main" disabled={busy}>
            Save customer
          </button>
          <button type="button" className="btn ghost" onClick={() => { setDraft(null); setNote(null); }}>
            Cancel
          </button>
        </div>
      </form>
    );

  if (open)
    return (
      <div className="pos-step">
        <div className="home-row">
          <h3>{open.name}</h3>
          <button type="button" className="btn ghost" onClick={() => { setOpenId(null); setPay(null); setNote(null); }}>
            Back to customers
          </button>
        </div>
        <p className="hint">
          {[open.company, open.phone, open.email, addressLine(open)].filter(Boolean).join(" · ") || "No contact details yet."}
        </p>
        <p className="hint">
          {open.ok_mail || open.ok_email || open.ok_text
            ? `Agreed to offers and news by ${[open.ok_mail ? "mail" : "", open.ok_email ? "email" : "", open.ok_text ? "text" : ""].filter(Boolean).join(", ")}${open.ok_backroad ? ". They agreed their details may be shared with Backroad Iron, and nobody else" : ", from this dealer only. Their details are not shared"}${open.consent_on ? `. Recorded ${dayText(open.consent_on)}${open.consent_by ? ` by ${open.consent_by}` : ""}` : ""}.`
            : "Has not agreed to be contacted about offers and news."}
        </p>
        <p>
          {open.on_account ? `Pay-later account: ${termsText(open.terms_days ?? pos.settings.terms_days)}${open.credit_limit_cents === null ? ", no limit" : `, up to ${money(open.credit_limit_cents)}`}.` : "No pay-later account."}{" "}
          {open.tax_exempt && open.exempt_reason ? `Sales start with no sales tax: ${EXEMPT_WORDS[open.exempt_reason]}.` : ""}
        </p>
        {note && (
          <p className={note.bad ? "err" : "po-saved"} role={note.bad ? "alert" : "status"}>
            {note.text}
          </p>
        )}
        <p className="pos-owed">
          Owes now: <strong>{money(open.owed_cents)}</strong>
        </p>
        {invoices.length > 0 && (
          <ul className="pos-list">
            {invoices.map((s) => (
              <li key={s.id}>
                <button type="button" className="btn ghost" onClick={() => onOpenSale(s.id)}>
                  <span>
                    Invoice {saleNumber(code(s.location_id), s.id)} · {dayText(s.sold_on)}
                  </span>
                  <span className={s.due_on && s.due_on < pos.today ? "err" : "hint"}>
                    {money(owedOn(s))} owed{s.due_on ? ` · ${s.due_on < pos.today ? "was due" : "due"} ${dayText(s.due_on)}` : ""}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {open.owed_cents > 0 && !pay && (
          <button type="button" className="btn pos-main" onClick={() => setPay({ kind: pos.settings.pay_kinds[0], amount: (open.owed_cents / 100).toFixed(2), ref: "" })}>
            Take a payment
          </button>
        )}
        {pay && (
          <fieldset className="pos-pay">
            <legend>Payment on account</legend>
            <div className="pos-kinds" role="group" aria-label="Kind of payment">
              {pos.settings.pay_kinds.map((k) => (
                <button key={k} type="button" className={pay.kind === k ? "btn" : "btn ghost"} aria-pressed={pay.kind === k} onClick={() => setPay({ ...pay, kind: k })}>
                  {PAY_WORDS[k]}
                </button>
              ))}
            </div>
            <label>
              Amount
              <input className="field" inputMode="decimal" value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value })} />
            </label>
            {pay.kind !== "cash" && (
              <label>
                {pay.kind === "check" ? "Check number" : "Note or slip number (optional)"}
                <input className="field" value={pay.ref} maxLength={60} onChange={(e) => setPay({ ...pay, ref: e.target.value })} />
              </label>
            )}
            <p className="hint">It pays the oldest invoice first.</p>
            <div className="inline">
              <button
                type="button"
                className="btn pos-main"
                disabled={busy}
                onClick={() => {
                  const cents = parseMoney(pay.amount);
                  if (!cents) return setNote({ text: "Enter how much was paid.", bad: true });
                  void send({ action: "pos.pay", customer_id: open.id, kind: pay.kind, amount_cents: cents, ref: pay.ref }, `Took ${money(cents)} from ${open.name}.`);
                }}
              >
                Save payment
              </button>
              <button type="button" className="btn ghost" onClick={() => setPay(null)}>
                Cancel
              </button>
            </div>
          </fieldset>
        )}
        <div className="inline">
          {open.owed_cents > 0 && (
            <button type="button" className="btn ghost" onClick={() => setStatements([open.id])}>
              Statement to print
            </button>
          )}
          <button type="button" className="btn ghost" onClick={() => { setDraft(draftOf(open)); setNote(null); }}>
            Change this customer
          </button>
        </div>
        <CustomerRecords key={open.id} customerId={open.id} pos={pos} me={me} call={call} onOpenSale={onOpenSale} />
      </div>
    );

  return (
    <div className="pos-step">
      <div className="home-row">
        <h3>Customers</h3>
        <button type="button" className="btn" onClick={() => { setDraft(draftOf(null)); setNote(null); }}>
          Add a customer
        </button>
      </div>
      {note && (
        <p className={note.bad ? "err" : "po-saved"} role={note.bad ? "alert" : "status"}>
          {note.text}
        </p>
      )}
      {pos.customers.some((c) => c.owed_cents > 0) && (
        <button type="button" className="btn ghost" onClick={() => setStatements(pos.customers.filter((c) => c.owed_cents > 0).map((c) => c.id))}>
          Statements for everyone who owes
        </button>
      )}
      {pos.customers.length > 6 && (
        <label>
          Find a customer
          <input className="field" value={find} onChange={(e) => setFind(e.target.value)} />
        </label>
      )}
      {list.length === 0 ? (
        <p className="empty">{pos.customers.length ? "No customer matches that." : "No customers yet. Add one to keep an account or a tax setup for them."}</p>
      ) : (
        <ul className="pos-list">
          {list.map((c) => (
            <li key={c.id}>
              <button type="button" className="btn ghost" onClick={() => { setOpenId(c.id); setNote(null); }}>
                <span>
                  {c.name}
                  {c.company ? ` · ${c.company}` : ""}
                  {c.active ? "" : " (hidden)"}
                </span>
                <span className="hint">{c.owed_cents ? `Owes ${money(c.owed_cents)}` : c.on_account ? "Pay-later account, nothing owed" : "Pays at the counter"}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
