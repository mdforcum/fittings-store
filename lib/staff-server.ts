// Back-office logins and the record of who did what. Server only.
import type { SupabaseClient } from "@supabase/supabase-js";
import { okEmail } from "./operations";
import { ActionError } from "./operations-server";
import { hashPassword, passwordProblem } from "./passwords";
import { STAFF_NOT_SET_UP, readStaffRole, type Me, type StaffEvent } from "./staff";

type Payload = Record<string, unknown>;
const str = (v: unknown, max = 200) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const isId = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const missing = (e: { code?: string; message?: string } | null) => !!e && (e.code === "PGRST205" || e.code === "42P01" || /could not find the table|does not exist|schema cache/i.test(e.message ?? ""));
function fail(message: string): never {
  throw new ActionError(message);
}

/** Adds one line to the back office's record. Best effort: a missing table never stops the work itself. */
export async function logStaff(db: SupabaseClient, me: Me, action: string, detail: Record<string, unknown> = {}): Promise<void> {
  try {
    await db.from("fittings_staff_events").insert({ user_id: me.id, user_name: me.name, role: me.role, action, detail });
  } catch {
    /* the record is best effort */
  }
}

export type StaffLogin = { id: string; email: string; name: string; role: "manager" | "staff"; disabled: boolean; last_login_at: string | null };

/** The staff.* actions. The caller has already checked the role may run them. */
export async function runStaff(action: string, a: Payload, db: SupabaseClient, me: Me): Promise<Record<string, unknown>> {
  switch (action) {
    case "staff.list": {
      const r = await db.from("fittings_staff_users").select("*").order("created_at");
      if (r.error) return { ready: false, users: [] };
      const users: StaffLogin[] = ((r.data ?? []) as Array<Record<string, unknown>>).map((u) => ({
        id: String(u.id),
        email: String(u.email),
        name: String(u.name ?? ""),
        role: readStaffRole(u.role),
        disabled: u.disabled === true,
        last_login_at: typeof u.last_login_at === "string" ? u.last_login_at : null,
      }));
      return { ready: true, users };
    }

    case "staff.save": {
      const email = str(a.email, 120).toLowerCase();
      if (!okEmail(email)) fail("Enter the person's email address.");
      const pw = typeof a.password === "string" ? a.password : "";
      const problem = passwordProblem(pw);
      if (problem) fail(problem);
      const cur = await db.from("fittings_staff_users").select("id").eq("email", email).maybeSingle();
      if (missing(cur.error)) fail(STAFF_NOT_SET_UP);
      // A new password signs that person out everywhere and clears any lock.
      const row = { email, password_hash: hashPassword(pw), disabled: false, failed_logins: 0, locked_until: null };
      const r = cur.data
        ? await db.from("fittings_staff_users").update({ ...row, ...(str(a.name, 80) ? { name: str(a.name, 80) } : {}) }).eq("id", cur.data.id as string)
        : await db.from("fittings_staff_users").insert({ ...row, name: str(a.name, 80), role: readStaffRole(a.role) });
      if (r.error) fail(missing(r.error) ? STAFF_NOT_SET_UP : r.error.message);
      return { saved: email, reset: !!cur.data };
    }

    case "staff.role": {
      if (!isId(a.user_id)) fail("Pick the login.");
      if (a.role !== "manager" && a.role !== "staff") fail("Pick manager or staff.");
      const r = await db.from("fittings_staff_users").update({ role: a.role }).eq("id", a.user_id).select("id");
      if (r.error) fail(missing(r.error) ? STAFF_NOT_SET_UP : r.error.message);
      if (!(r.data ?? []).length) fail("That login isn't there any more.");
      return {};
    }

    case "staff.disable": {
      if (!isId(a.user_id)) fail("Pick the login.");
      // Turning a login off ends its sessions for good; turning it back on asks for a fresh sign-in.
      const off = a.disabled !== false;
      const r = await db
        .from("fittings_staff_users")
        .update(off ? { disabled: true, sessions_end_at: new Date().toISOString() } : { disabled: false, failed_logins: 0, locked_until: null })
        .eq("id", a.user_id)
        .select("id");
      if (r.error) fail(missing(r.error) ? STAFF_NOT_SET_UP : r.error.message);
      if (!(r.data ?? []).length) fail("That login isn't there any more.");
      return {};
    }

    case "staff.activity": {
      const r = await db.from("fittings_staff_events").select("*").order("id", { ascending: false }).limit(100);
      if (r.error) return { ready: false, events: [] };
      const events: StaffEvent[] = ((r.data ?? []) as Array<Record<string, unknown>>).map((e) => ({
        id: Number(e.id),
        user_name: String(e.user_name ?? ""),
        role: String(e.role ?? ""),
        action: String(e.action ?? ""),
        detail: (e.detail && typeof e.detail === "object" ? e.detail : {}) as Record<string, unknown>,
        created_at: String(e.created_at ?? ""),
      }));
      return { ready: true, events, me: me.name };
    }

    default:
      return fail("Unknown action.");
  }
}
