"use client";
// Back office: the dealer agreement and the staff notice. The owner writes a
// version (the words come from the attorney; none are supplied here), checks
// it, and publishes it. A published version is kept exactly as published.
// Below, who has accepted the newest of each.
import { useState } from "react";
import type { AdminData } from "@/lib/admin-types";
import { KIND_WHO, KIND_WORDS, TERMS_KINDS, current, versionText, type TermsKind } from "@/lib/terms";
import type { Act, Say } from "../Admin";

const when = (iso: string) => (iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "");

export default function Terms({ data, act, say }: { data: AdminData; act: Act; say: Say }) {
  const t = data.terms;
  if (!t?.ready) return <p className="empty">Agreements aren&apos;t switched on yet. Run supabase/add-terms.sql first.</p>;
  return (
    <section className="quotes">
      <div className="inv-head">
        <div>
          <p className="eyebrow">Back office</p>
          <h1>Agreements</h1>
        </div>
      </div>
      <p className="hint">
        Write each version with your attorney&apos;s words; nothing is filled in for you. Once published, a version is kept exactly as it was published, and dealers are asked to accept it on their dealer page. A dealer&apos;s page is locked until an owner of that dealership accepts the newest dealer agreement, so publishing a new version locks every dealer until their owner accepts it. A dealer with no owner login can&apos;t accept it: make someone an owner first. The staff notice doesn&apos;t lock anything.
      </p>
      {TERMS_KINDS.map((k) => (
        <Kind key={k} kind={k} data={data} act={act} say={say} />
      ))}
    </section>
  );
}

function Kind({ kind, data, act, say }: { kind: TermsKind; data: AdminData; act: Act; say: Say }) {
  const all = data.terms.versions.filter((v) => v.kind === kind);
  const draft = all.find((v) => v.version === null) ?? null;
  const live = current(all, kind);
  const [f, setF] = useState({ title: draft?.title ?? live?.title ?? KIND_WORDS[kind], body: draft?.body ?? "", summary: draft?.summary ?? "" });
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [open, setOpen] = useState<number | null>(null);

  async function run(action: string, extra: Record<string, unknown>, done: string) {
    setBusy(true);
    const r = await act(action, { kind, ...extra });
    setBusy(false);
    setConfirm(false);
    if (r) say(done);
  }

  return (
    <div className="panel terms-kind">
      <h2>{KIND_WORDS[kind]}</h2>
      <p className="hint">{KIND_WHO[kind]}</p>
      <p>{live ? `Now in force: ${versionText(live)}.` : "Nothing published yet."}</p>

      <fieldset className="form" disabled={busy}>
        <legend>{draft ? "Draft of the next version" : "Write the next version"}</legend>
        <label>
          Title
          <input className="field" value={f.title} maxLength={200} onChange={(e) => setF({ ...f, title: e.target.value })} />
        </label>
        <label>
          The words, exactly as dealers will read them
          <textarea className="field terms-body" rows={14} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} />
        </label>
        <label>
          What changed from the last version, in a sentence or two (shown above the words)
          <input className="field" value={f.summary} maxLength={1000} onChange={(e) => setF({ ...f, summary: e.target.value })} />
        </label>
        <div className="inline">
          <button type="button" className="btn" onClick={() => void run("terms.draft.save", f, "Draft saved. It isn't shown to anyone until you publish it.")}>
            Save the draft
          </button>
          {draft && !confirm && (
            <button type="button" className="btn ghost" onClick={() => setConfirm(true)}>
              Publish this as version {(live?.version ?? 0) + 1}
            </button>
          )}
          {draft && (
            <button type="button" className="btn ghost" onClick={() => void run("terms.draft.delete", {}, "Draft thrown away.")}>
              Throw away the draft
            </button>
          )}
        </div>
        {draft && <p className="hint">Draft last saved {when(draft.updated_at)}{draft.written_by ? ` by ${draft.written_by}` : ""}. Publishing uses the saved draft; save first if you changed it.</p>}
        {confirm && (
          <div className="panel">
            <p>
              Once published, version {(live?.version ?? 0) + 1} can never be changed or taken back, and {kind === "dealer_agreement" ? "every dealer's page locks until an owner of that dealership accepts it" : "everyone with a dealer login is asked to read it"}. Has your attorney approved these exact words?
            </p>
            <div className="inline">
              <button type="button" className="btn" onClick={() => void run("terms.publish", {}, "Published.")}>
                Yes, publish it
              </button>
              <button type="button" className="btn ghost" onClick={() => setConfirm(false)}>
                Not yet
              </button>
            </div>
          </div>
        )}
      </fieldset>

      {all.filter((v) => v.version !== null).length > 0 && (
        <>
          <h3>Published versions</h3>
          <ul className="pos-list">
            {all
              .filter((v) => v.version !== null)
              .map((v) => (
                <li key={v.id}>
                  <button type="button" className="btn ghost" aria-expanded={open === v.id} onClick={() => setOpen(open === v.id ? null : v.id)}>
                    <span>
                      {v.title} · {versionText(v)}
                      {v.published_by ? ` by ${v.published_by}` : ""}
                    </span>
                  </button>
                  {open === v.id && (
                    <div className="terms-read">
                      {v.summary && <p className="hint">{v.summary}</p>}
                      <p className="terms-text">{v.body}</p>
                    </div>
                  )}
                </li>
              ))}
          </ul>
        </>
      )}

      {live && (
        <>
          <h3>Who has {kind === "dealer_agreement" ? "accepted" : "read"} version {live.version}</h3>
          <table className="st-table">
            <thead>
              <tr>
                <th scope="col">Dealer</th>
                <th scope="col">{kind === "dealer_agreement" ? "Accepted" : "Logins that read it"}</th>
              </tr>
            </thead>
            <tbody>
              {data.terms.dealers.map((d) => (
                <tr key={d.dealer_id}>
                  <td data-label="Dealer">
                    {d.name}
                    {d.test ? " (test shop)" : ""}
                  </td>
                  <td data-label={kind === "dealer_agreement" ? "Accepted" : "Read it"}>{kind === "dealer_agreement" ? (d.agreement ? `${d.agreement.by}, ${when(d.agreement.at)}` : "Not yet") : `${d.notice_read} of ${d.logins}`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}
