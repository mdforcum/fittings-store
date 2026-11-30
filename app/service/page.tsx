// The Service page. Today it is a directory: repair shops that chose to be
// listed, closest to a ZIP code first, each with a phone and an email. The
// person contacts the shop themselves; the page collects nothing about them
// and passes nothing along. It needs no script to work.
//
// With requests switched on (requestsOn(), off for now) it becomes the form
// for asking one of those shops for service through the site.
//
// On a dealer's own site only that dealer's shops are shown.
import type { Metadata } from "next";
import Link from "next/link";
import ServiceRequest from "@/components/ServiceRequest";
import { channelFor } from "@/lib/equipment-public";
import { DIRECTORY_NOTE, milesText, shopTitle, shopTown, telHref, truckLine, zipOf } from "@/lib/service-requests";
import { requestsOn, shopsNear } from "@/lib/service-requests-server";
import { getCatalog } from "@/lib/server";
import { lookStyle } from "@/lib/storefront";
import { storeForRequest } from "@/lib/storefront-server";

export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };
const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : null);

async function load({ searchParams }: Props) {
  const q = await searchParams;
  const { look, storefront } = await storeForRequest(one(q.storefront));
  const { channel, dealerId } = channelFor(storefront);
  const typed = (one(q.zip) ?? "").trim();
  const zip = zipOf(typed);
  const canMove = one(q.move) !== "0";
  // With no ZIP code the shops come back by name; with one, closest first.
  const [near, catalog] = await Promise.all([shopsNear(zip, channel, dealerId, canMove), getCatalog()]);
  return { look, channel, shops: near.shops, typed, zip, canMove, storeName: look?.name || catalog.settings.store_name, email: look?.email || catalog.settings.email };
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const { look, shops, storeName } = await load(props);
  const asking = requestsOn();
  return {
    title: `${asking ? "Get a machine fixed" : "Find a repair shop"} | ${storeName}`,
    description: asking
      ? "Tell a repair shop near you what is wrong with your machine. Pick the shop, send the details, and they answer you."
      : "Repair shops for farm and heavy equipment, closest to you first, with what each one works on and how to reach it.",
    alternates: { canonical: "/service" },
    // With no shop listed, or a staff preview of a store that isn't open yet, the page stays out of search.
    ...(look?.preview || shops.length === 0 ? { robots: { index: false, follow: false } } : {}),
  };
}

export default async function ServicePage(props: Props) {
  const { look, channel, shops, typed, zip, canMove, storeName, email } = await load(props);
  const asking = requestsOn();
  const suffix = look?.preview ? `?storefront=${look.slug}` : "";
  const home = `/${suffix}`;
  const help = email ? (
    <>
      {" "}
      Email <a href={`mailto:${email}`}>{email}</a> and we&apos;ll help you find one.
    </>
  ) : null;
  return (
    <div className={look ? "storefront" : undefined} style={look ? (lookStyle(look) as React.CSSProperties) : undefined}>
      <header className="top">
        <div className="wrap">
          <Link className={look?.logo_url ? "brand brand-logo" : "brand"} href={home}>
            {look?.logo_url ? (
              // eslint-disable-next-line @next/next/no-img-element -- a dealer's own logo file, shown as is
              <img src={look.logo_url} alt={storeName} height={48} />
            ) : (
              storeName
            )}
          </Link>
          <nav aria-label="Store">
            <Link href={home}>Parts</Link>
          </nav>
        </div>
      </header>
      <main className="wrap rq">
        <h1>{asking ? "Get a machine fixed" : "Find a repair shop"}</h1>
        {shops.length === 0 ? (
          <p className="empty">
            {asking ? "No shop is taking service requests here yet." : "No repair shop is listed here yet."}
            {help}
          </p>
        ) : asking ? (
          <ServiceRequest storefront={look?.preview ? look.slug : ""} ownSite={channel === "dealer"} supportEmail={email} />
        ) : (
          <div className="rq-step">
            <p>{DIRECTORY_NOTE}</p>
            <form className="rq-set" method="get" action="/service">
              {look?.preview && <input type="hidden" name="storefront" value={look.slug} />}
              <label>
                Your ZIP code, or the ZIP code where the machine is
                <input className="field rq-zip" name="zip" inputMode="numeric" maxLength={10} autoComplete="postal-code" defaultValue={typed} />
              </label>
              <fieldset className="rq-plain">
                <legend>Can the machine get to a shop?</legend>
                <label className="rq-pick">
                  <input type="radio" name="move" value="1" defaultChecked={canMove} />
                  Yes, I can bring it in or haul it
                </label>
                <label className="rq-pick">
                  <input type="radio" name="move" value="0" defaultChecked={!canMove} />
                  No, it is stuck where it is
                </label>
              </fieldset>
              {typed && !zip && (
                <p className="err" role="alert">
                  Type your 5-digit ZIP code.
                </p>
              )}
              <button type="submit" className="btn ghost">
                Show the closest shops first
              </button>
            </form>
            <h2>
              {channel === "dealer" ? "Our shops" : "Shops"}
              {zip ? `, closest to ${zip} first` : ""}
            </h2>
            {zip && !canMove && <p className="hint">Shops whose service truck comes out to you are listed first.</p>}
            <ul className="rq-shops">
              {shops.map((s) => {
                const title = shopTitle(s, shops);
                const tel = telHref(s.phone);
                return (
                  <li key={s.location_id} className="rq-shop">
                    <div>
                      <strong>{title}</strong>
                      {s.closest && <span className="rq-tag">Closest</span>}
                      <span>{[shopTown(s), milesText(s.miles)].filter(Boolean).join(" · ")}</span>
                      {s.works_on && <span>Works on: {s.works_on}</span>}
                      {truckLine(s, canMove) && <span className={!canMove && (s.reach === "none" || s.reach === "far") ? "rq-no" : undefined}>{truckLine(s, canMove)}</span>}
                    </div>
                    <div className="rq-reach">
                      {tel && (
                        <a className="btn" href={tel} aria-label={`Call ${title} at ${s.phone}`}>
                          Call {s.phone}
                        </a>
                      )}
                      {s.email && (
                        <a className={tel ? "btn ghost" : "btn"} href={`mailto:${s.email}`} aria-label={`Email ${title}`}>
                          Email the shop
                        </a>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
            {email && (
              <p className="hint">
                Can&apos;t find a shop for your machine? Email <a href={`mailto:${email}`}>{email}</a>.
              </p>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
