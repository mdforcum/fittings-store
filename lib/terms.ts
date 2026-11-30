// The terms of service and the staff notice (supabase/add-terms.sql). Backroad
// Iron writes and publishes each version; the words come from its attorney
// and none are supplied here. A published version is kept as written.
//
// Terms of service (kind "dealer_agreement", decided Nov 30, 2026): Backroad
// Iron amends them from time to time. A dealership's owner accepts them once
// to start using the dealer page. Each later version is announced (a popup on
// the dealer page, and email and text to the dealer) with an accept-by date
// set when it is published; until then the dealership keeps working, and after
// it the dealer page is locked until an owner accepts. The staff notice asks
// each person to read it and doesn't lock anything.

export type TermsKind = "dealer_agreement" | "staff_notice";
export const TERMS_KINDS: TermsKind[] = ["dealer_agreement", "staff_notice"];
export const KIND_WORDS: Record<TermsKind, string> = { dealer_agreement: "Terms of service", staff_notice: "Staff notice" };
/** Who is asked, in plain words, for the back office. */
export const KIND_WHO: Record<TermsKind, string> = {
  dealer_agreement: "A dealership's owner accepts them for the dealership. A dealership that has never accepted them can't use the dealer page until an owner does. When you publish a new version, dealers who accepted an earlier one get until the accept-by date, then their page locks until an owner accepts.",
  staff_notice: "Each person with a dealer login says they have read it.",
};
export const TERMS_NOT_SET_UP = "Agreements aren't switched on yet.";
export const BODY_MAX = 100000;
/** Days a dealership has to accept a new version of the terms of service, unless the back office picks another number when publishing. */
export const ACCEPT_DAYS_DEFAULT = 30;
export const ACCEPT_DAYS_MAX = 365;
/** Where the accept-by date is shown: Backroad Iron's own time zone. */
export const TERMS_TIME_ZONE = "America/Chicago";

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
  /** Terms of service only: until when a dealership that accepted an earlier version keeps working without accepting this one. */
  accept_by: string | null;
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
    accept_by: txt(r.accept_by) || null,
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
  if (!title) return { problem: "Give it a title, like Terms of service." };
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
  if (/owner only/.test(message)) return "Only an owner of the dealership can accept the terms of service.";
  if (/days out of range/.test(message)) return `Pick from 0 to ${ACCEPT_DAYS_MAX} days.`;
  if (/nothing published/.test(message)) return "There is nothing to accept yet.";
  if (/not a login/.test(message)) return "Please sign in again.";
  if (/nothing written/.test(message)) return "Write the words before publishing.";
  if (/no draft/.test(message)) return "There is no draft to publish.";
  if (/kept as written/.test(message)) return "A published version is kept as it was published. Write a new version instead.";
  return "That didn't save. Try again.";
}

/**
 * Where a dealership stands with the terms of service:
 * - "none": nothing is published; nothing to do.
 * - "ok": an owner accepted the newest version.
 * - "first": no version was ever accepted; locked until an owner accepts.
 * - "due": an earlier version was accepted and the newest one's accept-by date hasn't passed; working, and asked.
 * - "late": an earlier version was accepted and the accept-by date has passed; locked until an owner accepts.
 */
export type TosState = "none" | "ok" | "first" | "due" | "late";
export function tosState(published: Array<Pick<Terms, "id" | "kind" | "version" | "accept_by">>, accepted: Set<number>, now: Date): { state: TosState; newest: number | null; accept_by: string | null } {
  const list = published.filter((t) => t.kind === "dealer_agreement" && t.version !== null).sort((a, b) => (b.version ?? 0) - (a.version ?? 0));
  const newest = list[0];
  if (!newest) return { state: "none", newest: null, accept_by: null };
  if (accepted.has(newest.id)) return { state: "ok", newest: newest.id, accept_by: null };
  if (!list.some((t) => accepted.has(t.id))) return { state: "first", newest: newest.id, accept_by: null };
  const by = newest.accept_by ? Date.parse(newest.accept_by) : NaN;
  return { state: !Number.isNaN(by) && now.getTime() < by ? "due" : "late", newest: newest.id, accept_by: newest.accept_by };
}
export const tosLocked = (s: TosState) => s === "first" || s === "late";

/** "Dec 30, 2026 at 9:40 AM CST", in Backroad Iron's time zone. */
export function acceptByText(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const day = d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: TERMS_TIME_ZONE });
  const time = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: TERMS_TIME_ZONE, timeZoneName: "short" });
  return `${day} at ${time}`;
}

/** The days a publisher typed, or null when they aren't a whole number from 0 to ACCEPT_DAYS_MAX. */
export function readAcceptDays(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v.trim()) : NaN;
  return Number.isInteger(n) && n >= 0 && n <= ACCEPT_DAYS_MAX ? n : null;
}

/** The email and text sent to a dealer when a new version of the terms of service is published. */
export function tosNotice(o: { dealer: string; version: number; summary: string; accept_by: string | null; first: boolean; link: string }): { subject: string; body: string; sms: string } {
  const subject = `Backroad Iron terms of service: version ${o.version}`;
  const when = o.accept_by ? acceptByText(o.accept_by) : "";
  const ask = o.first || !when
    ? `An owner of ${o.dealer} needs to sign in to the dealer page and accept them. The dealer page stays locked until an owner does.`
    : `An owner of ${o.dealer} needs to sign in to the dealer page and accept them by ${when}. If they aren't accepted by then, the dealer page locks until an owner accepts them.`;
  const body = [`Backroad Iron has published version ${o.version} of its terms of service.`, o.summary ? `What changed: ${o.summary}` : "", ask, o.link ? `Dealer page: ${o.link}` : ""].filter(Boolean).join("\n\n");
  const sms = `Backroad Iron updated its terms of service. An owner of ${o.dealer} needs to accept them on the dealer page${o.first || !when ? "" : ` by ${when}`}.${o.link ? ` ${o.link}` : ""}`;
  return { subject, body, sms };
}
