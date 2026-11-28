// Dealer portal sign-in: each dealer user has an email and password; the
// session is a signed, http-only cookie kept apart from the staff one.
import crypto from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { hashPassword, lockMinutes, makeToken, passwordProblem, passwordTag, tokenSigned, tokenUser, verifyPassword } from "./passwords";
import { minutesLeft, pinProblem } from "./pins";
import { readRole, type Role } from "./roles";
import { env } from "./server";

const COOKIE = "fittings_dealer";
const MAX_AGE_S = 60 * 60 * 24 * 14;

export type DealerUser = { id: string; dealer_id: string; email: string; name: string; role: Role; /** An owner also manages the dealership's logins (supabase/add-dealer-owners.sql). */ owner: boolean };
export type DealerSession = { user: DealerUser; dealer: { id: string; name: string; slug: string } };

function key(): Buffer | null {
  if (!env.secret) return null;
  return crypto.createHash("sha256").update(`fittings-dealer:${env.secret}`).digest();
}

type UserRow = Omit<DealerUser, "role"> & {
  role?: string;
  password_hash: string;
  disabled: boolean;
  failed_logins: number;
  locked_until: string | null;
  // PIN switching came with supabase/add-dealer-pins.sql; before it these are missing.
  pin_hash?: string | null;
  pin_failed?: number;
  pin_locked_until?: string | null;
  is_owner?: boolean;
  sessions_end_at?: string | null;
};

/**
 * True when a session that will end at `expires` began before this login was
 * last turned off. Turning a login off ends its sessions for good; turning it
 * back on asks for a fresh sign-in (supabase/add-dealer-owners.sql).
 */
function endedByTurnOff(user: UserRow, expires: number): boolean {
  const cut = user.sessions_end_at ? Date.parse(user.sessions_end_at) : Number.NaN;
  return Number.isFinite(cut) && expires - MAX_AGE_S * 1000 <= cut;
}

async function userById(db: SupabaseClient, id: string): Promise<UserRow | null> {
  const r = await db.from("fittings_dealer_users").select("*").eq("id", id).maybeSingle();
  return r.error || !r.data ? null : (r.data as UserRow);
}

export async function currentDealer(db: SupabaseClient): Promise<DealerSession | null> {
  const k = key();
  if (!k) return null;
  const token = (await cookies()).get(COOKIE)?.value ?? "";
  const t = tokenUser(token, Date.now());
  if (!t) return null;
  const user = await userById(db, t.userId);
  if (!user || user.disabled || !tokenSigned(token, passwordTag(user.password_hash), k)) return null;
  if (endedByTurnOff(user, t.expires)) return null;
  const d = await db.from("fittings_dealers").select("id, name, slug").eq("id", user.dealer_id).maybeSingle();
  if (d.error || !d.data) return null;
  return { user: { id: user.id, dealer_id: user.dealer_id, email: user.email, name: user.name, role: readRole(user.role), owner: user.is_owner === true }, dealer: d.data as DealerSession["dealer"] };
}

/** Checks the password; on success sets the cookie. Returns plain words when it fails. */
export async function dealerSignIn(db: SupabaseClient, email: string, password: string): Promise<string | null> {
  const k = key();
  if (!k) return "Dealer sign-in isn't set up yet.";
  const r = await db.from("fittings_dealer_users").select("*").eq("email", email.trim().toLowerCase()).maybeSingle();
  const user = r.error ? null : (r.data as UserRow | null);
  const wrong = "That email and password don't match.";
  if (!user) {
    // Same work either way, so a wrong email takes as long as a wrong password.
    verifyPassword(password, "scrypt$00$" + "0".repeat(64));
    return wrong;
  }
  if (user.disabled) return wrong;
  if (user.locked_until && Date.parse(user.locked_until) > Date.now()) return "Too many tries. Wait 15 minutes, then try again.";
  if (!verifyPassword(password, user.password_hash)) {
    const failed = (user.failed_logins ?? 0) + 1;
    const wait = lockMinutes(failed);
    await db
      .from("fittings_dealer_users")
      .update({ failed_logins: wait ? 0 : failed, locked_until: wait ? new Date(Date.now() + wait * 60_000).toISOString() : null })
      .eq("id", user.id);
    return wait ? "Too many tries. Wait 15 minutes, then try again." : wrong;
  }
  await db.from("fittings_dealer_users").update({ failed_logins: 0, locked_until: null, last_login_at: new Date().toISOString() }).eq("id", user.id);
  const expires = Date.now() + MAX_AGE_S * 1000;
  (await cookies()).set(COOKIE, makeToken(user.id, expires, passwordTag(user.password_hash), k), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: MAX_AGE_S,
  });
  return null;
}

