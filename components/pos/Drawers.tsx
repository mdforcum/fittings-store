"use client";
// Cash drawer: open with a counted start, see what should be in it, put cash
// in or take it out with a reason, then count and close. A manager checks
// each close. Rules are in lib/pos-drawers.ts and supabase/add-pos-drawers.sql.
import { useState } from "react";
import { money, parseMoney } from "@/lib/pos";
import { DENOMS, DRAWERS_NOT_SET_UP, MOVE_DONE, MOVE_KINDS, MOVE_WORDS, countTotal, overShort, overShortText, type Drawer, type MoveKind } from "@/lib/pos-drawers";
import type { Call, Me, PosData } from "./types";

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "");

export default function Drawers({ pos, me, myId, call, onData }: { pos: PosData; me: Me; myId: string; call: Call; onData: (r: Record<string, unknown>) => void }) {
  const [loc, setLoc] = useState(pos.locations[0]?.id ?? "");
  const [start, setStart] = useState("");
  const [label, setLabel] = useState("");
  const [move, setMove] = useState<{ id: number; kind: MoveKind; amount: string; reason: string } | null>(null);
  const [closing, setClosing] = useState<{ id: number; counts: Record<number, string>; total: string; byCoin: boolean; note: string } | null>(null);
  const [checkNote, setCheckNote] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null);

  if (!pos.drawer_ready) return <p className="empty">{DRAWERS_NOT_SET_UP}</p>;

  const shopName = (id: string) => pos.locations.find((l) => l.id === id)?.name ?? "";
  const open = pos.drawers.filter((d) => !d.closed);
  const mine = open.find((d) => d.location_id === loc && d.opened_by === myId) ?? null;
  // A manager also works other people's open drawers.
  const shownOpen = open.filter((d) => d.location_id === loc && (d.opened_by === myId || me.manager));
  const closed = pos.drawers.filter((d) => d.closed);

  async function send(body: Record<string, unknown>, done: (r: Record<string, unknown>) => string) {
    setBusy(true);
    const r = await call(body);
    setBusy(false);
    if (!r.ok || !r.result) return setNote({ text: r.message ?? "That didn't save. Try again.", bad: true });
    onData(r.result);
    setMove(null);
    setClosing(null);
    setStart("");
    setLabel("");
    setNote({ text: done(r.result), bad: false });
  }

  const card = (d: Drawer) => {
    const counted = closing?.id === d.id ? (closing.byCoin ? countTotal(closing.counts) : parseMoney(closing.total)) : null;
    const off = counted === null ? null : counted - d.expected_cents;
    return (
      <li key={d.id} className="pos-rate">
        <strong>
          {d.label || "Cash drawer"} · {d.opened_by === myId ? "yours" : d.opened_by_name}
        </strong>
        <span className="hint">Opened {when(d.opened_at)} with {money(d.start_cents)}</span>
        <dl className="pos-totals">
          <div>
            <dt>Started with</dt>
            <dd>{money(d.start_cents)}</dd>
          </div>
          <div>
            <dt>Cash taken</dt>
            <dd>{money(d.cash_cents)}</dd>
          </div>
          {d.moves.map((m) => (
            <div key={m.id}>
              <dt>
                {MOVE_DONE[m.kind]}: {m.reason} ({m.by_name})
              </dt>
              <dd>{money(m.kind === "paid_in" ? m.amount_cents : -m.amount_cents)}</dd>
            </div>
          ))}
          <div className="pos-total">
            <dt>Should be in the drawer now</dt>
            <dd>{money(d.expected_cents)}</dd>
          </div>
        </dl>
        {move?.id !== d.id && closing?.id !== d.id && (
          <div className="inline">
            <button type="button" className="btn pos-main" onClick={() => { setClosing({ id: d.id, counts: {}, total: "", byCoin: false, note: "" }); setNote(null); }}>
              Count and close
            </button>
            <button type="button" className="btn ghost" onClick={() => { setMove({ id: d.id, kind: "paid_out", amount: "", reason: "" }); setNote(null); }}>
              Put cash in or take it out
            </button>
          </div>
        )}
        {move?.id === d.id && (
          <fieldset className="pos-pay">
            <legend>Cash in or out</legend>
            <div className="pos-kinds" role="group" aria-label="What the cash is doing">
              {MOVE_KINDS.map((k) => (
                <button key={k} type="button" className={move.kind === k ? "btn" : "btn ghost"} aria-pressed={move.kind === k} onClick={() => setMove({ ...move, kind: k })}>
                  {MOVE_WORDS[k]}
                </button>
              ))}
            </div>
            <label>
              Amount
              <input className="field" inputMode="decimal" value={move.amount} onChange={(e) => setMove({ ...move, amount: e.target.value })} />
            </label>
            <label>
              What it is for
              <input className="field" maxLength={200} value={move.reason} onChange={(e) => setMove({ ...move, reason: e.target.value })} />
            </label>
            <div className="inline">
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={() => {
                  const cents = parseMoney(move.amount);
                  if (!cents) return setNote({ text: "Enter the amount in dollars and cents.", bad: true });
                  void send({ action: "pos.drawer.move", drawer_id: d.id, kind: move.kind, amount_cents: cents, reason: move.reason }, () => `${MOVE_DONE[move.kind]}: ${money(cents)}.`);
                }}
              >
                Save
              </button>
              <button type="button" className="btn ghost" onClick={() => setMove(null)}>
                Cancel
              </button>
            </div>
          </fieldset>
        )}
        {closing?.id === d.id && (
          <fieldset className="pos-pay">
            <legend>Count the drawer</legend>
            <label className="pos-check">
              <input type="checkbox" checked={closing.byCoin} onChange={(e) => setClosing({ ...closing, byCoin: e.target.checked })} />
              <span>Count by bills and coins</span>
            </label>
            {closing.byCoin ? (
              <div className="pos-denoms">
                {DENOMS.map((x) => (
                  <label key={x.cents}>
                    {x.label}
                    <input className="field" inputMode="numeric" value={closing.counts[x.cents] ?? ""} onChange={(e) => setClosing({ ...closing, counts: { ...closing.counts, [x.cents]: e.target.value.replace(/\D/g, "") } })} />
                  </label>
                ))}
              </div>
            ) : (
              <label>
                Cash in the drawer
                <input className="field" inputMode="decimal" value={closing.total} onChange={(e) => setClosing({ ...closing, total: e.target.value })} />
              </label>
            )}
            {counted !== null && off !== null && (
              <p className={off === 0 ? "po-saved" : "pos-change"} role="status">
                Counted {money(counted)}. Should be {money(d.expected_cents)}. {overShortText(off)}.
              </p>
            )}
            {off !== null && off !== 0 && (
              <label>
                Why it is off (count again first)
                <input className="field" maxLength={200} value={closing.note} onChange={(e) => setClosing({ ...closing, note: e.target.value })} />
              </label>
            )}
            <div className="inline">
              <button
                type="button"
                className="btn pos-main"
                disabled={busy}
                onClick={() => {
                  if (counted === null) return setNote({ text: "Count the cash in the drawer and enter it.", bad: true });
                  void send({ action: "pos.drawer.close", drawer_id: d.id, counted_cents: counted, note: closing.note }, (r) => `Drawer closed. ${overShortText(Number((r.closed as { over_short_cents?: number } | undefined)?.over_short_cents ?? 0))}. A manager will check it.`);
                }}
              >
                Close the drawer
              </button>
              <button type="button" className="btn ghost" onClick={() => setClosing(null)}>
                Keep it open
              </button>
            </div>
          </fieldset>
        )}
      </li>
    );
  };

  return (
    <div className="pos-step">
      <h3>Cash drawer</h3>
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
      {note && (
        <p className={note.bad ? "err" : "po-saved"} role={note.bad ? "alert" : "status"}>
          {note.text}
        </p>
      )}
      {shownOpen.length > 0 && <ul className="pos-list">{shownOpen.map(card)}</ul>}
      {!mine && (
        <fieldset className="pos-pay">
          <legend>Open a drawer</legend>
          <p className="hint">Count the cash you are starting with. Cash you take goes in your own open drawer. If you have none and the shop has just one open, it goes in that one.</p>
          <label>
            Cash you are starting with
            <input className="field" inputMode="decimal" value={start} onChange={(e) => setStart(e.target.value)} />
          </label>
          <label>
            Name for this drawer (optional)
            <input className="field" maxLength={60} value={label} placeholder="Front counter" onChange={(e) => setLabel(e.target.value)} />
          </label>
          <button
            type="button"
            className="btn pos-main"
            disabled={busy}
            onClick={() => {
              const cents = parseMoney(start);
              if (cents === null) return setNote({ text: "Count the cash you are starting with and enter it.", bad: true });
              void send({ action: "pos.drawer.open", location_id: loc, start_cents: cents, label }, () => `Your drawer is open with ${money(cents)}.`);
            }}
          >
            Open my drawer
          </button>
        </fieldset>
      )}

      <h3>Closed drawers</h3>
      {closed.length === 0 ? (
        <p className="empty">No closed drawers yet.</p>
      ) : (
        <ul className="pos-list">
          {closed.map((d) => {
            const off = overShort(d) ?? 0;
            return (
              <li key={d.id} className="pos-rate">
                <strong>
                  {d.label || "Cash drawer"} · {d.opened_by_name}
                  {pos.locations.length > 1 ? ` · ${shopName(d.location_id)}` : ""}
                </strong>
                <span>
                  Closed {when(d.closed_at)} by {d.closed_by_name}. Should be {money(d.expected_cents)}, counted {money(d.counted_cents ?? 0)}.
                </span>
                <span className={off === 0 ? "" : "err"}>
                  {overShortText(off)}
                  {d.close_note ? `: ${d.close_note}` : ""}
                </span>
                {d.checked ? (
                  <span className="hint">
                    Checked by {d.checked_by}
                    {d.check_note ? `: ${d.check_note}` : ""}
                  </span>
                ) : me.manager ? (
                  <>
                    <label htmlFor={`pos-dc-${d.id}`}>Note on your check (optional)</label>
                    <input id={`pos-dc-${d.id}`} className="field" maxLength={200} value={checkNote[d.id] ?? ""} onChange={(e) => setCheckNote({ ...checkNote, [d.id]: e.target.value })} />
                    <button type="button" className="btn" disabled={busy} onClick={() => void send({ action: "pos.drawer.check", drawer_id: d.id, note: checkNote[d.id] ?? "" }, () => "Marked as checked.")}>
                      Mark as checked
                    </button>
                  </>
                ) : (
                  <span className="hint">Waiting for a manager&apos;s check.</span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
