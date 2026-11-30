"use client";
// Asking a shop for service, one step at a time: where you are, which shop,
// what is wrong. Nothing is sent until the last step, and it goes only to the
// shop the person picked. What they have typed is kept on this device while
// they work, so a dropped signal or a wrong tap doesn't lose it.
import { useEffect, useRef, useState } from "react";
import { MAX_REQUEST_PHOTOS, URGENCIES, URGENCY_WORDS, consentWords, milesText, requestRow, shopTown, truckText, zipOf, type ShopOffer, type Urgency } from "@/lib/service-requests";
import { shrinkPhoto } from "@/lib/shrink";

type Shop = ShopOffer & { title: string };
type Step = "where" | "shops" | "details" | "sent";
type Sent = { number: string; shop: string; town: string; phone: string };
type Draft = { zip: string; can_move: boolean; name: string; phone: string; email: string; machine_make: string; machine_model: string; machine_year: string; machine_hours: string; problem: string; urgency: Urgency };

const EMPTY: Draft = { zip: "", can_move: true, name: "", phone: "", email: "", machine_make: "", machine_model: "", machine_year: "", machine_hours: "", problem: "", urgency: "soon" };
const KEY = "service-request-draft";
/** All the photos together, under what one message to the server may carry. */
const MAX_SEND_BYTES = 3_500_000;

function savedDraft(): Draft {
  try {
    const raw = window.sessionStorage.getItem(KEY);
    const d = raw ? (JSON.parse(raw) as Partial<Draft>) : null;
    return d && typeof d === "object" ? { ...EMPTY, ...d } : EMPTY;
  } catch {
    return EMPTY;
  }
}