export async function dealerSignOut(): Promise<void> {
  (await cookies()).delete(COOKIE);
}

// PIN switching on a shared scanner ---------------------------------------------------------
// A PIN only works on a device that already holds a signed-in session for the
// same dealer, and the new session ends when that one would have: a PIN never
// stretches a sign-in or lets anyone in from outside.

const PINS_NOT_SET_UP = "PIN switching isn't set up yet.";
const nameOf = (u: { name: string; email: string }) => u.name || u.email;

export type PinSwitch = { ok: true; user: DealerUser; from: string } | { ok: false; message: string; status: number; lockedName?: string };

/** Checks the person's PIN and, when it is right, hands this device's session to them. */
export async function dealerPinSwitch(db: SupabaseClient, s: DealerSession, targetId: string, pin: string): Promise<PinSwitch> {
  const k = key();
  const now = Date.now();
  const t = tokenUser((await cookies()).get(COOKIE)?.value ?? "", now);
  if (!k || !t) return { ok: false, message: "Please sign in again.", status: 401 };
  const target = await userById(db, targetId);
  if (!target || target.dealer_id !== s.dealer.id || target.disabled) return { ok: false, message: "That person isn't on this dealer's list.", status: 404 };
  if (!("pin_hash" in target)) return { ok: false, message: PINS_NOT_SET_UP, status: 400 };
  const who = nameOf(target);
  if (!target.pin_hash) return { ok: false, message: `${who} has no PIN yet. Sign out, sign in with the email and password, then set one on Home.`, status: 400 };
  // A PIN rides on this device's sign-in. If the person was turned off and on since then, that
  // sign-in is too old for them: they sign in once with their password, here or on any device.
  if (endedByTurnOff(target, t.expires)) return { ok: false, message: `${who}'s login was turned off and on since this device was signed in. Sign out, then sign in as ${who} with the email and password once.`, status: 400 };
  const left = minutesLeft(target.pin_locked_until, now);
  const lockedSay = (m: number) => `Too many wrong PINs for ${who}. Wait ${m} minute${m === 1 ? "" : "s"}, or sign out and sign in with the email and password.`;
  if (left) return { ok: false, message: lockedSay(left), status: 429 };
  // Count the try before checking it, and only if nobody else counted one in the meantime,
  // so a burst of guesses sent at once still gets only the allowed number of tries.
  const tries = (target.pin_failed ?? 0) + 1;
  const wait = lockMinutes(tries);
  const claim = await db
    .from("fittings_dealer_users")
    .update({ pin_failed: wait ? 0 : tries, pin_locked_until: wait ? new Date(now + wait * 60_000).toISOString() : null })
    .eq("id", target.id)
    .eq("pin_failed", target.pin_failed ?? 0)
    .select("id");
  if (claim.error || !(claim.data ?? []).length) return { ok: false, message: "That didn't go through. Try the PIN again.", status: 409 };
  if (!/^\d{1,16}$/.test(pin) || !verifyPassword(pin, target.pin_hash)) {
    return wait ? { ok: false, message: lockedSay(wait), status: 429, lockedName: who } : { ok: false, message: "That PIN doesn't match.", status: 401 };
  }
  await db.from("fittings_dealer_users").update({ pin_failed: 0, pin_locked_until: null, last_login_at: new Date(now).toISOString() }).eq("id", target.id);
  (await cookies()).set(COOKIE, makeToken(target.id, t.expires, passwordTag(target.password_hash), k), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: Math.max(1, Math.floor((t.expires - now) / 1000)),
  });
  return {
    ok: true,
    user: { id: target.id, dealer_id: target.dealer_id, email: target.email, name: target.name, role: readRole(target.role), owner: target.is_owner === true },
    from: s.user.name || s.user.email,
  };
}

