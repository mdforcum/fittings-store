"use client";
// The dealer agreement and the staff notice on the dealer page: shown to the
// people asked to read them, until they do. An owner accepts the agreement
// for the dealership; each person says they have read the notice. It asks;
// it doesn't lock anything.
import { useState } from "react";
import { KIND_WORDS, versionText, type Terms } from "@/lib/terms";

type Reply = { ok: boolean; message?: string; result?: Record<string, unknown> };
type Call = (body: Record<string, unknown>) => Promise<Reply>;

export default function DealerTerms({ agreement, notice, dealerName, call, onDone }: { agreement: Terms | null; notice: Terms | null; dealerName: string; call: Call; onDone: () => void }) {
  const ask = [agreement, notice].filter((t): t is Terms => !!t);
  if (!ask.length) return null;
  return (
    <>
      {ask.map((t) => (
        <One key={t.id} t={t} dealerName={dealerName} call={call} onDone={onDone} />
      ))}
    </>
  );
}

function One({ t, dealerName, call, onDone }: { t: Terms; dealerName: string; call: Call; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const agreement = t.kind === "dealer_agreement";
  async function accept() {
    setBusy(true);
    const r = await call({ action: "terms.accept", kind: t.kind, version: t.version });
    setBusy(false);
    if (!r.ok) return setProblem(r.message ?? "That didn't save. Try again.");
    onDone();
  }
  return (
    <section className="po-terms" aria-label={KIND_WORDS[t.kind]}>
      <p>
        <strong>{agreement ? `Please read and accept the ${t.title.toLowerCase() === "dealer agreement" ? "dealer agreement" : t.title}` : `Please read the ${t.title.toLowerCase() === "staff notice" ? "staff notice" : t.title}`}</strong> ({versionText(t)}).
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
            <button type="button" className="btn" disabled={busy} onClick={() => void accept()}>
              {agreement ? `I accept this for ${dealerName}` : "I have read this"}
            </button>
            <button type="button" className="btn ghost" onClick={() => setOpen(false)}>
              Later
            </button>
          </div>
          {agreement && <p className="hint">Your name, the version and the time are kept on the record.</p>}
        </>
      ) : (
        <button type="button" className="btn ghost" onClick={() => setOpen(true)}>
          Read it
        </button>
      )}
    </section>
  );
}