export default function ServiceRequest({ storefront, ownSite, supportEmail }: { storefront: string; ownSite: boolean; supportEmail: string }) {
  const [step, setStep] = useState<Step>("where");
  const [d, setD] = useState<Draft>(EMPTY);
  const [shops, setShops] = useState<Shop[]>([]);
  const [shop, setShop] = useState<Shop | null>(null);
  const [photos, setPhotos] = useState<Array<{ blob: Blob; url: string }>>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState<Sent | null>(null);
  const [trap, setTrap] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const loaded = useRef(false);

  // What was typed before, on this device, comes back after a reload.
  useEffect(() => {
    const t = setTimeout(() => {
      setD(savedDraft());
      loaded.current = true;
    }, 0);
    return () => clearTimeout(t);
  }, []);
  useEffect(() => {
    if (!loaded.current) return;
    try {
      window.sessionStorage.setItem(KEY, JSON.stringify(d));
    } catch {
      /* private browsing: the form still works, it just isn't kept */
    }
  }, [d]);
  // Each step starts at its heading, for people using a screen reader or a keyboard.
  useEffect(() => {
    if (step !== "where") heading.current?.focus();
  }, [step]);

  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((cur) => ({ ...cur, [k]: v }));
  const type = (k: keyof Draft) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => set(k, e.target.value as never);
  const go = (to: Step) => {
    setError("");
    setStep(to);
  };

  async function findShops(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    const zip = zipOf(d.zip);
    if (!zip) return setError("Type your 5-digit ZIP code.");
    setBusy(true);
    try {
      const q = new URLSearchParams({ zip, move: d.can_move ? "1" : "0", ...(storefront ? { storefront } : {}) });
      const r = await fetch(`/api/service-request?${q.toString()}`);
      const body = (await r.json()) as { ok?: boolean; shops?: Shop[]; message?: string };
      if (r.ok && body.ok) {
        setShops(body.shops ?? []);
        setShop(null);
        setStep("shops");
      } else setError(body.message ?? "The shops could not be loaded. Try again.");
    } catch {
      setError("The shops could not be loaded. Check your connection and try again.");
    }
    setBusy(false);
  }

  async function addPhotos(e: React.ChangeEvent<HTMLInputElement>) {
    const picked = [...(e.target.files ?? [])].slice(0, MAX_REQUEST_PHOTOS - photos.length);
    e.target.value = "";
    if (!picked.length) return;
    setBusy(true);
    const made: Array<{ blob: Blob; url: string }> = [];
    for (const f of picked) {
      const blob = await shrinkPhoto(f);
      // Only a photo the browser could turn into a small JPEG is sent.
      if (blob.type === "image/jpeg") made.push({ blob, url: URL.createObjectURL(blob) });
    }
    setPhotos((cur) => [...cur, ...made].slice(0, MAX_REQUEST_PHOTOS));
    if (made.length < picked.length) setError("One of those photos could not be read. Try another one.");
    else setError("");
    setBusy(false);
  }
  function dropPhoto(i: number) {
    setPhotos((cur) => {
      URL.revokeObjectURL(cur[i]?.url ?? "");
      return cur.filter((_, n) => n !== i);
    });
  }

  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (!shop) return go("shops");
    setError("");
    const checked = requestRow({ ...d, location_id: shop.location_id });
    if ("problem" in checked) return setError(checked.problem);
    const form = new FormData();
    for (const [k, v] of Object.entries(d)) form.set(k, k === "can_move" ? (v ? "yes" : "no") : String(v));
    form.set("location_id", shop.location_id);
    form.set("website", trap);
    if (storefront) form.set("storefront", storefront);
    // Everything goes in one message, and that message has a size limit.
    if (photos.reduce((n, p) => n + p.blob.size, 0) > MAX_SEND_BYTES) return setError("Those photos are too large to send together. Take one out and try again.");
    photos.forEach((p, i) => form.append("photo", p.blob, `photo-${i + 1}.jpg`));
    setBusy(true);
    try {
      const r = await fetch("/api/service-request", { method: "POST", body: form });
      const body = (await r.json()) as { ok?: boolean; message?: string } & Partial<Sent>;
      if (r.ok && body.ok && body.number) {
        setSent({ number: body.number, shop: body.shop ?? shop.title, town: body.town ?? "", phone: body.phone ?? "" });
        try {
          window.sessionStorage.removeItem(KEY);
        } catch {
          /* nothing was kept */
        }
        setStep("sent");
      } else setError(body.message ?? "The request could not be sent. Try again.");
    } catch {
      setError("The request could not be sent. Check your connection and try again. What you typed is still here.");
    }
    setBusy(false);
  }

  const problem = error ? (
    <p className="err" role="alert">
      {error}
    </p>
  ) : null;
  const help = supportEmail ? (
    <p className="hint">
      Need a hand? Email <a href={`mailto:${supportEmail}`}>{supportEmail}</a>.
    </p>
  ) : null;

  if (step === "sent" && sent) {
    return (
      <section className="rq-step" aria-labelledby="rq-h">
        <h2 id="rq-h" ref={heading} tabIndex={-1}>
          Your request is sent
        </h2>
        <p role="status">
          <b>
            {sent.shop}
            {sent.town ? ` in ${sent.town}` : ""}
          </b>{" "}
          has your request. Your request number is <b>{sent.number}</b>.
        </p>
        <p>They will call or email you with the details you left.{sent.phone ? ` You can also call the shop at ${sent.phone}.` : ""}</p>
        {supportEmail && (
          <p className="hint">
            If you don&apos;t hear from the shop, email <a href={`mailto:${supportEmail}`}>{supportEmail}</a> and give us the request number.
          </p>
        )}
      </section>
    );
  }

  if (step === "shops") {
    return (
      <section className="rq-step" aria-labelledby="rq-h">
        <h2 id="rq-h" ref={heading} tabIndex={-1}>
          Pick a shop
        </h2>
        {shops.length === 0 ? (
          <p className="empty">
            No shop near {zipOf(d.zip)} is taking service requests here yet.
            {supportEmail ? (
              <>
                {" "}
                Email <a href={`mailto:${supportEmail}`}>{supportEmail}</a> and we&apos;ll help you find one.
              </>
            ) : null}
          </p>
        ) : (
          <>
            <p className="hint">
              {ownSite ? "Our shops" : "Shops that take requests here"}, closest to {zipOf(d.zip)} first.
              {d.can_move ? "" : " Shops whose service truck comes out to you are listed first."} You choose. Nothing is sent until you fill in the next step.
            </p>
            <ul className="rq-shops">
              {shops.map((s) => (
                <li key={s.location_id} className="rq-shop">
                  <div>
                    <strong>{s.title}</strong>
                    {s.closest && <span className="rq-tag">Closest</span>}
                    <span>{[shopTown(s), milesText(s.miles)].filter(Boolean).join(" · ")}</span>
                    {s.works_on && <span>Works on: {s.works_on}</span>}
                    <span className={!d.can_move && (s.reach === "none" || s.reach === "far") ? "rq-no" : undefined}>{truckText(s)}</span>
                  </div>
                  <button
                    type="button"
                    className="btn"
                    aria-label={`Pick ${s.title}`}
                    onClick={() => {
                      setShop(s);
                      go("details");
                    }}
                  >
                    Pick this shop
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
        <button type="button" className="btn ghost" onClick={() => go("where")}>
          Change the ZIP code
        </button>
        {help}
      </section>
    );
  }

  if (step === "details" && shop) {
    return (
      <form className="rq-step" onSubmit={send} aria-labelledby="rq-h" noValidate>
        <h2 id="rq-h" ref={heading} tabIndex={-1}>
          Tell {shop.title} what is wrong
        </h2>
        <fieldset className="rq-set">
          <legend>The machine</legend>
          <div className="rq-row">
            <label>
              Make
              <input className="field" value={d.machine_make} maxLength={80} autoComplete="off" onChange={type("machine_make")} placeholder="Case IH" />
            </label>
            <label>
              Model
              <input className="field" value={d.machine_model} maxLength={120} autoComplete="off" onChange={type("machine_model")} placeholder="7120" />
            </label>
          </div>
          <div className="rq-row">
            <label>
              Year, if you know it
              <input className="field" inputMode="numeric" value={d.machine_year} maxLength={4} autoComplete="off" onChange={type("machine_year")} />
            </label>
            <label>
              Hours on the meter, if you know them
              <input className="field" inputMode="decimal" value={d.machine_hours} maxLength={9} autoComplete="off" onChange={type("machine_hours")} />
            </label>
          </div>
          <label>
            What is wrong?
            <textarea className="field" rows={5} value={d.problem} maxLength={2000} onChange={type("problem")} placeholder="What it does, when it started, and anything you already tried." />
          </label>
        </fieldset>
        <fieldset className="rq-set">
          <legend>How soon do you need it?</legend>
          {URGENCIES.map((u) => (
            <label key={u} className="rq-pick">
              <input type="radio" name="urgency" checked={d.urgency === u} onChange={() => set("urgency", u)} />
              {URGENCY_WORDS[u]}
            </label>
          ))}
        </fieldset>
        <fieldset className="rq-set">
          <legend>Photos, if they help (up to {MAX_REQUEST_PHOTOS})</legend>
          {photos.length > 0 && (
            <ul className="rq-photos">
              {photos.map((p, i) => (
                <li key={p.url}>
                  {/* eslint-disable-next-line @next/next/no-img-element -- a photo still on this device */}
                  <img src={p.url} alt={`Photo ${i + 1}`} />
                  <button type="button" className="btn ghost" onClick={() => dropPhoto(i)} aria-label={`Take out photo ${i + 1}`}>
                    Take out
                  </button>
                </li>
              ))}
            </ul>
          )}
          {photos.length < MAX_REQUEST_PHOTOS && (
            <label className="rq-file">
              Add a photo
              <input type="file" accept="image/*" multiple onChange={(e) => void addPhotos(e)} />
            </label>
          )}
          <p className="hint">Only the shop you picked sees them. Where a photo was taken is removed before it is saved.</p>
        </fieldset>
        <fieldset className="rq-set">
          <legend>How the shop reaches you</legend>
          <label>
            Your name
            <input className="field" value={d.name} maxLength={120} autoComplete="name" onChange={type("name")} />
          </label>
          <div className="rq-row">
            <label>
              Phone
              <input className="field" type="tel" inputMode="tel" value={d.phone} maxLength={30} autoComplete="tel" onChange={type("phone")} />
            </label>
            <label>
              Email
              <input className="field" type="email" inputMode="email" value={d.email} maxLength={120} autoComplete="email" onChange={type("email")} />
            </label>
          </div>
          <p className="hint">Leave a phone number, an email, or both.</p>
        </fieldset>
        <div className="rq-hp" aria-hidden="true">
          <label>
            Website
            <input tabIndex={-1} autoComplete="off" value={trap} onChange={(e) => setTrap(e.target.value)} />
          </label>
        </div>
        <p className="rq-consent">{consentWords(shop.title, "Backroad Iron")}</p>
        {problem}
        <button type="submit" className="btn rq-main" disabled={busy}>
          {busy ? "Sending…" : `Send to ${shop.title}`}
        </button>
        <button type="button" className="btn ghost" onClick={() => go("shops")}>
          Pick a different shop
        </button>
        {help}
      </form>
    );
  }

  return (
    <form className="rq-step" onSubmit={findShops} noValidate>
      <p>Tell a repair shop near you what is wrong. We show you the closest shops, and you pick the one you want.</p>
      <label>
        Your ZIP code, or the ZIP code where the machine is
        <input className="field rq-zip" inputMode="numeric" value={d.zip} maxLength={10} autoComplete="postal-code" onChange={type("zip")} />
      </label>
      <fieldset className="rq-set">
        <legend>Can the machine get to a shop?</legend>
        <label className="rq-pick">
          <input type="radio" name="can_move" checked={d.can_move} onChange={() => set("can_move", true)} />
          Yes, I can bring it in or haul it
        </label>
        <label className="rq-pick">
          <input type="radio" name="can_move" checked={!d.can_move} onChange={() => set("can_move", false)} />
          No, it is stuck where it is
        </label>
      </fieldset>
      {problem}
      <button type="submit" className="btn rq-main" disabled={busy}>
        {busy ? "Looking…" : "Find shops near me"}
      </button>
      {help}
    </form>
  );
}
