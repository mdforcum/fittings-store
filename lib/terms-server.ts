// The server side of the dealer agreement and the staff notice
// (supabase/add-terms.sql): the back office writes and publishes; a dealer's
// people read and accept. Works before the SQL has run: nothing is asked.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { DealerSession } from "./dealer-session";
import { ACCEPT_DAYS_DEFAULT, TERMS_KINDS, current, draftRow, readAcceptDays, readTerms, termsProblem, tosLocked, tosNotice, tosState, type Terms, type TermsKind, type TosState } from "./terms";
import { queueDealerNote, siteUrl } from "./notify";
import { getConfig, setConfig } from "./server";

type Payload = Record<string, unknown>;

/** Where a dealer's person stands: the terms of service for the dealership, the staff notice for them. */
export type DealerTerms = {
  ready: boolean;
  /** True when the dealer page does nothing else until an owner accepts the terms of service: never accepted, or past the accept-by date. */
  locked: boolean;
  /** The dealership and the newest terms of service (see tosState in lib/terms.ts). */
  tos_state: TosState;
  /** The newest version, when the dealership hasn't accepted it. Everyone sees it; only an owner can accept it. */
  tos: Terms | null;
  /** The newest staff notice, unless this person has said they read it. */
  notice: Terms | null;
};
export const NO_DEALER_TERMS: DealerTerms = { ready: false, locked: false, tos_state: "none", tos: null, notice: null };
/** What the server says to a dealer while the page is locked. */
export const LOCKED_MESSAGE = "The dealer page opens once an owner of your dealership accepts Backroad Iron's terms of service. Ask your owner to sign in and accept them.";

/** The dealership's acceptances, as owner, of the terms of service versions given. */
async function acceptedBy(db: SupabaseClient, dealerId: string, ids: number[]): Promise<Set<number> | null> {
  if (!ids.length) return new Set();
  const r = await db.from("fittings_terms_accepted").select("terms_id").eq("dealer_id", dealerId).eq("as_owner", true).in("terms_id", ids).limit(1000);
  if (r.error) return null;
  return new Set(((r.data ?? []) as Array<{ terms_id: number }>).map((x) => Number(x.terms_id)));
}

export async function dealerTerms(db: SupabaseClient, s: DealerSession): Promise<DealerTerms> {
  const tr = await db.from("fittings_terms").select("*").not("published_at", "is", null).order("version", { ascending: false }).limit(200);
  if (tr.error) return NO_DEALER_TERMS;
  const list = ((tr.data ?? []) as Payload[]).map(readTerms);
  const tosIds = list.filter((t) => t.kind === "dealer_agreement").map((t) => t.id);
  const mine = await acceptedBy(db, s.dealer.id, tosIds);
  if (!mine) return NO_DEALER_TERMS;
  const st = tosState(list, mine, new Date());
  const notice = current(list, "staff_notice");
  let iRead = false;
  if (notice) {
    const nr = await db.from("fittings_terms_accepted").select("id").eq("terms_id", notice.id).eq("user_id", s.user.id).limit(1);
    iRead = !nr.error && !!nr.data?.length;
  }
  const tos = st.state === "first" || st.state === "due" || st.state === "late" ? (list.find((t) => t.id === st.newest) ?? null) : null;
  return { ready: true, locked: tosLocked(st.state), tos_state: st.state, tos, notice: notice && !iRead ? notice : null };
}

/**
 * True when the dealer can't use the dealer page: the dealership has never
 * accepted the terms of service, or the newest version's accept-by date has
 * passed without an owner accepting it. False before supabase/add-terms.sql
 * has run, or when nothing is published.
 */
export async function agreementLocked(db: SupabaseClient, dealerId: string): Promise<boolean> {
  const tr = await db.from("fittings_terms").select("id, kind, version, accept_by").eq("kind", "dealer_agreement").not("published_at", "is", null).limit(200);
  if (tr.error || !tr.data?.length) return false;
  const list = (tr.data as Array<{ id: number; version: number; accept_by: string | null }>).map((t) => ({ id: Number(t.id), kind: "dealer_agreement" as const, version: Number(t.version), accept_by: t.accept_by ?? null }));
  const mine = await acceptedBy(db, dealerId, list.map((t) => t.id));
  if (!mine) return false;
  return tosLocked(tosState(list, mine, new Date()).state);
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
  /** The days to accept a new version, as last used when publishing. */
  accept_days: number;
  /** Per dealer: where it stands with the terms of service, and how many of its logins read the newest notice. */
  dealers: Array<{ dealer_id: string; name: string; test: boolean; tos_state: TosState; accept_by: string | null; agreement: { by: string; at: string; version: number } | null; owners: number; notice_read: number; logins: number }>;
};
export const NO_TERMS_ADMIN: TermsAdmin = { ready: false, versions: [], accept_days: ACCEPT_DAYS_DEFAULT, dealers: [] };

const TERMS_CONFIG = "terms";
async function acceptDays(db: SupabaseClient): Promise<number> {
  const c = await getConfig<{ accept_days?: unknown }>(db, TERMS_CONFIG).catch(() => null);
  return readAcceptDays(c?.accept_days) ?? ACCEPT_DAYS_DEFAULT;
}

