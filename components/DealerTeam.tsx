"use client";
// Home's "People and logins", for the dealership's owner: add a person, set a
// new password, change a role, make another manager an owner, and turn a
// login off or on. The dealership always keeps one owner switched on.
import { useState } from "react";
import type { PortalData } from "@/app/api/dealer/route";
import { MIN_PASSWORD } from "@/lib/password-rules";
import { teamProblem, type TeamChange, type TeamPerson } from "@/lib/team";

type Reply = { ok: boolean; message?: string; data?: PortalData };
type Call = (body: Record<string, unknown>) => Promise<Reply>;

export default function DealerTeam({ team, call, onData }: { team: TeamPerson[]; call: Call; onData: (d: PortalData) => void }) {
  const [f, setF] = useState({ email: "", name: "", password: "", role: "worker" });
  const [reset, setReset] = useState<{ id: string; password: string } | null>(null);
  const [busy, setBusy] = useState("");
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null);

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
  /** Checks the change against the rules first, so the reason shows without a round trip. */
  function change(p: TeamPerson, c: TeamChange, body: Record<string, unknown>, okText: string) {
    const problem = teamProblem(team, p.id, c);
    if (problem) return setNote({ text: problem, bad: true });
    void send(`${c.kind}${p.id}`, { ...body, user_id: p.id }, okText);
  }
  async function add(e: React.FormEvent) {
    e.preventDefault();
    if (await send("add", { action: "team.add", ...f }, `Login added for ${f.name || f.email}. Tell them the password in person or by phone.`)) setF({ email: "", name: "", password: "", role: "worker" });
  }

  return (
    <section aria-labelledby="dh-team">
      <h2 id="dh-team">People and logins</h2>
      <div className="card dt">
        <p className="hint">
          You are an owner of this dealership&apos;s page, so you manage who can sign in. Give each person their own login. A <b>worker</b> pulls, packs,
          receives and counts. A <b>manager</b> can also approve counts, override a check, change the shop rules and see the statement. An <b>owner</b> is a
          manager who can also manage these logins. The dealership always keeps at least one owner switched on.
        </p>
        {note && (
          <p className={note.bad ? "err" : "ok"} role={note.bad ? "alert" : "status"}>
            {note.text}
          </p>
        )}
        <ul className="dt-list">
          {team.map((p) => {
            const who = p.name || p.email;
            return (
              <li key={p.id} className={p.disabled ? "dt-off" : undefined}>
                <div className="dt-who">
                  <b>{who}</b>
                  {p.me && <span className="hint"> (you)</span>}
                  <br />
                  <span className="mono dt-email">{p.email}</span>
                  <br />
                  <span className="hint">
                    {p.owner ? "Owner · " : ""}
                    {p.role}
                    {p.disabled ? " · turned off" : p.last_login_at ? " · has signed in" : " · hasn't signed in yet"}
                    {p.has_pin ? " · has a scanner PIN" : ""}
                  </span>
                </div>
                <div className="dt-acts">
                  <label>
                    <span className="hint">Role</span>
                    <select
                      aria-label={`Role for ${who}`}
                      value={p.role}
                      disabled={!!busy || p.disabled}
                      onChange={(e) => change(p, { kind: "role", role: e.target.value === "manager" ? "manager" : "worker" }, { action: "team.role", role: e.target.value }, `${who} is now a ${e.target.value}.`)}
                    >
                      <option value="worker">Worker</option>
                      <option value="manager">Manager</option>
                    </select>
                  </label>
                  {p.role === "manager" && !p.disabled && (
                    <button type="button" className="btn ghost" disabled={!!busy} onClick={() => change(p, { kind: "owner", owner: !p.owner }, { action: "team.owner", owner: !p.owner }, p.owner ? `${who} is no longer an owner.` : `${who} is now an owner too.`)}>
                      {p.owner ? "Remove owner" : "Make an owner"}
                    </button>
                  )}
                  {!p.me && (
                    <button type="button" className="btn ghost" disabled={!!busy} onClick={() => setReset(reset?.id === p.id ? null : { id: p.id, password: "" })} aria-expanded={reset?.id === p.id}>
                      New password
                    </button>
                  )}
                  {!p.me && (
                    <button type="button" className="btn ghost" disabled={!!busy} onClick={() => change(p, { kind: "disable", disabled: !p.disabled }, { action: "team.disable", disabled: !p.disabled }, p.disabled ? `${who} can sign in again.` : `${who} is signed out and can't sign in.`)}>
                      {p.disabled ? "Turn on" : "Turn off"}
                    </button>
                  )}
                </div>
                {reset?.id === p.id && (
                  <form
                    className="dt-reset"
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (await send(`pw${p.id}`, { action: "team.password", user_id: p.id, password: reset.password }, `New password set for ${who}. It signs them out everywhere. Tell them in person or by phone.`)) setReset(null);
                    }}
                  >
                    <label htmlFor={`dt-pw-${p.id}`}>
                      New password for {who} <span className="hint">(at least {MIN_PASSWORD} characters)</span>
                      <input id={`dt-pw-${p.id}`} type="text" autoComplete="off" value={reset.password} onChange={(e) => setReset({ id: p.id, password: e.target.value })} />
                    </label>
                    <button type="submit" className="btn ghost" disabled={!!busy}>
                      {busy === `pw${p.id}` ? "Saving…" : "Save new password"}
                    </button>
                  </form>
                )}
              </li>
            );
          })}
        </ul>
        <form onSubmit={add} className="dt-add">
          <h3>Add a person</h3>
          <label htmlFor="dt-email">
            Their email
            <input id="dt-email" type="email" autoComplete="off" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
          </label>
          <label htmlFor="dt-name">
            Their name
            <input id="dt-name" autoComplete="off" maxLength={80} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
          </label>
          <label htmlFor="dt-pw">
            A password for them <span className="hint">(at least {MIN_PASSWORD} characters)</span>
            <input id="dt-pw" type="text" autoComplete="off" required value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
          </label>
          <label htmlFor="dt-role">
            Role
            <select id="dt-role" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>
              <option value="worker">Worker</option>
              <option value="manager">Manager</option>
            </select>
          </label>
          <button type="submit" className="btn ghost" disabled={!!busy}>
            {busy === "add" ? "Saving…" : "Add this person"}
          </button>
        </form>
      </div>
    </section>
  );
}
