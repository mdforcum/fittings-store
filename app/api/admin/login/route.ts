import { endSession, passwordMatches, sameOrigin, staffSignIn, startSession } from "@/lib/auth";
import { adminDb, env, json } from "@/lib/server";
import { logStaff } from "@/lib/staff-server";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  if (!sameOrigin(req)) return json({ error: "forbidden" }, 403);
  if (!env.adminPassword) return json({ error: "not_configured", message: "ADMIN_PASSWORD is not set." }, 503);
  let password = "";
  let email = "";
  try {
    const body = (await req.json()) as { password?: unknown; email?: unknown };
    password = String(body.password ?? "").slice(0, 200);
    email = typeof body.email === "string" ? body.email.trim().slice(0, 120) : "";
  } catch {
    /* fall through to the wrong-password path */
  }
  // With an email: a person's own login. Without: the owner password, as before.
  if (email) {
    const r = await staffSignIn(email, password);
    if ("problem" in r) {
      await new Promise((done) => setTimeout(done, 900)); // slows down guessing
      return json({ error: "wrong", message: r.problem }, 401);
    }
    await logStaff(adminDb(), r.me, "sign_in");
    return json({ ok: true });
  }
  if (!passwordMatches(password)) {
    await new Promise((r) => setTimeout(r, 900)); // slows down guessing
    return json({ error: "wrong", message: "That password is not right." }, 401);
  }
  await startSession();
  return json({ ok: true });
}

export async function DELETE(req: Request) {
  if (!sameOrigin(req)) return json({ error: "forbidden" }, 403);
  await endSession();
  return json({ ok: true });
}
