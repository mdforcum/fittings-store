// Public: a person asks a shop for service through the site. SWITCHED OFF
// unless SERVICE_REQUESTS=on is set (requestsOn()): until then both of these
// answer that requests aren't taken here, and /service is a plain directory.
//   GET  ?zip=62565&move=0   the shops they may pick from here, closest first
//   POST (a form)            send the request to the shop they picked
// On a dealer's own site only that dealer's shops are offered. On the Backroad
// Iron store, every dealer's shops that take Backroad Iron requests are.
// Rules are in lib/service-requests.ts and supabase/add-service-requests.sql.
import { sameOrigin } from "@/lib/auth";
import { channelFor } from "@/lib/equipment-public";
import { MAX_REQUEST_PHOTOS, REQUESTS_NOT_SET_UP, REQUESTS_OFF, requestRow, shopTitle, zipOf, type RequestInput } from "@/lib/service-requests";
import { MAX_PHOTO_BYTES, requestsOn, sendRequest, shopsNear } from "@/lib/service-requests-server";
import { adminDb, env, getCatalog, json } from "@/lib/server";
import { storeForRequest } from "@/lib/storefront-server";

export const dynamic = "force-dynamic";

const off = () => json({ ok: false, message: REQUESTS_NOT_SET_UP }, 503);
const closed = () => json({ ok: false, message: REQUESTS_OFF }, 503);

export async function GET(req: Request) {
  if (!requestsOn()) return closed();
  if (!env.secret) return off();
  const q = new URL(req.url).searchParams;
  const zip = zipOf(q.get("zip"));
  if (!zip) return json({ ok: false, message: "Type your 5-digit ZIP code." }, 400);
  const { storefront } = await storeForRequest(q.get("storefront"));
  const { channel, dealerId } = channelFor(storefront);
  const near = await shopsNear(zip, channel, dealerId, q.get("move") !== "0");
  if (!near.ready) return off();
  // Only what the page shows: no ids beyond the shop's own.
  return json({ ok: true, zip, shops: near.shops.map((s) => ({ ...s, title: shopTitle(s, near.shops) })) });
}

export async function POST(req: Request) {
  if (!requestsOn()) return closed();
  if (!env.secret) return off();
  if (!sameOrigin(req)) return json({ ok: false, message: "The request could not be read. Reload the page and try again." }, 400);
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return json({ ok: false, message: "The request could not be read. Reload the page and try again." }, 400);
  }
  const text = (k: string) => (typeof form.get(k) === "string" ? (form.get(k) as string) : "");
  // A box people can't see. Only a program fills it in.
  if (text("website")) return json({ ok: false, message: "The request could not be sent. Try again." }, 400);

  const input: RequestInput = {
    location_id: text("location_id"), name: text("name"), phone: text("phone"), email: text("email"), zip: text("zip"),
    machine_make: text("machine_make"), machine_model: text("machine_model"), machine_year: text("machine_year"), machine_hours: text("machine_hours"),
    problem: text("problem"), urgency: text("urgency"), can_move: text("can_move") !== "no",
  };
  const built = requestRow(input);
  if ("problem" in built) return json({ ok: false, message: built.problem }, 400);

  const files = form.getAll("photo").filter((f): f is File => typeof f !== "string");
  if (files.length > MAX_REQUEST_PHOTOS) return json({ ok: false, message: `Send up to ${MAX_REQUEST_PHOTOS} photos.` }, 400);
  const photos: Uint8Array[] = [];
  for (const f of files) {
    if (f.size === 0 || f.size > MAX_PHOTO_BYTES) return json({ ok: false, message: "One of the photos is too large. Take it out, or try another one." }, 413);
    photos.push(new Uint8Array(await f.arrayBuffer()));
  }

  const { storefront } = await storeForRequest(text("storefront") || null);
  const { channel, dealerId } = channelFor(storefront);
  const catalog = await getCatalog();
  const out = await sendRequest(adminDb(), { row: built.row, channel, dealerId, photos, keeper: "Backroad Iron", origin: req.headers.get("origin") });
  if (!out.ok) {
    const email = catalog.settings.email;
    return json({ ok: false, message: email ? out.message.replace("Email us", `Email ${email}`).replace("email us", `email ${email}`) : out.message }, out.status);
  }
  return json({ ok: true, ...out.sent });
}
