// The server side of the dealer agreement and the staff notice
// (supabase/add-terms.sql): the back office writes and publishes; a dealer's
// people read and accept. Works before the SQL has run: nothing is asked.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { DealerSession } from "./dealer-session";
import { TERMS_KINDS, current, draftRow, readTerms, termsProblem, type Terms, type TermsKind } from "./terms";

type Payload = Record<string, unknown>;

/** What a dealer's person is asked to read: the newest version of each, when they (or, for the agreement, the dealership) haven't accepted it. */
export type DealerTerms = {
  ready: boolean;
  /** True while the newest dealer agreement is published and no owner of the dealership has accepted it: the dealer page does nothing else until one does. */
  locked: boolean;
  /** For an owner: the newest dealer agreement, unless an owner of the dealership has accepted it. */
  agreement: Terms | null;
  /** The newest staff notice, unless this person has said they read it. */
  notice: Terms | null;
};
export const NO_DEALER_TERMS: DealerTerms = { ready: false, locked: false, agreement: null, notice: null };
/** What the dealer page says to anyone but an owner while it is locked. */
export const LOCKED_MESSAGE = "The dealer page opens once an owner of your dealership accepts the dealer agreement. Ask your owner to sign in and accept it.";

export async function dealerTerms(db: SupabaseClient, s: DealerSession): Promise<DealerTerms> {
  const tr = await db.from("fittings_terms").select("*").not("published_at", "is", null).order("version", { ascending: false }).limit(50);
  if (tr.error) return NO_DEALER_TERMS;
  const list = ((tr.data ?? []) as Payload[]).map(readTerms);
  const agreement = current(list, "dealer_agreement");
  const notice = current(list, "staff_notice");
  const ids = [agreement?.id, notice?.id].filter((x): x is number => typeof x === "number");
  const ar = ids.length ? await db.from("fittings_terms_accepted").select("terms_id, user_id, as_owner").eq("dealer_id", s.dealer.id).in("terms_id", ids).limit(5000) : { data: [], error: null };
  if (ar.error) return NO_DEALER_TERMS;
  const got = (ar.data ?? []) as Array<{ terms_id: number; user_id: string; as_owner: boolean }>;
  const dealershipAccepted = !!agreement && got.some((a) => Number(a.terms_id) === agreement.id && a.as_owner);
  const iRead = !!notice && got.some((a) => Number(a.terms_id) === notice.id && a.user_id === s.user.id);
  const locked = !!agreement && !dealershipAccepted;
  return { ready: true, locked, agreement: s.user.owner && locked ? agreement : null, notice: notice && !iRead ? notice : null };
}

/**
 * True when the dealer can't use the dealer page yet: the newest dealer
 * agreement is published and no owner of the dealership has accepted it.
 * False before supabase/add-terms.sql has run, or when nothing is published.
 */
export async function agreementLocked(db: SupabaseClient, dealerId: string): Promise<boolean> {
  const tr = await db.from("fittings_terms").select("id").eq("kind", "dealer_agreement").not("published_at", "is", null).order("version", { ascending: false }).limit(1);
  if (tr.error || !tr.data?.length) return false;
  const id = Number((tr.data[0] as { id: number }).id);
  const ar = await db.from("fittings_terms_accepted").select("terms_id").eq("dealer_id", dealerId).eq("terms_id", id).eq("as_owner", true).limit(1);
  if (ar.error) return false;
  return !ar.data?.length;
}

export async function acceptTerms(db: SupabaseClient, s: DealerSession, a: Payload): Promise<{ ok: true } | { ok: false; message: string; status: number }> {
  const kind = TERMS_KINDS.includes(a.kind as TermsKind) ? (a.kind as TermsKind) : null;
  const version = typeof a.version === "number" && Number.isInteger(a.version) ? a.version : 0;
  if (!kind || version < 1) return { ok: false, message: "Read it again, then accept it.", status: 400 };
  if (kind === "dealer_agreement" && !s.user.owner) return { ok: false, message: termsProblem("owner only"), status: 403 };
  const r = await db.rpc("fittings_terms_accept", { p_kind: kind, p_version: version, p_user: s.user.id });
  if (r.error) return { ok: false, message: termsProblem(r.error.message), status: 409 };
  return { ok: true };
}

