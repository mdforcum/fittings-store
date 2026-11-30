// The dealer agreement and the staff notice (supabase/add-terms.sql). Backroad
// Iron writes and publishes each version; the words come from its attorney
// and none are supplied here. A published version is kept as written. A
// dealer's owner accepts the dealer agreement for the dealership; each person
// with a login says they have read the staff notice. Until an owner accepts
// the newest dealer agreement, the dealer page does nothing else (a decision
// of Nov 30, 2026); the staff notice asks and doesn't block.

export type TermsKind = "dealer_agreement" | "staff_notice";
export const TERMS_KINDS: TermsKind[] = ["dealer_agreement", "staff_notice"];
export const KIND_WORDS: Record<TermsKind, string> = { dealer_agreement: "Dealer agreement", staff_notice: "Staff notice" };
/** Who is asked, in plain words, for the back office. */
export const KIND_WHO: Record<TermsKind, string> = {
  dealer_agreement: "A dealership's owner accepts it for the dealership. Until one does, that dealer's page is locked.",
  staff_notice: "Each person with a dealer login says they have read it.",
};
export const TERMS_NOT_SET_UP = "Agreements aren't switched on yet.";
export const BODY_MAX = 100000;

export type Terms = {
  id: number;
  kind: TermsKind;
  /** Null on a draft. */
  version: number | null;
  title: string;
  body: string;
  summary: string;
  written_by: string;
  updated_at: string;
  published_at: string | null;
  published_by: string;
};

type Row = Record<string, unknown>;
const txt = (v: unknown) => (typeof v === "string" ? v : "");

export function readTerms(r: Row): Terms {
  return {
    id: Number(r.id),
    kind: r.kind === "staff_notice" ? "staff_notice" : "dealer_agreement",
    version: r.version == null ? null : Number(r.version),
    title: txt(r.title),
    body: txt(r.body),
    summary: txt(r.summary),
    written_by: txt(r.written_by),
    updated_at: txt(r.updated_at),
    published_at: txt(r.published_at) || null,
    published_by: txt(r.published_by),
  };
}

/** The newest published version of a kind, or null. */
export function current(list: Terms[], kind: TermsKind): Terms | null {
  return list.filter((t) => t.kind === kind && t.version !== null).sort((a, b) => (b.version ?? 0) - (a.version ?? 0))[0] ?? null;
}

export type DraftInput = { title?: unknown; body?: unknown; summary?: unknown };
/** A draft, checked. An empty body can be saved but not published. */
export function draftRow(input: DraftInput): { row: { title: string; body: string; summary: string } } | { problem: string } {
  const title = String(input.title ?? "").trim().replace(/\s+/g, " ").slice(0, 200);
  if (!title) return { problem: "Give it a title, like Dealer agreement." };
  const body = String(input.body ?? "").replace(/\r\n/g, "\n").trim();
  if (body.length > BODY_MAX) return { problem: "That is too long to keep as one version." };
  return { row: { title, body, summary: String(input.summary ?? "").trim().slice(0, 1000) } };
}

/** "Version 2, published Nov 30, 2026". */
export function versionText(t: Pick<Terms, "version" | "published_at">): string {
  if (t.version === null) return "Draft, not published";
  const day = t.published_at ? new Date(t.published_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "";
  return `Version ${t.version}${day ? `, published ${day}` : ""}`;
}

/** Plain words for the database's refusals. */
export function termsProblem(message: string): string {
  if (/newer version/.test(message)) return "A newer version came out while you were reading. Read the new one, then accept it.";
  if (/owner only/.test(message)) return "Only an owner of the dealership can accept the dealer agreement.";
  if (/nothing published/.test(message)) return "There is nothing to accept yet.";
  if (/not a login/.test(message)) return "Please sign in again.";
  if (/nothing written/.test(message)) return "Write the words before publishing.";
  if (/no draft/.test(message)) return "There is no draft to publish.";
  if (/kept as written/.test(message)) return "A published version is kept as it was published. Write a new version instead.";
  return "That didn't save. Try again.";
}