export async function loadTermsAdmin(db: SupabaseClient): Promise<TermsAdmin> {
  const tr = await db.from("fittings_terms").select("*").order("id", { ascending: false }).limit(200);
  if (tr.error) return NO_TERMS_ADMIN;
  const versions = ((tr.data ?? []) as Payload[]).map(readTerms);
  const published = versions.filter((v) => v.version !== null);
  const notice = current(versions, "staff_notice");
  const tosIds = published.filter((v) => v.kind === "dealer_agreement").map((v) => v.id);
  const [dr, ur, ar] = await Promise.all([
    db.from("fittings_dealers").select("*").order("name").limit(1000),
    db.from("fittings_dealer_users").select("id, dealer_id, disabled, is_owner").limit(10000),
    db.from("fittings_terms_accepted").select("terms_id, dealer_id, user_id, user_name, as_owner, accepted_at").in("terms_id", [...tosIds, notice?.id ?? -1]).limit(10000),
  ]);
  const users = ((ur.data ?? []) as Array<{ id: string; dealer_id: string; disabled?: boolean; is_owner?: boolean }>).filter((u) => !u.disabled);
  const acc = (ar.data ?? []) as Array<{ terms_id: number; dealer_id: string; user_id: string; user_name: string; as_owner: boolean; accepted_at: string }>;
  const now = new Date();
  const dealers = ((dr.data ?? []) as Array<{ id: string; name: string; is_test?: boolean }>).map((d) => {
    const mineAcc = acc.filter((x) => x.dealer_id === d.id && x.as_owner && tosIds.includes(Number(x.terms_id)));
    const st = tosState(published, new Set(mineAcc.map((x) => Number(x.terms_id))), now);
    const last = mineAcc
      .map((x) => ({ x, v: published.find((p) => p.id === Number(x.terms_id))?.version ?? 0 }))
      .sort((p, q) => q.v - p.v)[0];
    const mine = users.filter((u) => u.dealer_id === d.id);
    return {
      dealer_id: d.id,
      name: d.name,
      test: d.is_test === true,
      tos_state: st.state,
      accept_by: st.accept_by,
      agreement: last ? { by: last.x.user_name, at: last.x.accepted_at, version: last.v } : null,
      owners: mine.filter((u) => u.is_owner).length,
      notice_read: notice ? acc.filter((x) => Number(x.terms_id) === notice.id && mine.some((u) => u.id === x.user_id)).length : 0,
      logins: mine.length,
    };
  });
  return { ready: true, versions, accept_days: await acceptDays(db), dealers };
}

/**
 * After a new version of the terms of service is published: each dealer that
 * isn't a test shop gets an email at its alert addresses and its owners'
 * login addresses, and a text at its alert phone. They wait in the outbox
 * until email and text are set up. Never throws.
 */
async function announceTos(db: SupabaseClient, version: Terms, origin: string | null): Promise<number> {
  try {
    const tr = await db.from("fittings_terms").select("id").eq("kind", "dealer_agreement").not("published_at", "is", null).limit(200);
    const ids = ((tr.data ?? []) as Array<{ id: number }>).map((t) => Number(t.id)).filter((id) => id !== version.id);
    const [dr, ur, ar] = await Promise.all([
      db.from("fittings_dealers").select("*").limit(1000),
      db.from("fittings_dealer_users").select("dealer_id, email, disabled, is_owner").eq("is_owner", true).limit(10000),
      db.from("fittings_terms_accepted").select("dealer_id").eq("as_owner", true).in("terms_id", ids.length ? ids : [-1]).limit(10000),
    ]);
    if (dr.error) return 0;
    const owners = ((ur.data ?? []) as Array<{ dealer_id: string; email: string; disabled?: boolean }>).filter((u) => !u.disabled);
    const accepted = new Set(((ar.data ?? []) as Array<{ dealer_id: string }>).map((a) => a.dealer_id));
    const link = siteUrl(origin) ? `${siteUrl(origin)}/dealer` : "";
    let n = 0;
    for (const d of (dr.data ?? []) as Array<{ id: string; name: string; is_test?: boolean; active?: boolean }>) {
      if (d.is_test || d.active === false) continue;
      const m = tosNotice({ dealer: d.name, version: version.version ?? 0, summary: version.summary, accept_by: version.accept_by, first: !accepted.has(d.id), link });
      await queueDealerNote(db, d.id, m.subject, m.body, m.sms, owners.filter((u) => u.dealer_id === d.id).map((u) => u.email));
      n++;
    }
    return n;
  } catch (e) {
    console.error("terms notice failed", e);
    return 0;
  }
}

/** Back-office actions: save or throw away a draft, and publish it. Each needs the owner (lib/staff.ts). */
export async function runTerms(db: SupabaseClient, action: string, a: Payload, who: string, origin: string | null = null): Promise<{ terms: TermsAdmin; version?: number; told?: number }> {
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
    const days = kind === "dealer_agreement" ? readAcceptDays(a.days ?? (await acceptDays(db))) : ACCEPT_DAYS_DEFAULT;
    if (days === null) throw new Error(termsProblem("days out of range"));
    const r = await db.rpc("fittings_terms_publish", { p_kind: kind, p_by_name: who, p_days: days });
    if (r.error) throw new Error(termsProblem(r.error.message));
    const v = Number(r.data);
    let told = 0;
    if (kind === "dealer_agreement") {
      await setConfig(db, TERMS_CONFIG, { accept_days: days }).catch(() => undefined);
      const pub = await db.from("fittings_terms").select("*").eq("kind", kind).eq("version", v).maybeSingle();
      if (pub.data) told = await announceTos(db, readTerms(pub.data as Payload), origin);
    }
    return { terms: await loadTermsAdmin(db), version: v, told };
  }
  throw new Error("That action isn't known.");
}
