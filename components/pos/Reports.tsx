"use client";
// The counter's report for a run of days: sales, tax, money by how it was
// paid, voids, and who owes. It prints on its own.
import { useCallback, useEffect, useState } from "react";
import { EXEMPT_REASONS, EXEMPT_WORDS, PAY_KINDS, PAY_WORDS, agingLabels, money, type Aging, type Report } from "@/lib/pos";
import { dayText, type Call, type PosData } from "./types";

export default function Reports({ pos, call }: { pos: PosData; call: Call }) {
  const [from, setFrom] = useState(pos.today);
  const [to, setTo] = useState(pos.today);
  const [data, setData] = useState<{ report: Report; owing: Aging[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const run = useCallback(
    async (f: string, t: string) => {
      setBusy(true);
      const r = await call({ action: "pos.report", from: f, to: t });
      setBusy(false);
      if (!r.ok || !r.result) return setNote(r.message ?? "The report could not be loaded. Try again.");
      setNote(null);
      setData({ report: r.result.report as Report, owing: (r.result.owing ?? []) as Aging[] });
    },
    [call],
  );
  useEffect(() => {
    const t = setTimeout(() => void run(pos.today, pos.today), 0);
    return () => clearTimeout(t);
  }, [run, pos.today]);

  const r = data?.report;
  const sumKinds = (k: Record<string, number>) => PAY_KINDS.reduce((n, x) => n + (k[x] ?? 0), 0);
  const labels = agingLabels();

  return (
    <div className="pos-step">
      <form
        className="pos-range pos-noprint"
        onSubmit={(e) => {
          e.preventDefault();
          void run(from, to);
        }}
      >
        <label>
          From
          <input className="field" type="date" value={from} max={pos.today} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label>
          To
          <input className="field" type="date" value={to} max={pos.today} onChange={(e) => setTo(e.target.value)} />
        </label>
        <button type="submit" className="btn pos-main" disabled={busy}>
          Show report
        </button>
      </form>
      {note && (
        <p className="err" role="alert">
          {note}
        </p>
      )}
      {!r ? (
        <p className="hint">Loading the report…</p>
      ) : (
        <article className="rc" aria-label="Counter report">
          <header>
            <strong>Counter report</strong>
            <span>{r.from === r.to ? dayText(r.from) : `${dayText(r.from)} to ${dayText(r.to)}`}</span>
          </header>
          <h4>Sales</h4>
          <dl className="pos-totals">
            <div>
              <dt>Sales rung up</dt>
              <dd>{r.sales}</dd>
            </div>
            <div>
              <dt>Sold, before tax</dt>
              <dd>{money(r.subtotal_cents)}</dd>
            </div>
            <div>
              <dt>Sales tax was figured on</dt>
              <dd>{money(r.taxed_sales_cents)}</dd>
            </div>
            {r.untaxed_lines_cents > 0 && (
              <div>
                <dt>Labor and other charges with no sales tax</dt>
                <dd>{money(r.untaxed_lines_cents)}</dd>
              </div>
            )}
            {EXEMPT_REASONS.filter((x) => r.untaxed[x].sales > 0).map((x) => (
              <div key={x}>
                <dt>
                  No sales tax: {EXEMPT_WORDS[x]} ({r.untaxed[x].sales})
                </dt>
                <dd>{money(r.untaxed[x].cents)}</dd>
              </div>
            ))}
            <div>
              <dt>Sales tax charged</dt>
              <dd>{money(r.tax_cents)}</dd>
            </div>
            <div className="pos-total">
              <dt>Total sales</dt>
              <dd>{money(r.total_cents)}</dd>
            </div>
            <div>
              <dt>Put on customers&apos; accounts</dt>
              <dd>{money(r.charged_cents)}</dd>
            </div>
          </dl>
          <h4>Money taken</h4>
          <dl className="pos-totals">
            {PAY_KINDS.filter((k) => r.taken[k] !== 0 || r.on_account[k] !== 0 || pos.settings.pay_kinds.includes(k)).map((k) => (
              <div key={k}>
                <dt>
                  {PAY_WORDS[k]}
                  {r.on_account[k] ? ` (${money(r.on_account[k])} of it paid on account)` : ""}
                </dt>
                <dd>{money(r.taken[k] + r.on_account[k])}</dd>
              </div>
            ))}
            <div className="pos-total">
              <dt>All money taken</dt>
              <dd>{money(sumKinds(r.taken) + sumKinds(r.on_account))}</dd>
            </div>
          </dl>
          {r.voids.length > 0 && (
            <>
              <h4>Voided sales</h4>
              <ul className="rc-list">
                {r.voids.map((v) => (
                  <li key={v.id}>
                    Sale {v.id}, {money(v.total_cents)}: {v.reason}
                    {v.by ? ` (${v.by})` : ""}
                  </li>
                ))}
              </ul>
            </>
          )}
          <h4>Who owes, as of {dayText(pos.today)}</h4>
          {data.owing.length === 0 ? (
            <p className="hint">Nobody owes anything.</p>
          ) : (
            <div className="pos-scroll">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Customer</th>
                    <th scope="col">Owes</th>
                    <th scope="col">Not due yet</th>
                    {labels.map((l) => (
                      <th key={l} scope="col">
                        {l}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.owing.map((a) => (
                    <tr key={a.customer_id}>
                      <td>{a.name}</td>
                      <td>{money(a.owed_cents)}</td>
                      <td>{money(a.not_due_cents)}</td>
                      {a.late_cents.map((c, i) => (
                        <td key={i}>{money(c)}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </article>
      )}
      <div className="inline pos-noprint">
        <button type="button" className="btn ghost" onClick={() => window.print()}>
          Print
        </button>
      </div>
    </div>
  );
}
