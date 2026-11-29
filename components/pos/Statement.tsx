"use client";
// A customer's statement: every invoice still owed, how late it is, and the
// total due. Built from what the counter already has loaded. One page per
// customer when printed.
import { EXEMPT_WORDS, addressLine, agingLabels, aging, daysBetween, money, owedOn, paidOn, saleNumber, termsText, type Customer } from "@/lib/pos";
import { dayText, type PosData } from "./types";

export default function Statement({ customers, pos, dealerName, onBack }: { customers: Customer[]; pos: PosData; dealerName: string; onBack: () => void }) {
  const code = (locId: string) => pos.locations.find((l) => l.id === locId)?.code ?? "";
  const labels = agingLabels();
  return (
    <div className="pos-step">
      <div className="inline pos-noprint">
        <button type="button" className="btn pos-main" onClick={() => window.print()}>
          Print {customers.length > 1 ? `${customers.length} statements` : "statement"}
        </button>
        <button type="button" className="btn ghost" onClick={onBack}>
          Back to customers
        </button>
      </div>
      <div className="rc-set">
        {customers.map((c) => {
          const open = pos.sales.filter((s) => s.customer_id === c.id && owedOn(s) > 0).sort((a, b) => a.id - b.id);
          const age = aging(open, pos.today)[0];
          return (
            <article key={c.id} className="rc" aria-label={`Statement for ${c.name}`}>
              <header>
                <strong>{dealerName}</strong>
                <span>Statement as of {dayText(pos.today)}</span>
                <span>
                  For: {c.name}
                  {c.company ? `, ${c.company}` : ""}
                </span>
                {addressLine(c) && <span>{addressLine(c)}</span>}
              </header>
              {open.length === 0 ? (
                <p>Nothing is owed. Thank you.</p>
              ) : (
                <div className="pos-scroll">
                  <table>
                    <thead>
                      <tr>
                        <th scope="col">Invoice</th>
                        <th scope="col">Date</th>
                        <th scope="col">Due</th>
                        <th scope="col">Total</th>
                        <th scope="col">Paid</th>
                        <th scope="col">Owed</th>
                      </tr>
                    </thead>
                    <tbody>
                      {open.map((s) => {
                        const late = s.due_on ? daysBetween(s.due_on, pos.today) : 0;
                        return (
                          <tr key={s.id}>
                            <td>
                              {saleNumber(code(s.location_id), s.id)}
                              {!s.taxed && s.exempt_reason ? <span className="hint"> No sales tax: {EXEMPT_WORDS[s.exempt_reason]}</span> : null}
                            </td>
                            <td>{dayText(s.sold_on)}</td>
                            <td>
                              {dayText(s.due_on)}
                              {late > 0 ? ` (${late} day${late === 1 ? "" : "s"} late)` : ""}
                            </td>
                            <td>{money(s.total_cents)}</td>
                            <td>{money(paidOn(s))}</td>
                            <td>{money(owedOn(s))}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
              {age && (
                <dl className="pos-totals">
                  <div>
                    <dt>Not due yet</dt>
                    <dd>{money(age.not_due_cents)}</dd>
                  </div>
                  {age.late_cents.map((n, i) =>
                    n ? (
                      <div key={i}>
                        <dt>{labels[i]}</dt>
                        <dd>{money(n)}</dd>
                      </div>
                    ) : null,
                  )}
                  <div className="pos-total">
                    <dt>Total owed</dt>
                    <dd>{money(age.owed_cents)}</dd>
                  </div>
                </dl>
              )}
              <p className="hint">Terms: {termsText(c.terms_days ?? pos.settings.terms_days)}.</p>
              {pos.settings.invoice_footer && <p className="rc-foot">{pos.settings.invoice_footer}</p>}
            </article>
          );
        })}
      </div>
    </div>
  );
}
