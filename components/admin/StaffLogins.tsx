"use client";
// Settings: a login for each of Backroad Iron's own people, and the record of
// who did what in the back office. Only the owner password manages the
// logins; a manager can read the record.
import { useCallback, useEffect, useState } from "react";
import type { Act, Say } from "../Admin";
import { MIN_PASSWORD } from "@/lib/password-rules";
import { staffEventText, type Me, type StaffEvent } from "@/lib/staff";
import type { StaffLogin } from "@/lib/staff-server";

export default function StaffLogins({ me, act, say }: { me: Me; act: Act; say: Say }) {
  const owner = me.role === "owner";
  const [users, setUsers] = useState<StaffLogin[] | null>(null);
  const [ready, setReady] = useState(true);
  const [events, setEvents] = useState<StaffEvent[] | null>(null);
  const [f, setF] = useState({ email: "", name: "", password: "", role: "staff" });
  const [busy, setBusy] = useState("");

  const load = useCallback(async () => {
    const r = await act("staff.list");
    if (!r) return;
    setReady(r.ready === true);
    setUsers((r.users as StaffLogin[]) ?? []);
  }, [act]);
  useEffect(() => {
    if (!owner) return;
    const t = setTimeout(() => void load(), 0);
    return () => clearTimeout(t);
  }, [owner, load]);

  async function send(key: string, action: string, payload: Record<string, unknown>, okText: string) {
    setBusy(key);
    const r = await act(action, payload);
    setBusy("");
    if (!r) return false;
    say(okText);
    await load();
    return true;
  }
  async function add(e: React.FormEvent) {
    e.preventDefault();
    const reset = users?.some((u) => u.email === f.email.trim().toLowerCase());
    if (await send("save", "staff.save", f, reset ? `New password set for ${f.email}. Tell them in person or by phone.` : `Login added for ${f.email}. Tell them the password in person or by phone.`)) {
      setF({ email: "", name: "", password: "", role: "staff" });
    }
  }
  async function showRecord() {
    if (events) return setEvents(null);
    const r = await act("staff.activity");
    if (r) setEvents((r.events as StaffEvent[]) ?? []);
  }

  return (
    <div className="card staff-logins">
      <h2>Back-office logins</h2>
      <p className="hint">
        Give each person their own login, so the record shows who did what. <b>Staff</b> do the day&apos;s work: orders, labels, the counter, stock, the catalog
        and the shelf map. A <b>manager</b> can also do refunds and returns, statements, settings and dealers. Only the owner password can add, change or
        turn off these logins.
      </p>
      {!owner && <p className="hint">You&apos;re signed in as {me.name}. Sign in with the owner password to manage logins.</p>}
      {owner && !ready && (
        <p className="err" role="alert">
          Named logins need a database change first: run supabase/add-staff-logins.sql in the Supabase SQL Editor.
        </p>
      )}
      {owner && ready && users && (
        <>
          {users.length === 0 && <p className="hint">No logins yet. Everyone is using the owner password.</p>}
          <ul className="loc-list">
            {users.map((u) => (
              <li key={u.id} className="inline">
                <span>
                  {u.name ? `${u.name}, ` : ""}
                  <span className="mono">{u.email}</span>
                </span>
                <span className={`pill ${u.disabled ? "muted" : "ok"}`}>{u.disabled ? "Off" : u.last_login_at ? "Signed in before" : "Not signed in yet"}</span>
                <select aria-label={`Role for ${u.name || u.email}`} value={u.role} disabled={!!busy} onChange={(e) => void send(`r${u.id}`, "staff.role", { user_id: u.id, role: e.target.value }, `${u.name || u.email} is now ${e.target.value === "manager" ? "a manager" : "staff"}.`)}>
                  <option value="staff">Staff</option>
                  <option value="manager">Manager</option>
                </select>
                <button type="button" className="btn ghost sm" disabled={!!busy} onClick={() => void send(`d${u.id}`, "staff.disable", { user_id: u.id, disabled: !u.disabled }, u.disabled ? `${u.name || u.email} can sign in again.` : `${u.name || u.email} is signed out and can't sign in.`)}>
                  {u.disabled ? "Turn on" : "Turn off"}
                </button>
              </li>
            ))}
          </ul>
          <form onSubmit={add} className="staff-add">
            <h3>Add a login, or set a new password</h3>
            <div className="two">
              <label htmlFor="st-email">
                Email
                <input id="st-email" type="email" autoComplete="off" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
              </label>
              <label htmlFor="st-name">
                Name
                <input id="st-name" autoComplete="off" maxLength={80} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
              </label>
            </div>
            <div className="two">
              <label htmlFor="st-pw">
                Password <span className="hint">(at least {MIN_PASSWORD} characters)</span>
                <input id="st-pw" type="text" autoComplete="off" required value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
              </label>
              <label htmlFor="st-role">
                Role <span className="hint">(for a new login)</span>
                <select id="st-role" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>
                  <option value="staff">Staff</option>
                  <option value="manager">Manager</option>
                </select>
              </label>
            </div>
            <p className="hint">Using an email that already has a login sets a new password for it and signs that person out everywhere.</p>
            <button type="submit" className="btn ghost" disabled={!!busy}>
              {busy === "save" ? "Saving…" : "Save login"}
            </button>
          </form>
        </>
      )}
      <div className="staff-record">
        <button type="button" className="btn ghost sm" aria-expanded={!!events} onClick={() => void showRecord()}>
          {events ? "Hide who did what" : "Show who did what"}
        </button>
        {events &&
          (events.length ? (
            <ul className="loc-list">
              {events.map((e) => (
                <li key={e.id} className="inline">
                  <span>{staffEventText(e)}</span>
                  <span className="hint">
                    {e.role} · {new Date(e.created_at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="hint">Nothing yet. Changes made in the back office show here with each person&apos;s name, the last 100.</p>
          ))}
      </div>
    </div>
  );
}
