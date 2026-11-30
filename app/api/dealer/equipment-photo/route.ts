// Receives one equipment photo from the dealer page (already shrunk in the
// browser), takes out its hidden details (where it was taken, the phone it
// came from) and stores it on the unit. Equipment photos can be shown to the
// public, so nothing is kept that says where a machine was photographed.
import crypto from "node:crypto";
import { sameOrigin } from "@/lib/auth";
import { currentDealer } from "@/lib/dealer-session";
import { EQUIPMENT_NOT_SET_UP, MAX_PHOTOS, equipmentProblem, readUnit } from "@/lib/equipment";
import { loadEquipment } from "@/lib/equipment-server";
import { stripJpegMeta } from "@/lib/photo-clean";
import { T, adminDb, json } from "@/lib/server";
import { LOCKED_MESSAGE, agreementLocked } from "@/lib/terms-server";

export const dynamic = "force-dynamic";

const MAX_BYTES = 4_000_000;

export async function POST(req: Request) {
  if (!sameOrigin(req)) return json({ ok: false, message: "Please sign in again." }, 401);
  const db = adminDb();
  const s = await currentDealer(db);
  if (!s) return json({ ok: false, message: "Please sign in again." }, 401);
  if (await agreementLocked(db, s.dealer.id)) return json({ ok: false, message: LOCKED_MESSAGE }, 423);

  const id = new URL(req.url).searchParams.get("id") ?? "";
  const type = (req.headers.get("content-type") ?? "").split(";")[0].trim();
  if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ ok: false, message: "Pick the unit again." }, 400);
  if (type !== "image/jpeg") return json({ ok: false, message: "Use a JPG photo." }, 400);

  const raw = new Uint8Array(await req.arrayBuffer());
  if (raw.length === 0 || raw.length > MAX_BYTES) return json({ ok: false, message: "That photo is too large." }, 413);
  const clean = stripJpegMeta(raw);
  if (!clean) return json({ ok: false, message: "That photo could not be read. Try another one." }, 400);

  const found = await db.from("fittings_equipment").select("*").eq("dealer_id", s.dealer.id).eq("id", id).maybeSingle();
  if (found.error) return json({ ok: false, message: EQUIPMENT_NOT_SET_UP }, 409);
  if (!found.data) return json({ ok: false, message: "That unit isn't on your list any more." }, 404);
  const unit = readUnit(found.data as Record<string, unknown>);
  if (unit.photos.length >= MAX_PHOTOS) return json({ ok: false, message: `A unit can have ${MAX_PHOTOS} photos. Remove one to add another.` }, 409);

  const path = `equipment/${s.dealer.id}/${unit.id}/${crypto.randomUUID()}.jpg`;
  const up = await db.storage.from(T.bucket).upload(path, Buffer.from(clean), { contentType: "image/jpeg", cacheControl: "31536000" });
  if (up.error) return json({ ok: false, message: "The photo could not be saved. Try again." }, 500);

  const saved = await db.from("fittings_equipment").update({ photos: [...unit.photos, path], changed_by: s.user.name || s.user.email }).eq("dealer_id", s.dealer.id).eq("id", unit.id);
  if (saved.error) {
    await db.storage.from(T.bucket).remove([path]);
    return json({ ok: false, message: equipmentProblem(saved.error.message, saved.error.code) ?? "The photo could not be saved. Try again." }, 400);
  }
  return json({ ok: true, result: { equipment: await loadEquipment(db, s.dealer.id), id: unit.id, path } });
}
