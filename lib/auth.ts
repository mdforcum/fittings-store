// Back-office sign-in, two ways, each a signed, http-only cookie:
//   the owner password (ADMIN_PASSWORD), which can do everything, and
//   a person's own email and password (supabase/add-staff-logins.sql), as a
//   manager or staff, so the record shows who did what.
import crypto from "node:crypto";
import { cookies } from "next/headers";
import { hashPassword, lockMinutes, makeToken, passwordProblem, passwordTag, tokenSigned, tokenUser, verifyPassword } from "./passwords";
import { adminDb, env } from "./server";
import { OWNER, readStaffRole, type Me } from "./staff";

const STAFF_COOKIE = "fittings_staff";

const COOKIE = "fittings_admin";
const MAX_AGE_S = 60 * 60 * 24 * 14;

function signingKey(): Buffer | null {
  if (!env.adminPassword) return null;
  // Changing the password or the database key signs everyone out.
  return crypto
    .createHash("sha256")
    .update(`fittings-admin:${env.adminPassword}:${env.secret}`)
    .digest();
}

function sign(payload: string, key: Buffer): string {
  return crypto.createHmac("sha256", key).update(payload).digest("hex");
}

function safeEqual(a: string, b: string): boolean {
  const x = crypto.createHash("sha256").update(a).digest();
  const y = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(x, y);
}

export function passwordMatches(input: string): boolean {
  return !!env.adminPassword && safeEqual(input, env.adminPassword);
}

async function ownerSession(): Promise<boolean> {
  const key = signingKey();
  if (!key) return false;
  const token = (await cookies()).get(COOKIE)?.value ?? "";
  const [exp, sig] = token.split(".");
  if (!exp || !sig) return false;
  if (!safeEqual(sig, sign(exp, key))) return false;
  return Number(exp) > Date.now();
}

export async function startSession(): Promise<void> {
  const key = signingKey();
  if (!key) throw new Error("ADMIN_PASSWORD is not set");
  const exp = String(Date.now() + MAX_AGE_S * 1000);
  (await cookies()).set(COOKIE, `${exp}.${sign(exp, key)}`, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: MAX_AGE_S,
  });
  // The owner password replaces a person's own login on this browser.
  (await cookies()).delete(STAFF_COOKIE);
}

export async function endSession(): Promise<void> {
  const jar = await cookies();
  jar.delete(COOKIE);
  jar.delete(STAFF_COOKIE);
}

// A person's own login ---------------------------------------------------------------------

function staffKey(): Buffer | null {
  if (!env.secret) return null;
  return crypto.createHash("sha256").update(`fittings-staff:${env.secret}`).digest();
}

type StaffRow = { id: string; email: string; name: string; password_hash: string; role?: string; disabled: boolean; failed_logins: number; locked_until: string | null; sessions_end_at?: string | null };

/** Who is signed in to the back office, or null. The owner password wins when both cookies are there. */
export async function currentStaff(): Promise<Me | null> {
  if (await ownerSession()) return OWNER;
  const k = staffKey();
  if (!k) return null;
  const token = (await cookies()).get(STAFF_COOKIE)?.value ?? "";
  const t = tokenUser(token, Date.now());
  if (!t) return null;
  const r = await adminDb().from("fittings_staff_users").select("*").eq("id", t.userId).maybeSingle();
  const u = r.error ? null : (r.data as StaffRow | null);
  // A changed password or a login turned off ends the session at once.
  if (!u || u.disabled || !tokenSigned(token, passwordTag(u.password_hash), k)) return null;
  // Turning a login off ends its sessions for good: one that began before then stays ended
  // even after the login is turned back on.
  const began = t.expires - MAX_AGE_S * 1000;
  if (u.sessions_end_at && began <= Date.parse(u.sessions_end_at)) return null;
  return { role: readStaffRole(u.role), id: u.id, name: u.name || u.email };
}

/** True for anyone signed in to the back office, whatever their role. */
export async function isAdmin(): Promise<boolean> {
  return (await currentStaff()) !== null;
}

