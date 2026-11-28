"use client";
// Home's PIN card: set or remove your own PIN, tell this device it is a shared
// scanner, and (for a manager) clear a PIN someone has forgotten.
import { useState } from "react";
import type { PortalData } from "@/app/api/dealer/route";
import { PIN_MAX, pinMin, pinProblem } from "@/lib/pins";

type Reply = { ok: boolean; message?: string; data?: PortalData };
type Call = (body: Record<string, unknown>) => Promise<Reply>;

export default function DealerPins({
  data,
  call,
  onData,
  shared,
  setShared,
}: {
  data: PortalData;
  call: Call;
  onData: (d: PortalData) => void;
  shared: boolean;
  setShared: (on: boolean) => void;
}) {
  const me = data.pins.people.find((p) => p.me);
  const manager = data.me.role === "manager";
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState("");
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null);
  const min = pinMin(data.me.role);
  const idle = data.pins.idle_minutes;

  async function send(key: string, body: Record<string, unknown>, okText: string) {
    setBusy(key);
    const r = await call(body);
    setBusy("");
    if (r.ok && r.data) {
      onData(r.data);
      setNote({ text: okText, bad: false });
      return true;
    }
    setNote({ text: r.message ?? "That didn't save. Try again.", bad: true });
    return false;
  }
  async function save(e: React.FormEvent) {
    e.preventDefault();
    const problem = pinProblem(pin, data.me.role);
    if (problem) return setNote({ text: problem, bad: true });
    if (!password) return setNote({ text: "Type your password, so we know it's you.", bad: true });
    if (await send("set", { action: "pin.set", password, pin }, "PIN saved. On a shared scanner, tap Switch person, then your name.")) {
      setPassword("");
      setPin("");
      setOpen(false);
    }
  }
  const others = data.pins.people.filter((p) => !p.me && p.has_pin);

  return (
    <section aria-labelledby="dh-pins">
      <h2 id="dh-pins">Shared scanners and PINs</h2>
      <div className="card dh-pins">
        <p>
          {me?.has_pin ? "You have a PIN." : "You have no PIN yet."} With a PIN, you take over a shared scanner by tapping <b>Switch person</b>, your name and your
          PIN, so your work is kept under your name.
        </p>
        {!open ? (
          <div className="inline">
            <button type="button" className="btn ghost" onClick={() => setOpen(true)}>
              {me?.has_pin ? "Change my PIN" : "Set my PIN"}
            </button>
            {me?.has_pin && (
              <button type="button" className="btn ghost" disabled={!!busy} onClick={() => void send("mine", { action: "pin.clear" }, "Your PIN is removed.")}>
                Remove my PIN
              </button>
            )}
          </div>
        ) : (
          <form onSubmit={save} className="dh-pin-form">
            <label htmlFor="dh-pin-pw">
              Your password
              <input id="dh-pin-pw" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
            </label>
            <label htmlFor="dh-pin-new">
              New PIN ({min} to {PIN_MAX} numbers)
              <input
                id="dh-pin-new"
                type="password"
                inputMode="numeric"
                pattern="[0-9]*"
                autoComplete="off"
                maxLength={PIN_MAX}
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
              />
            </label>
            <p className="hint">
              Pick numbers only you know. The password is asked so nobody else can set a PIN in your name.
              {manager ? " A manager's PIN is longer because a manager can approve counts and override checks." : ""}
            </p>
            <div className="inline">
              <button type="submit" className="btn ghost" disabled={!!busy}>
                {busy === "set" ? "Saving…" : "Save PIN"}
              </button>
              <button
                type="button"
                className="btn ghost"
                onClick={() => {
                  setOpen(false);
                  setPassword("");
                  setPin("");
                }}
              >
                Cancel
              </button>
            </div>
          </form>
        )}
        {note && (
          <p className={note.bad ? "err" : "ok"} role={note.bad ? "alert" : "status"}>
            {note.text}
          </p>
        )}
        <label className="dh-shared">
          <input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} /> This device is a shared scanner
        </label>
        <p className="hint">
          {idle > 0
            ? `A shared scanner asks who is using it after ${idle} minute${idle === 1 ? "" : "s"} without a tap. Leave this off on your own phone.`
            : "Your shop has the idle question turned off, so a shared scanner only changes hands when someone taps Switch person."}
        </p>
        {manager && others.length > 0 && (
          <>
            <h3>Clear a forgotten PIN</h3>
            <ul className="home-list dh-pin-people">
              {others.map((p) => (
                <li key={p.id}>
                  <span>
                    {p.name} <span className="hint">· {p.role}{p.locked ? " · locked for now after wrong tries" : ""}</span>
                  </span>
                  <button type="button" className="btn ghost" disabled={!!busy} onClick={() => void send(`c${p.id}`, { action: "pin.clear", user_id: p.id }, `${p.name}'s PIN is cleared. They set a new one with their password.`)}>
                    {busy === `c${p.id}` ? "Clearing…" : `Clear ${p.name}'s PIN`}
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </section>
  );
}
