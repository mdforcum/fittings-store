"use client";
// Home: change your own password. The current one is asked for, every other
// device is signed out, and the scanner PIN has to be set again.
import { useState } from "react";
import type { PortalData } from "@/app/api/dealer/route";
import { MIN_PASSWORD } from "@/lib/password-rules";

type Reply = { ok: boolean; message?: string; data?: PortalData };
type Call = (body: Record<string, unknown>) => Promise<Reply>;

export default function DealerPassword({ call, onData, hasPin }: { call: Call; onData: (d: PortalData) => void; hasPin: boolean }) {
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (next.length < MIN_PASSWORD) return setNote({ text: `Use at least ${MIN_PASSWORD} characters.`, bad: true });
    setBusy(true);
    const r = await call({ action: "password.change", current, next });
    setBusy(false);
    if (r.ok && r.data) {
      onData(r.data);
      setCurrent("");
      setNext("");
      setOpen(false);
      return setNote({ text: `Password changed. Other devices are signed out; this one stays signed in.${hasPin ? " Your scanner PIN was cleared: set it again below." : ""}`, bad: false });
    }
    setNote({ text: r.message ?? "The password didn't save. Try again.", bad: true });
  }

  return (
    <section aria-labelledby="dh-password">
      <h2 id="dh-password">Your password</h2>
      <div className="card dh-pins">
        {note && (
          <p className={note.bad ? "err" : "ok"} role={note.bad ? "alert" : "status"}>
            {note.text}
          </p>
        )}
        {!open ? (
          <button type="button" className="btn ghost" onClick={() => setOpen(true)}>
            Change my password
          </button>
        ) : (
          <form onSubmit={save} className="dh-pin-form">
            <label htmlFor="dh-pw-cur">
              Your password now
              <input id="dh-pw-cur" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />
            </label>
            <label htmlFor="dh-pw-new">
              New password (at least {MIN_PASSWORD} characters)
              <input id="dh-pw-new" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />
            </label>
            <p className="hint">Changing it signs you out on every other device{hasPin ? " and clears your scanner PIN" : ""}.</p>
            <div className="inline">
              <button type="submit" className="btn ghost" disabled={busy}>
                {busy ? "Saving…" : "Save new password"}
              </button>
              <button
                type="button"
                className="btn ghost"
                onClick={() => {
                  setOpen(false);
                  setCurrent("");
                  setNext("");
                }}
              >
                Cancel
              </button>
            </div>
          </form>
        )}
      </div>
    </section>
  );
}
