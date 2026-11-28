// Puts changes made on the other back-office pages (catalog editor, shelf map,
// space map, survey, supplier photos, part capture, hose requests) on the same
// record as the main back office, and applies the same role rules to them.
import { currentStaff } from "./auth";
import { adminDb } from "./server";
import { auditDetail, isRead, whyNot } from "./staff";
import { logStaff } from "./staff-server";

/**
 * Wraps a route's POST. For a signed-in back-office person it refuses what
 * their role may not do, runs the work, and records a change that went
 * through. Anyone else (a shopper, a dealer) passes straight through.
 */
export function recorded(area: string, handler: (req: Request) => Promise<Response>): (req: Request) => Promise<Response> {
  return async (req: Request) => {
    const isJson = (req.headers.get("content-type") ?? "").includes("application/json");
    let body: Record<string, unknown> = {};
    if (isJson) {
      try {
        const read = (await req.clone().json()) as unknown;
        if (read && typeof read === "object") body = read as Record<string, unknown>;
      } catch {
        /* the route itself answers an unreadable request */
      }
    }
    const action = `${area}:${typeof body.action === "string" ? body.action.slice(0, 40) : isJson ? "save" : "photo"}`;
    const me = await currentStaff().catch(() => null);
    if (me) {
      const refused = whyNot(me.role, action, body);
      if (refused) return Response.json({ ok: false, message: refused }, { status: 403 });
    }
    const res = await handler(req);
    if (me && res.ok && !isRead(action)) await logStaff(adminDb(), me, action, auditDetail(body));
    return res;
  };
}
