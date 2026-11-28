// Back-office logins and the record of who did what. Server only.
import type { SupabaseClient } from "@supabase/supabase-js";
import { okEmail } from "./operations";
import { ActionError } from "./operations-server";
import { hashPassword, passwordProblem } from "./passwords";
import { STAFF_COUNTS_NOT_SET_UP, STAFF_NOT_SET_UP, readStaffRole, type Me, type StaffCount, type StaffEvent } from "./staff";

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

    // Staff send a count; a manager answers it ---------------------------------------------------
    case "count.list": {
      const r = await db.from("fittings_staff_counts").select("*").eq("status", "pending").order("id").limit(200);
      if (r.error) return { ready: false, counts: [] };
      const rows = (r.data ?? []) as Array<Record<string, unknown>>;
      const ids = [...new Set(rows.map((x) => String(x.product_id)))];
      const [pr, lo] = await Promise.all([
        ids.length ? db.from("fittings_products").select("id, name, part_number").in("id", ids) : Promise.resolve({ data: [] as Array<Record<string, unknown>> }),
        db.from("fittings_locations").select("id, name"),
      ]);
      const part = new Map(((pr.data ?? []) as Array<Record<string, unknown>>).map((p) => [String(p.id), p]));
      const place = new Map((((lo as { data?: unknown }).data ?? []) as Array<Record<string, unknown>>).map((l) => [String(l.id), String(l.name)]));
      const counts: StaffCount[] = rows.map((x) => ({
        id: Number(x.id),
        product_id: String(x.product_id),
        name: String(part.get(String(x.product_id))?.name ?? x.product_id),
        part_number: String(part.get(String(x.product_id))?.part_number ?? ""),
        location_id: typeof x.location_id === "string" ? x.location_id : null,
        place: typeof x.location_id === "string" ? (place.get(x.location_id) ?? "") : "",
        from_qty: Number(x.from_qty),
        to_qty: Number(x.to_qty),
        note: String(x.note ?? ""),
        asked_name: String(x.asked_name ?? ""),
        asked_at: String(x.asked_at ?? ""),
      }));
      return { ready: true, counts };
    }

    case "count.ask": {
      const productId = str(a.id, 80);
      const qty = typeof a.qty === "number" && Number.isInteger(a.qty) ? a.qty : -1;
      if (!productId) fail("Pick the part.");
      if (qty < 0 || qty > 100000) fail("Enter what you counted as a whole number, 0 or more.");
      const loc = isId(a.location_id) ? a.location_id : null;
      // What the shelf says now, so the manager sees the change being asked for.
      const cur = loc
        ? await db.from("fittings_onhand").select("qty").eq("product_id", productId).eq("location_id", loc).maybeSingle()
        : await db.from("fittings_products").select("qty").eq("id", productId).maybeSingle();
      if (cur.error || (!loc && !cur.data)) fail("That part could not be found.");
      const from = Number((cur.data as { qty?: number } | null)?.qty ?? 0);
      if (from === qty) fail(`The count is already ${qty}. Nothing to send.`);
      // One waiting count per part and location: a newer one replaces it.
      let waiting = db.from("fittings_staff_counts").select("id").eq("product_id", productId).eq("status", "pending");
      waiting = loc ? waiting.eq("location_id", loc) : waiting.is("location_id", null);
      const had = await waiting.limit(1);
      if (missing(had.error)) fail(STAFF_COUNTS_NOT_SET_UP);
      const row = { product_id: productId, location_id: loc, from_qty: from, to_qty: qty, note: str(a.note, 200), asked_by: me.id, asked_name: me.name, asked_at: new Date().toISOString() };
      const old = (had.data ?? [])[0] as { id: number } | undefined;
      const r = old ? await db.from("fittings_staff_counts").update(row).eq("id", old.id).eq("status", "pending") : await db.from("fittings_staff_counts").insert(row);
      if (r.error) fail(missing(r.error) ? STAFF_COUNTS_NOT_SET_UP : r.error.message);
      return { sent: true, replaced: !!old };
    }

    case "count.decide": {
      const id = typeof a.id === "number" && Number.isInteger(a.id) ? a.id : 0;
      if (!id) fail("Pick the count.");
      const approve = a.approve === true;
      // Claim it first, so two managers can't both apply the same count.
      const claim = await db
        .from("fittings_staff_counts")
        .update({ status: approve ? "approved" : "declined", decided_name: me.name, decided_at: new Date().toISOString() })
        .eq("id", id)
        .eq("status", "pending")
        .select("*");
      if (claim.error) fail(missing(claim.error) ? STAFF_COUNTS_NOT_SET_UP : claim.error.message);
      const c = (claim.data ?? [])[0] as Record<string, unknown> | undefined;
      if (!c) fail("Someone already answered that count.");
      if (approve) {
        const note = `Counted by ${String(c!.asked_name || "staff")}, approved by ${me.name}`.slice(0, 200);
        const r = await db.rpc("fittings_count_qty", { p_id: String(c!.product_id), p_qty: Number(c!.to_qty), p_note: note, ...(typeof c!.location_id === "string" ? { p_location: c!.location_id } : {}) });
        if (r.error) {
          // The count didn't change, so the request goes back to waiting.
          await db.from("fittings_staff_counts").update({ status: "pending", decided_name: "", decided_at: null }).eq("id", id);
          fail(`The count didn't save: ${r.error.message}`);
        }
      }
      return { approved: approve };
    }

    default:
      return fail("Unknown action.");
  }
}
