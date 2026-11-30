"use client";
// The service report, for a manager: what billed jobs came to over a stretch
// of days, labor hours by tech, and how long jobs sat in the shop. Read from
// the invoices; a voided invoice doesn't count. It prints on its own.
import { useEffect, useState } from "react";
import { money } from "@/lib/pos";
import type { ServiceReport as Report } from "@/lib/service-report";

type Reply = { ok: boolean; message?: string; result?: Record<string, unknown> };
type Call = (body: Record<string, unknown>) => Promise<Reply>;

const dayText = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

export default function ServiceReport({ today, call }: { today: string; call: Call }) {
  const [from, setFrom] = useState(`${today.slice(0, 8)}01`);
  const [to, setTo] = useState(today);
  const [report, setReport] = useState<Report | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function load(f = from, t = to) {
    setBusy(true);
    const r = await call({ action: "service.report", from: f, to: t });
    setBusy(false);
    if (!r.ok || !r.result?.report) return setProblem(r.message ?? "The report could not be loaded. Try again.");
    setProblem(null);
    setReport(r.result.report as Report);
  }
  useEffect(() => {
    const t = setTimeout(() => void load(), 0);
    return () => clearTimeout(t);
    // Loads the month so far once; after that the manager picks the days.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="pos-step sv-report">
      <fieldset className="pos-pay pos-noprint" disabled={busy}>
        <legend>Service report</legend>
        <div className="inline">
          <label>
            From
            <input className="field" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </label>
          <label>
            To
            <input className="field" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </label>
        </div>
        <button type="button" className="btn pos-main" onClick={() => void load()}>
          {busy ? "Loading…" : "Show the report"}
        </button>
      </fieldset>
      {problem && (
        <p className="err" role="alert">
          {problem}
        </p>
      )}
      {report && (
        <article className="rc" aria-label="Service report">
          <header>
            <strong>Service report</strong>
            <span>
              {dayText(report.from)} to {dayText(report.to)} · jobs billed and not voided
            </span>
          </header>
          {report.jobs === 0 ? (
            <p>No jobs were billed in these days.</p>
          ) : (
            <>
              <dl className="pos-totals">
                <div>
                  <dt>Jobs billed</dt>
                  <dd>{report.jobs}</dd>
                </div>
                <div>
                  <dt>Labor</dt>
                  <dd>{money(report.labor_cents)}</dd>
                </div>
                <div>
                  <dt>Parts</dt>
                  <dd>{money(report.parts_cents)}</dd>
                </div>
                <div>
                  <dt>Other charges</dt>
                  <dd>{money(report.other_cents)}</dd>
                </div>
                <div>
                  <dt>Sales tax</dt>
                  <dd>{money(report.tax_cents)}</dd>
                </div>
                <div className="pos-total">
                  <dt>Billed in all</dt>
                  <dd>{money(report.total_cents)}</dd>
                </div>
              </dl>
              <h4>Labor hours by tech</h4>
              {report.techs.length === 0 ? (
                <p>No labor on these jobs.</p>
              ) : (
                <table>
                  <thead>
                    <tr>
                      <th scope="col">Tech</th>
                      <th scope="col">Hours</th>
                      <th scope="col">Not charged</th>
                      <th scope="col">Labor billed</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.techs.map((t) => (
                      <tr key={t.tech}>
                        <td>{t.tech}</td>
                        <td>{t.hours}</td>
                        <td>{t.no_charge_hours ? `${t.no_charge_hours} hr` : ""}</td>
                        <td>{money(t.labor_cents)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              <p>
                {report.days_in_shop.middle === null
                  ? "No billed job has a day it was marked done."
                  : `From write-up to done, the middle job took ${report.days_in_shop.middle} ${report.days_in_shop.middle === 1 ? "day" : "days"}; the longest took ${report.days_in_shop.longest} ${report.days_in_shop.longest === 1 ? "day" : "days"}.`}
              </p>
              {report.over_ok > 0 && (
                <p>
                  {report.over_ok} {report.over_ok === 1 ? "job was" : "jobs were"} billed for more than the customer&apos;s written-down OK.
                </p>
              )}
            </>
          )}
        </article>
      )}
      {report && (
        <button type="button" className="btn ghost pos-noprint" onClick={() => window.print()}>
          Print
        </button>
      )}
    </div>
  );
}
