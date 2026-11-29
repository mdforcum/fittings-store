"use client";
// The rest of a customer's record: the people who buy for them, the machines
// they run, notes, and what they have bought. Anyone at the counter can add
// to it; only a manager says who may charge to the account.
import { useCallback, useEffect, useState } from "react";
import { money, saleNumber } from "@/lib/pos";
import { RECORDS_NOT_SET_UP, machineName, type Contact, type CustomerRecord, type Machine } from "@/lib/pos-records";
import { STATUS_WORDS, machineName as jobMachine, workOrderNumber, type WorkOrder } from "@/lib/service";
import { dayText, type Call, type Me, type PosData } from "./types";

type CDraft = { id: string | null; name: string; role: string; phone: string; email: string; can_charge: boolean; active: boolean };
type MDraft = { id: string | null; make: string; model: string; year: string; serial: string; nickname: string; hours: string; note: string; active: boolean };

export default function CustomerRecords({ customerId, pos, me, call, onOpenSale }: { customerId: string; pos: PosData; me: Me; call: Call; onOpenSale: (id: number) => void }) {
  const [rec, setRec] = useState<CustomerRecord | null>(null);
  const [contact, setContact] = useState<CDraft | null>(null);
  const [machine, setMachine] = useState<MDraft | null>(null);
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null);
  // Work orders for this customer. Null until loaded, or when service isn't switched on.
  const [jobs, setJobs] = useState<WorkOrder[] | null>(null);

  const load = useCallback(async () => {
    const r = await call({ action: "pos.customer.get", customer_id: customerId });
    if (r.ok && r.result?.record) setRec(r.result.record as CustomerRecord);
    else setNote({ text: r.message ?? "This customer's record could not be loaded. Try again.", bad: true });
    const s = await call({ action: "service.history", customer_id: customerId });
    setJobs(s.ok && Array.isArray(s.result?.jobs) ? (s.result.jobs as WorkOrder[]) : null);
  }, [call, customerId]);
  useEffect(() => {
    const t = setTimeout(() => void load(), 0);
    return () => clearTimeout(t);
  }, [load]);

  async function send(body: Record<string, unknown>, done: string) {
    setBusy(true);
    const r = await call({ ...body, customer_id: customerId });
    setBusy(false);
    if (!r.ok || !r.result?.record) return setNote({ text: r.message ?? "That didn't save. Try again.", bad: true });
    setRec(r.result.record as CustomerRecord);
    setContact(null);
    setMachine(null);
    setBody("");
    setNote({ text: done, bad: false });
  }

  if (!rec) return <p className={note?.bad ? "err" : "hint"}>{note?.text ?? "Loading the rest of this customer's record…"}</p>;
  const code = (locId: string) => pos.locations.find((l) => l.id === locId)?.code ?? "";
  const inList = (id: number) => pos.sales.some((s) => s.id === id);
  const cDraft = (c: Contact | null): CDraft => ({ id: c?.id ?? null, name: c?.name ?? "", role: c?.role ?? "", phone: c?.phone ?? "", email: c?.email ?? "", can_charge: c?.can_charge ?? false, active: c?.active ?? true });
  const mDraft = (m: Machine | null): MDraft => ({ id: m?.id ?? null, make: m?.make ?? "", model: m?.model ?? "", year: m?.year ? String(m.year) : "", serial: m?.serial ?? "", nickname: m?.nickname ?? "", hours: m?.hours === null || m?.hours === undefined ? "" : String(m.hours), note: m?.note ?? "", active: m?.active ?? true });

  return (
    <div className="pos-records">
      {note && (
        <p className={note.bad ? "err" : "po-saved"} role={note.bad ? "alert" : "status"}>
          {note.text}
        </p>
      )}
      {!rec.ready && <p className="empty">{RECORDS_NOT_SET_UP}</p>}

      {rec.ready && (
        <>
          <h4>People who buy for them</h4>
          {rec.contacts.length === 0 && !contact && <p className="hint">Nobody added yet. Add the people who pick up parts, and who may charge to the account.</p>}
          <ul className="pos-list">
            {rec.contacts.map((c) => (
              <li key={c.id} className="pos-rate">
                <strong>
                  {c.name}
                  {c.role ? ` · ${c.role}` : ""}
                  {c.active ? "" : " (no longer buys for them)"}
                </strong>
                <span className="hint">{[c.phone, c.email, c.can_charge ? "May charge to the account" : "Pays at the counter"].filter(Boolean).join(" · ")}</span>
                <button type="button" className="btn ghost" onClick={() => { setContact(cDraft(c)); setNote(null); }}>
                  Change
                </button>
              </li>
            ))}
          </ul>
          {contact ? (
            <fieldset className="pos-pay">
              <legend>{contact.id ? "Change this person" : "Add a person"}</legend>
              <label>
                Name
                <input className="field" value={contact.name} maxLength={120} onChange={(e) => setContact({ ...contact, name: e.target.value })} />
              </label>
              <label>
                Who they are (optional), like son or hired man
                <input className="field" value={contact.role} maxLength={80} onChange={(e) => setContact({ ...contact, role: e.target.value })} />
              </label>
              <label>
                Phone (optional)
                <input className="field" inputMode="tel" value={contact.phone} maxLength={40} onChange={(e) => setContact({ ...contact, phone: e.target.value })} />
              </label>
              <label>
                Email (optional)
                <input className="field" inputMode="email" value={contact.email} maxLength={160} onChange={(e) => setContact({ ...contact, email: e.target.value })} />
              </label>
              {me.manager ? (
                <label className="pos-check">
                  <input type="checkbox" checked={contact.can_charge} onChange={(e) => setContact({ ...contact, can_charge: e.target.checked })} />
                  <span>May charge to this customer&apos;s account</span>
                </label>
              ) : (
                <p className="hint">A manager says who may charge to the account.</p>
              )}
              {contact.id && (
                <label className="pos-check">
                  <input type="checkbox" checked={contact.active} onChange={(e) => setContact({ ...contact, active: e.target.checked })} />
                  <span>Still buys for this customer</span>
                </label>
              )}
              <div className="inline">
                <button
                  type="button"
                  className="btn"
                  disabled={busy}
                  onClick={() =>
                    void send(
                      { action: "pos.contact.save", id: contact.id, contact: { name: contact.name, role: contact.role, phone: contact.phone, email: contact.email, active: contact.active, ...(me.manager ? { can_charge: contact.can_charge } : {}) } },
                      `${contact.name.trim()} is saved.`,
                    )
                  }
                >
                  Save person
                </button>
                <button type="button" className="btn ghost" onClick={() => setContact(null)}>
                  Cancel
                </button>
              </div>
            </fieldset>
          ) : (
            <button type="button" className="btn ghost" onClick={() => { setContact(cDraft(null)); setNote(null); }}>
              Add a person
            </button>
          )}

          <h4>Machines they run</h4>
          {rec.machines.length === 0 && !machine && <p className="hint">No machines yet. Add them so parts and service can be matched to the machine.</p>}
          <ul className="pos-list">
            {rec.machines.map((m) => (
              <li key={m.id} className="pos-rate">
                <strong>
                  {machineName(m)}
                  {m.active ? "" : " (no longer theirs)"}
                </strong>
                <span className="hint">{[m.serial ? `Serial ${m.serial}` : "", m.hours !== null ? `${m.hours} hours${m.hours_on ? ` as of ${dayText(m.hours_on)}` : ""}` : "", m.note].filter(Boolean).join(" · ") || "No serial number or hours yet."}</span>
                <button type="button" className="btn ghost" onClick={() => { setMachine(mDraft(m)); setNote(null); }}>
                  Change
                </button>
              </li>
            ))}
          </ul>
          {machine ? (
            <fieldset className="pos-pay">
              <legend>{machine.id ? "Change this machine" : "Add a machine"}</legend>
              <label>
                Make (optional)
                <input className="field" value={machine.make} maxLength={80} onChange={(e) => setMachine({ ...machine, make: e.target.value })} />
              </label>
              <label>
                Model
                <input className="field" value={machine.model} maxLength={120} onChange={(e) => setMachine({ ...machine, model: e.target.value })} />
              </label>
              <label>
                Year (optional)
                <input className="field" inputMode="numeric" value={machine.year} maxLength={4} onChange={(e) => setMachine({ ...machine, year: e.target.value.replace(/\D/g, "") })} />
              </label>
              <label>
                Serial number (optional)
                <input className="field" value={machine.serial} maxLength={60} autoCapitalize="characters" onChange={(e) => setMachine({ ...machine, serial: e.target.value })} />
              </label>
              <label>
                What they call it (optional), like loader tractor
                <input className="field" value={machine.nickname} maxLength={80} onChange={(e) => setMachine({ ...machine, nickname: e.target.value })} />
              </label>
              <label>
                Hours on it today (optional)
                <input className="field" inputMode="decimal" value={machine.hours} maxLength={9} onChange={(e) => setMachine({ ...machine, hours: e.target.value.replace(/[^\d.]/g, "") })} />
              </label>
              <label>
                Note (optional)
                <input className="field" value={machine.note} maxLength={300} onChange={(e) => setMachine({ ...machine, note: e.target.value })} />
              </label>
              {machine.id && (
                <label className="pos-check">
                  <input type="checkbox" checked={machine.active} onChange={(e) => setMachine({ ...machine, active: e.target.checked })} />
                  <span>They still have this machine</span>
                </label>
              )}
              <div className="inline">
                <button
                  type="button"
                  className="btn"
                  disabled={busy}
                  onClick={() => void send({ action: "pos.machine.save", id: machine.id, machine: { make: machine.make, model: machine.model, year: machine.year, serial: machine.serial, nickname: machine.nickname, hours: machine.hours, note: machine.note, active: machine.active } }, "The machine is saved.")}
                >
                  Save machine
                </button>
                <button type="button" className="btn ghost" onClick={() => setMachine(null)}>
                  Cancel
                </button>
              </div>
            </fieldset>
          ) : (
            <button type="button" className="btn ghost" onClick={() => { setMachine(mDraft(null)); setNote(null); }}>
              Add a machine
            </button>
          )}

          <h4>Notes</h4>
          <label htmlFor="pos-note-body">Add a note (it can&apos;t be changed later)</label>
          <textarea id="pos-note-body" className="field" rows={2} maxLength={1000} value={body} onChange={(e) => setBody(e.target.value)} />
          <button type="button" className="btn ghost" disabled={busy || !body.trim()} onClick={() => void send({ action: "pos.note.add", body }, "The note is saved.")}>
            Save note
          </button>
          {rec.notes.length > 0 && (
            <ul className="pos-list">
              {rec.notes.map((n) => (
                <li key={n.id} className="pos-rate">
                  <span>{n.body}</span>
                  <span className="hint">
                    {n.by_name}, {new Date(n.created_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      {jobs && (
        <>
          <h4>Repair history</h4>
          {jobs.length === 0 ? (
            <p className="hint">No work orders yet. Write one up on the Service tab.</p>
          ) : (
            <ul className="pos-list">
              {jobs.map((j) => (
                <li key={j.id} className="pos-rate">
                  <strong>
                    {workOrderNumber(code(j.location_id), j.id)} · {dayText(j.created_at.slice(0, 10))} · {STATUS_WORDS[j.status]}
                  </strong>
                  <span>{[jobMachine(j), j.machine_serial ? `serial ${j.machine_serial}` : "", j.hours_in !== null ? `${j.hours_in.toLocaleString("en-US")} hours` : ""].filter(Boolean).join(" · ") || "No machine written down"}</span>
                  <span className="hint">
                    {j.complaint}
                    {j.correction ? ` Done: ${j.correction}` : ""}
                  </span>
                  <span className="hint">{money(j.subtotal_cents)} before tax</span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      <h4>What they have bought</h4>
      {rec.history.sales === 0 ? (
        <p className="hint">No counter sales yet.</p>
      ) : (
        <>
          <p>
            {rec.history.sales} sale{rec.history.sales === 1 ? "" : "s"}, {money(rec.history.total_cents)} in all, from {dayText(rec.history.first)} to {dayText(rec.history.last)}.
          </p>
          <ul className="pos-list">
            {rec.history.recent.map((b) => (
              <li key={b.id}>
                <button type="button" className="btn ghost" disabled={!inList(b.id)} onClick={() => onOpenSale(b.id)}>
                  <span>
                    {saleNumber(code(b.location_id), b.id)} · {dayText(b.sold_on)}
                  </span>
                  <span className={b.voided ? "err" : "hint"}>
                    {money(b.total_cents)} · {b.voided ? "Void" : b.owed_cents > 0 ? `Owes ${money(b.owed_cents)}` : "Paid"}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