// ---- The back office.

export type TermsAdmin = {
  ready: boolean;
  versions: Terms[];
  /** Per dealer: who accepted the newest dealer agreement, and how many of its logins read the newest notice. */
  dealers: Array<{ dealer_id: string; name: string; test: boolean; agreement: { by: string; at: string } | null; notice_read: number; logins: number }>;
};
export const NO_TERMS_ADMIN: TermsAdmin = { ready: false, versions: [], dealers: [] };

export async function loadTermsAdmin(db: SupabaseClient): Promise<TermsAdmin> {
  const tr = await db.from("fittings_terms").select("*").order("id", { ascending: false }).limit(200);
  if (tr.error) return NO_TERMS_ADMIN;
  const versions = ((tr.data ?? []) as Payload[]).map(readTerms);
  const agreement = current(versions, "dealer_agreement");
  const notice = current(versions, "staff_notice");
  const [dr, ur, ar] = await Promise.all([
    db.from("fittings_dealers").select("*").order("name").limit(1000),
    db.from("fittings_dealer_users").select("id, dealer_id, disabled").limit(10000),
    db.from("fittings_terms_accepted").select("terms_id, dealer_id, user_id, user_name, as_owner, accepted_at").in("terms_id", [agreement?.id ?? -1, notice?.id ?? -1]).limit(10000),
  ]);
  const users = ((ur.data ?? []) as Array<{ id: string; dealer_id: string; disabled?: boolean }>).filter((u) => !u.disabled);
  const acc = (ar.data ?? []) as Array<{ terms_id: number; dealer_id: string; user_id: string; user_name: string; as_owner: boolean; accepted_at: string }>;
  const dealers = ((dr.data ?? []) as Array<{ id: string; name: string; is_test?: boolean }>).map((d) => {
    const a = agreement ? acc.find((x) => Number(x.terms_id) === agreement.id && x.dealer_id === d.id && x.as_owner) : undefined;
    const mine = users.filter((u) => u.dealer_id === d.id);
    return {
      dealer_id: d.id,
      name: d.name,
      test: d.is_test === true,
      agreement: a ? { by: a.user_name, at: a.accepted_at } : null,
      notice_read: notice ? acc.filter((x) => Number(x.terms_id) === notice.id && mine.some((u) => u.id === x.user_id)).length : 0,
      logins: mine.length,
    };
  });
  return { ready: true, versions, dealers };
}

/** Back-office actions: save or throw away a draft, and publish it. Each needs the owner (lib/staff.ts). */
export async function runTerms(db: SupabaseClient, action: string, a: Payload, who: string): Promise<{ terms: TermsAdmin; version?: number }> {
  const kind = TERMS_KINDS.includes(a.kind as TermsKind) ? (a.kind as TermsKind) : null;
  if (!kind) throw new Error("Pick which document.");
  if (action === "terms.draft.save") {
    const built = draftRow(a);
    if ("problem" in built) throw new Error(built.problem);
    const have = await db.from("fittings_terms").select("id").eq("kind", kind).is("published_at", null).maybeSingle();
    if (have.error) throw new Error(termsProblem(have.error.message));
    const w = have.data
      ? await db.from("fittings_terms").update({ ...built.row, written_by: who }).eq("id", (have.data as { id: number }).id)
      : await db.from("fittings_terms").insert({ kind, ...built.row, written_by: who });
    if (w.error) throw new Error(termsProblem(w.error.message));
    return { terms: await loadTermsAdmin(db) };
  }
  if (action === "terms.draft.delete") {
    const w = await db.from("fittings_terms").delete().eq("kind", kind).is("published_at", null);
    if (w.error) throw new Error(termsProblem(w.error.message));
    return { terms: await loadTermsAdmin(db) };
  }
  if (action === "terms.publish") {
    const r = await db.rpc("fittings_terms_publish", { p_kind: kind, p_by_name: who });
    if (r.error) throw new Error(termsProblem(r.error.message));
    return { terms: await loadTermsAdmin(db), version: Number(r.data) };
  }
  throw new Error("That action isn't known.");
}
