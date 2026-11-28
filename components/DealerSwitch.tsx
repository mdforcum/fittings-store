"use client";
// "Who's using this?" for a shared scanner: tap your name, type your PIN, and
// the page carries on under your name. The same screen covers the page when a
// shared scanner has sat idle, so the next person says who they are first.
import { useEffect, useRef, useState } from "react";
import type { PortalData } from "@/app/api/dealer/route";
import { PIN_MAX, type Person } from "@/lib/pins";

type Reply = { ok: boolean; message?: string; data?: PortalData };
type Call = (body: Record<string, unknown>) => Promise<Reply>;

export default function DealerSwitch({
  people,
  locked,
  call,
  onSwitched,
  onClose,
  onSignOut,
}: {
  people: Person[];
  /** The scanner sat idle: the screen stays until someone gives a PIN or signs out. */
  locked: boolean;
  call: Call;
  onSwitched: (data: PortalData, name: string) => void;
  onClose: () => void;
  onSignOut: () => void;
}) {
  const [who, setWho] = useState<Person | null>(null);
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const ready = people.filter((p) => p.has_pin);
  const without = people.filter((p) => !p.has_pin);

  useEffect(() => {
    if (who) input.current?.focus();
    else box.current?.querySelector<HTMLElement>("button")?.focus();
  }, [who]);
  useEffect(() => {
    if (locked) return;
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [locked, onClose]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!who || busy) return;
    if (!pin) return setError("Type your PIN.");
    setBusy(true);
    setError("");
    const r = await call({ action: "pin.switch", user_id: who.id, pin });
    setBusy(false);
    setPin("");
    if (r.ok && r.data) return onSwitched(r.data, who.name);
    setError(r.message ?? "That didn't go through. Try again.");
    input.current?.focus();
  }

  return (
    <div className={`sw-back${locked ? " sw-locked" : ""}`}>
      <div className="sw card" role="dialog" aria-modal="true" aria-labelledby="sw-title" ref={box}>
        <h2 id="sw-title">Who&apos;s using this?</h2>
        {!who ? (
          <>
            <p className="sub">
              {locked ? "This scanner sat idle. Tap your name and type your PIN to carry on." : "Tap your name and type your PIN. What you do next is kept under your name."}
            </p>
            {ready.length > 0 ? (
              <ul className="sw-people">
                {ready.map((p) => (
                  <li key={p.id}>
                    <button
                      type="button"
                      className="btn ghost"
                      onClick={() => {
                        setWho(p);
                        setError("");
                      }}
                    >
                      <span>{p.name}</span>
                      <span className="hint">
                        {p.role}
                        {p.me ? " · signed in now" : ""}
                        {p.locked ? " · PIN locked for now" : ""}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="empty">Nobody has a PIN yet. Each person signs in with their email and password once, then sets a PIN on Home.</p>
            )}
            {ready.length > 0 && without.length > 0 && (
              <p className="hint">
                No PIN yet: {without.map((p) => p.name).join(", ")}. They sign in with their email and password once, then set a PIN on Home.
              </p>
            )}
            <div className="inline">
              {!locked && (
                <button type="button" className="btn ghost" onClick={onClose}>
                  Cancel
                </button>
              )}
              {locked && (
                <button type="button" className="btn ghost" onClick={onSignOut}>
                  Sign out
                </button>
              )}
            </div>
          </>
        ) : (
          <form onSubmit={submit} className="sw-form">
            <label htmlFor="sw-pin">
              PIN for {who.name}
              <input
                id="sw-pin"
                ref={input}
                type="password"
                inputMode="numeric"
                pattern="[0-9]*"
                autoComplete="off"
                maxLength={PIN_MAX}
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
              />
            </label>
            {error && (
              <p className="err" role="alert">
                {error}
              </p>
            )}
            <div className="inline">
              <button type="submit" className="btn" disabled={busy}>
                {busy ? "Checking…" : who.me ? `Carry on as ${who.name}` : `Switch to ${who.name}`}
              </button>
              <button
                type="button"
                className="btn ghost"
                onClick={() => {
                  setWho(null);
                  setPin("");
                  setError("");
                }}
              >
                Pick someone else
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