/** Checks a person's own email and password; on success sets the cookie. Returns plain words when it fails. */
export async function staffSignIn(email: string, password: string): Promise<{ problem: string } | { me: Me }> {
  const k = staffKey();
  const wrong = { problem: "That email and password don't match." };
  if (!k) return { problem: "Sign-in with your own login isn't set up yet." };
  const db = adminDb();
  const r = await db.from("fittings_staff_users").select("*").eq("email", email.trim().toLowerCase()).maybeSingle();
  const u = r.error ? null : (r.data as StaffRow | null);
  if (!u) {
    // Same work either way, so a wrong email takes as long as a wrong password.
    verifyPassword(password, "scrypt$00$" + "0".repeat(64));
    return wrong;
  }
  if (u.disabled) return wrong;
  const locked = { problem: "Too many tries. Wait 15 minutes, then try again." };
  if (u.locked_until && Date.parse(u.locked_until) > Date.now()) return locked;
  if (!verifyPassword(password, u.password_hash)) {
    const failed = (u.failed_logins ?? 0) + 1;
    const wait = lockMinutes(failed);
    await db
      .from("fittings_staff_users")
      .update({ failed_logins: wait ? 0 : failed, locked_until: wait ? new Date(Date.now() + wait * 60_000).toISOString() : null })
      .eq("id", u.id);
    return wait ? locked : wrong;
  }
  await db.from("fittings_staff_users").update({ failed_logins: 0, locked_until: null, last_login_at: new Date().toISOString() }).eq("id", u.id);
  const jar = await cookies();
  // One way in at a time: a person's own login replaces an owner session on this browser.
  jar.delete(COOKIE);
  jar.set(STAFF_COOKIE, makeToken(u.id, Date.now() + MAX_AGE_S * 1000, passwordTag(u.password_hash), k), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: MAX_AGE_S,
  });
  return { me: { role: readStaffRole(u.role), id: u.id, name: u.name || u.email } };
}

/** Rejects cross-site form posts: a browser request must come from this site. */
export function sameOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return true; // non-browser client; the cookie check still applies
  try {
    return new URL(origin).host === (req.headers.get("host") ?? new URL(req.url).host);
  } catch {
    return false;
  }
}

/**
 * A named login changes its own password. The current one is asked for; every
 * other device is signed out and this one stays signed in. The owner password
 * isn't kept here (it is ADMIN_PASSWORD in the site's settings).
 */
export async function staffChangePassword(me: Me, current: string, next: string): Promise<string | null> {
  const k = staffKey();
  if (me.role === "owner" || !me.id) return "The owner password is set where the site is hosted, not here. Named logins change their own password here.";
  if (!k) return "Please sign in again.";
  const problem = passwordProblem(next);
  if (problem) return problem;
  if (next === current) return "Pick a new password, different from the one you have.";
  const db = adminDb();
  const r = await db.from("fittings_staff_users").select("*").eq("id", me.id).maybeSingle();
  const u = r.error ? null : (r.data as StaffRow | null);
  if (!u || u.disabled) return "Please sign in again.";
  const locked = "Too many tries. Wait 15 minutes, then try again.";
  if (u.locked_until && Date.parse(u.locked_until) > Date.now()) return locked;
  if (!verifyPassword(current, u.password_hash)) {
    const failed = (u.failed_logins ?? 0) + 1;
    const wait = lockMinutes(failed);
    await db
      .from("fittings_staff_users")
      .update({ failed_logins: wait ? 0 : failed, locked_until: wait ? new Date(Date.now() + wait * 60_000).toISOString() : null })
      .eq("id", u.id);
    return wait ? locked : "That isn't your current password.";
  }
  const hash = hashPassword(next);
  const w = await db.from("fittings_staff_users").update({ password_hash: hash, failed_logins: 0, locked_until: null }).eq("id", u.id);
  if (w.error) return "The password didn't save. Try again.";
  (await cookies()).set(STAFF_COOKIE, makeToken(u.id, Date.now() + MAX_AGE_S * 1000, passwordTag(hash), k), { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: MAX_AGE_S });
  return null;
}