/** Sets the signed-in person's own PIN. Their password is asked for, so nobody who picks up the scanner can set it for them. */
export async function dealerSetPin(db: SupabaseClient, s: DealerSession, password: string, pin: string): Promise<string | null> {
  const user = await userById(db, s.user.id);
  if (!user || user.disabled) return "Please sign in again.";
  if (!("pin_hash" in user)) return PINS_NOT_SET_UP;
  const problem = pinProblem(pin, s.user.role);
  if (problem) return problem;
  if (user.locked_until && Date.parse(user.locked_until) > Date.now()) return "Too many tries. Wait 15 minutes, then try again.";
  if (!verifyPassword(password, user.password_hash)) {
    const failed = (user.failed_logins ?? 0) + 1;
    const wait = lockMinutes(failed);
    await db
      .from("fittings_dealer_users")
      .update({ failed_logins: wait ? 0 : failed, locked_until: wait ? new Date(Date.now() + wait * 60_000).toISOString() : null })
      .eq("id", user.id);
    return wait ? "Too many tries. Wait 15 minutes, then try again." : "That password doesn't match.";
  }
  const r = await db
    .from("fittings_dealer_users")
    .update({ pin_hash: hashPassword(pin), pin_failed: 0, pin_locked_until: null, pin_set_at: new Date().toISOString(), failed_logins: 0, locked_until: null })
    .eq("id", user.id);
  return r.error ? "The PIN didn't save. Try again." : null;
}

/** Clears a PIN: anyone their own, a manager anyone's at the same dealer. Returns whose it was. */
export async function dealerClearPin(db: SupabaseClient, s: DealerSession, targetId: string): Promise<{ problem: string; status: number } | { whose: string }> {
  const target = await userById(db, targetId);
  if (!target || target.dealer_id !== s.dealer.id) return { problem: "That person isn't on this dealer's list.", status: 404 };
  if (target.id !== s.user.id && s.user.role !== "manager") return { problem: "Only a manager can clear someone else's PIN.", status: 403 };
  if (!("pin_hash" in target)) return { problem: PINS_NOT_SET_UP, status: 400 };
  const r = await db.from("fittings_dealer_users").update({ pin_hash: null, pin_failed: 0, pin_locked_until: null, pin_set_at: null }).eq("id", target.id);
  if (r.error) return { problem: "That didn't save. Try again.", status: 400 };
  return { whose: nameOf(target) };
}

/**
 * Changes the signed-in person's own password. The current one is asked for.
 * Every other device is signed out; this one stays signed in. The scanner PIN
 * is cleared by the database, so it has to be set again.
 */
export async function dealerChangePassword(db: SupabaseClient, s: DealerSession, current: string, next: string): Promise<string | null> {
  const k = key();
  const user = await userById(db, s.user.id);
  if (!k || !user || user.disabled) return "Please sign in again.";
  const problem = passwordProblem(next);
  if (problem) return problem;
  if (next === current) return "Pick a new password, different from the one you have.";
  if (user.locked_until && Date.parse(user.locked_until) > Date.now()) return "Too many tries. Wait 15 minutes, then try again.";
  if (!verifyPassword(current, user.password_hash)) {
    const failed = (user.failed_logins ?? 0) + 1;
    const wait = lockMinutes(failed);
    await db
      .from("fittings_dealer_users")
      .update({ failed_logins: wait ? 0 : failed, locked_until: wait ? new Date(Date.now() + wait * 60_000).toISOString() : null })
      .eq("id", user.id);
    return wait ? "Too many tries. Wait 15 minutes, then try again." : "That isn't your current password.";
  }
  const hash = hashPassword(next);
  const r = await db.from("fittings_dealer_users").update({ password_hash: hash, failed_logins: 0, locked_until: null }).eq("id", user.id);
  if (r.error) return "The password didn't save. Try again.";
  const expires = Date.now() + MAX_AGE_S * 1000;
  (await cookies()).set(COOKIE, makeToken(user.id, expires, passwordTag(hash), k), { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: MAX_AGE_S });
  return null;
}
