"use client";
// A named back-office login changes its own password.
import { useState } from "react";
import type { Act, Say } from "../Admin";
import { MIN_PASSWORD } from "@/lib/password-rules";

export default function MyPassword({ act, say, onClose }: { act: Act; say: Say; onClose: () => void }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [busy, setBusy] = useState(false);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (next.length < MIN_PASSWORD) return say(`Use at least ${MIN_PASSWORD} characters.`, true);
    setBusy(true);
    const r = await act("me.password", { current, next });
    setBusy(false);
    if (!r) return;
    say("Password changed. Other devices are signed out; this one stays signed in.");
    onClose();
  }
  return (
    <form onSubmit={save} className="card my-password">
      <h2>Change my password</h2>
      <div className="two">
        <label htmlFor="mp-cur">
          Your password now
          <input id="mp-cur" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />
        </label>
        <label htmlFor="mp-new">
          New password <span className="hint">(at least {MIN_PASSWORD} characters)</span>
          <input id="mp-new" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />
        </label>
      </div>
      <p className="hint">Changing it signs you out on every other device.</p>
      <div className="inline">
        <button type="submit" className="btn" disabled={busy}>
          {busy ? "Saving…" : "Save new password"}
        </button>
        <button type="button" className="btn ghost" onClick={onClose}>
          Cancel
        </button>
      </div>
    </form>
  );
}
