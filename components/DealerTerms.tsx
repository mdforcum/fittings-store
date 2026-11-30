"use client";
// Backroad Iron's terms of service and the staff notice on the dealer page.
//
// - TermsGate: the whole page while it is locked (the dealership has never
//   accepted the terms, or the newest version's accept-by date has passed).
//   An owner reads and accepts; anyone else is told to ask an owner.
// - TermsDue: a new version is out and its date hasn't passed. A popup once
//   per browser session, and a notice above the tabs, until an owner accepts.
// - DealerTerms: the staff notice, which only asks.
import { useEffect, useState } from "react";
import { Modal } from "./ui";
import { KIND_WORDS, acceptByText, versionText, type Terms, type TosState } from "@/lib/terms";

type Reply = { ok: boolean; message?: string; result?: Record<string, unknown> };
type Call = (body: Record<string, unknown>) => Promise<Reply>;

/** The words of a version, its summary, and (for an owner) the accept button. */
function TosRead({ tos, owner, dealerName, call, onDone }: { tos: Terms; owner: boolean; dealerName: string; call: Call; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  async function accept() {
    setBusy(true);
    const r = await call({ action: "terms.accept", kind: tos.kind, version: tos.version });
    setBusy(false);
    if (!r.ok) return setProblem(r.message ?? "That didn't save. Try again.");
    onDone();
  }
  return (
    <>
      {tos.summary && <p>What changed: {tos.summary}</p>}
      <div className="terms-read">
        <h2>{tos.title}</h2>
        <p className="terms-text">{tos.body}</p>
      </div>
      {problem && (
        <p className="err" role="alert">
          {problem}
        </p>
      )}
      {owner ? (
        <>
          <p>Your name, the version and the time are kept on the record.</p>
          <button type="button" className="btn" disabled={busy} onClick={() => void accept()}>
            {busy ? "Saving…" : `I accept these terms for ${dealerName}`}
          </button>
        </>
      ) : (
        <p>Only an owner of {dealerName} can accept them.</p>
      )}
    </>
  );
}

export function TermsGate({ tos, state, owner, dealerName, supportEmail, call, onDone }: { tos: Terms | null; state: TosState; owner: boolean; dealerName: string; supportEmail: string; call: Call; onDone: () => void }) {
  const late = state === "late";
  const lead = late
    ? `The date to accept the new terms of service${tos?.accept_by ? ` (${acceptByText(tos.accept_by)})` : ""} has passed, so the dealer page is locked until an owner of ${dealerName} accepts them.`
    : `Before ${dealerName} can use the dealer page, an owner needs to accept Backroad Iron's terms of service.`;
  return (
    <section className="po-terms" aria-label="Terms of service">
      <p>
        <strong>{lead}</strong>
        {tos ? ` (${versionText(tos)}.)` : ""}
        {owner ? " Read them below. The dealer page opens once you accept." : " Ask your owner to sign in and accept them, then tap Check again."}
      </p>
      {tos && <TosRead tos={tos} owner={owner} dealerName={dealerName} call={call} onDone={onDone} />}
      {!owner && (
        <button type="button" className="btn ghost" onClick={onDone}>
          Check again
        </button>
      )}
      <button type="button" className="btn ghost" onClick={() => window.print()}>
        Print them
      </button>
      {supportEmail && (
        <p>
          Questions? Email <a href={`mailto:${supportEmail}`}>{supportEmail}</a>.
        </p>
      )}
    </section>
  );
}

const SEEN_KEY = "bri-tos-popup";

export function TermsDue({ tos, owner, dealerName, call, onDone }: { tos: Terms; owner: boolean; dealerName: string; call: Call; onDone: () => void }) {
  const [popup, setPopup] = useState(false);
  const [reading, setReading] = useState(false);
  // The popup shows once per browser session for each new version; the notice above the tabs stays until it is accepted.
  useEffect(() => {
    let seen = "";
    try {
      seen = sessionStorage.getItem(SEEN_KEY) ?? "";
    } catch {
      seen = "";
    }
    if (seen === String(tos.id)) return;
    const t = setTimeout(() => setPopup(true), 0);
    return () => clearTimeout(t);
  }, [tos.id]);
  const close = () => {
    try {
      sessionStorage.setItem(SEEN_KEY, String(tos.id));
    } catch {
      /* Only means the popup may show again. */
    }
    setPopup(false);
  };
  const when = tos.accept_by ? acceptByText(tos.accept_by) : "";
  const say = owner
    ? `Backroad Iron has updated its terms of service. Please read and accept them for ${dealerName}${when ? ` by ${when}` : ""}. If they aren't accepted by then, the dealer page locks until an owner accepts them.`
    : `Backroad Iron has updated its terms of service. An owner of ${dealerName} needs to accept them${when ? ` by ${when}` : ""}, or the dealer page locks until an owner does. Let your owner know.`;
  return (
    <>
      <section className="po-terms" aria-label="New terms of service">
        <p>
          <strong>{say}</strong> ({versionText(tos)})
        </p>
        {reading ? (
          <>
            <TosRead tos={tos} owner={owner} dealerName={dealerName} call={call} onDone={onDone} />
            <button type="button" className="btn ghost" onClick={() => setReading(false)}>
              Later
            </button>
          </>
        ) : (
          <button type="button" className="btn ghost" onClick={() => setReading(true)}>
            Read them
          </button>
        )}
      </section>
      <Modal
        open={popup}
        onClose={close}
        title="New terms of service"
        footer={
          <>
            {owner && (
              <button
                type="button"
                className="btn"
                onClick={() => {
                  close();
                  setReading(true);
                }}
              >
                Read and accept now
              </button>
            )}
            <button type="button" className="btn ghost" onClick={close}>
              {owner ? "Remind me later" : "OK"}
            </button>
          </>
        }
      >
        <p>{say}</p>
        {tos.summary && <p>What changed: {tos.summary}</p>}
      </Modal>
    </>
  );
}

/** The staff notice: each person says they have read it. It doesn't lock anything. */
export default function DealerTerms({ notice, call, onDone }: { notice: Terms | null; call: Call; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  if (!notice) return null;
  const t = notice;
  async function read() {
    setBusy(true);
    const r = await call({ action: "terms.accept", kind: t.kind, version: t.version });
    setBusy(false);
    if (!r.ok) return setProblem(r.message ?? "That didn't save. Try again.");
    onDone();
  }
  return (
    <section className="po-terms" aria-label={KIND_WORDS[t.kind]}>
      <p>
        <strong>Please read the {t.title.toLowerCase() === "staff notice" ? "staff notice" : t.title}</strong> ({versionText(t)}).
        {t.summary ? ` ${t.summary}` : ""}
      </p>
      {open ? (
        <>
          <div className="terms-read">
            <h2>{t.title}</h2>
            <p className="terms-text">{t.body}</p>
          </div>
          {problem && (
            <p className="err" role="alert">
              {problem}
            </p>
          )}
          <div className="inline">
            <button type="button" className="btn" disabled={busy} onClick={() => void read()}>
              I have read this
            </button>
            <button type="button" className="btn ghost" onClick={() => setOpen(false)}>
              Later
            </button>
          </div>
        </>
      ) : (
        <button type="button" className="btn ghost" onClick={() => setOpen(true)}>
          Read it
        </button>
      )}
    </section>
  );
}
