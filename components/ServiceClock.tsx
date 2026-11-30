"use client";
// The time clock on a job. A tech clocks on and off with one tap; the times
// are the database's own, not this device's. Clocked time goes on the bill as
// labor when someone adds it, rounded as Service settings say. A manager can
// clock off someone who forgot, and fix a stretch, with a reason.
import { useState } from "react";
import { money } from "@/lib/pos";
import { LONG_RUN_MINUTES, ROUND_WORDS, isoToZoned, minutesText, stretchMinutes, unbilled, type ClockStretch } from "@/lib/service-clock";
import { workOrderNumber, type WorkOrder } from "@/lib/service";
import type { ServiceData } from "@/lib/service-server";

type Reply = { ok: boolean; message?: string; result?: Record<string, unknown> };
type Call = (body: Record<string, unknown>) => Promise<Reply>;

const clockTime = (iso: string) => (iso ? new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "");

export default function ServiceClock({ o, stretches, svc, me, manager, call, onData, say }: { o: WorkOrder; stretches: ClockStretch[]; svc: ServiceData; me: { id: string; name: string }; manager: boolean; call: Call; onData: (r: Record<string, unknown> | undefined) => void; say: (text: string, bad?: boolean) => void }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [fixing, setFixing] = useState<{ id: number; started: string; stopped: string; why: string } | null>(null);
  if (!svc.clock.ready) return null;
  const now = svc.clock.now;
  const mine = svc.clock.running.find((c) => c.user_id === me.id) ?? null;
  const onThis = mine?.order_id === o.id;
  const working = ["open", "waiting", "done"].includes(o.status);
  const waiting = unbilled(stretches, svc.settings.clock_round_minutes);
  const code = (orderId: number) => workOrderNumber(svc.locations.find((l) => l.id === svc.orders.find((x) => x.id === orderId)?.location_id)?.code ?? "", orderId);

  async function send(body: Record<string, unknown>, done: string) {
    setBusy(true);
    const r = await call({ id: o.id, ...body });
    setBusy(false);
    if (!r.ok) return say(r.message ?? "That didn't save. Try again.", true);
    onData(r.result);
    setNote("");
    setFixing(null);
    say(done);
  }

  return (
    <section className="sv-clock" aria-label="Time clock">
      <h4>Time clock</h4>
      {onThis && mine ? (
        <div className="sv-clock-on">
          <p>
            <strong>You are on the clock on this job</strong> since {clockTime(mine.started_at)} ({minutesText(stretchMinutes(mine, now))}).
          </p>
          <label>
            A note about what you did (optional)
            <input className="field" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
          </label>
          <button type="button" className="btn pos-main" disabled={busy} onClick={() => void send({ action: "service.clock.off", note }, "You are off the clock.")}>
            Clock off
          </button>
        </div>
      ) : working ? (
        mine ? (
          <div className="svr-acts">
            <p className="hint">You are on the clock on work order {code(mine.order_id)}.</p>
            <button type="button" className="btn" disabled={busy} onClick={() => void send({ action: "service.clock.on", switch: true }, "You are off that job and on the clock on this one.")}>
              Clock off that job and on this one
            </button>
          </div>
        ) : (
          <button type="button" className="btn" disabled={busy} onClick={() => void send({ action: "service.clock.on" }, "You are on the clock on this job.")}>
            Clock on this job
          </button>
        )
      ) : (
        <p className="hint">{o.status === "estimate" ? "Open the job to clock on it." : "This job is closed to the clock."}</p>
      )}

      {stretches.length > 0 && (
        <ul className="sv-clock-list">
          {stretches.map((c) => {
            const mins = stretchMinutes(c, now);
            const running = !c.stopped_at;
            return (
              <li key={c.id}>
                <span>
                  <strong>{c.user_name}</strong> · {clockTime(c.started_at)} to {running ? "now" : clockTime(c.stopped_at ?? "")} · {minutesText(mins)}
                  {running ? " · on the clock" : c.line_id !== null ? " · on the bill" : " · not on the bill yet"}
                  {c.note ? ` · ${c.note}` : ""}
                </span>
                {running && mins >= LONG_RUN_MINUTES && <span className="sv-late">On the clock a long time. Did they forget to clock off?</span>}
                {manager && running && c.user_id !== me.id && (
                  <button type="button" className="btn ghost" disabled={busy} onClick={() => void send({ action: "service.clock.off", user_id: c.user_id }, `${c.user_name} is off the clock.`)}>
                    Clock {c.user_name} off
                  </button>
                )}
                {manager && !running && c.line_id === null && (
                  <button type="button" className="btn ghost" onClick={() => setFixing({ id: c.id, started: isoToZoned(c.started_at, svc.clock.time_zone), stopped: isoToZoned(c.stopped_at ?? "", svc.clock.time_zone), why: "" })}>
                    Fix this time
                  </button>
                )}
                {fixing?.id === c.id && (
                  <fieldset className="pos-pay" disabled={busy}>
                    <legend>Fix {c.user_name}&apos;s time</legend>
                    <label>
                      Started
                      <input className="field" type="datetime-local" value={fixing.started} onChange={(e) => setFixing({ ...fixing, started: e.target.value })} />
                    </label>
                    <label>
                      Stopped
                      <input className="field" type="datetime-local" value={fixing.stopped} onChange={(e) => setFixing({ ...fixing, stopped: e.target.value })} />
                    </label>
                    <label>
                      Why is it being changed?
                      <input className="field" value={fixing.why} maxLength={200} onChange={(e) => setFixing({ ...fixing, why: e.target.value })} />
                    </label>
                    <p className="hint">The old times, the new ones, the reason and your name are kept on the record.</p>
                    <div className="svr-acts">
                      <button type="button" className="btn pos-main" onClick={() => void send({ action: "service.clock.fix", clock_id: c.id, started: fixing.started, stopped: fixing.stopped, why: fixing.why }, "The time is fixed.")}>
                        Save the time
                      </button>
                      <button type="button" className="btn ghost" onClick={() => setFixing(null)}>
                        Cancel
                      </button>
                    </div>
                  </fieldset>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {waiting.length > 0 && working && (
        <div className="svr-acts">
          <p className="hint">
            Not on the bill yet: {waiting.map((p) => `${p.user_name} ${minutesText(p.minutes)} (${p.hours} hr)`).join(", ")}. {ROUND_WORDS[svc.settings.clock_round_minutes]}
            {svc.settings.labor_rate_cents ? `, at ${money(svc.settings.labor_rate_cents)} an hour.` : "."}
          </p>
          <button type="button" className="btn" disabled={busy} onClick={() => void send({ action: "service.clock.bill" }, "The clocked time is on the job as labor.")}>
            Add clocked time as labor
          </button>
        </div>
      )}
    </section>
  );
}

/** Who is on the clock right now, for the top of the Service tab. */
export function OnTheClock({ svc, onOpen }: { svc: ServiceData; onOpen: (id: number) => void }) {
  if (!svc.clock.ready || svc.clock.running.length === 0) return null;
  const code = (orderId: number) => workOrderNumber(svc.locations.find((l) => l.id === svc.orders.find((x) => x.id === orderId)?.location_id)?.code ?? "", orderId);
  return (
    <div className="sv-clock">
      <h3>On the clock now ({svc.clock.running.length})</h3>
      <ul className="sv-clock-list">
        {svc.clock.running.map((c) => {
          const mins = stretchMinutes(c, svc.clock.now);
          return (
            <li key={c.id}>
              <span>
                <strong>{c.user_name}</strong> on {code(c.order_id)} since {clockTime(c.started_at)} ({minutesText(mins)})
              </span>
              {mins >= LONG_RUN_MINUTES && <span className="sv-late">On the clock a long time. Did they forget to clock off?</span>}
              <button type="button" className="btn ghost" onClick={() => onOpen(c.order_id)} aria-label={`Open work order ${code(c.order_id)}`}>
                Open the job
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
