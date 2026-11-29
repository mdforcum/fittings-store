// Equipment for sale. On a dealer's own site: that dealer's units it chose to
// show there. On the Backroad Iron store: every dealer's units they chose to
// show on Backroad Iron. Read fresh on every visit.
import type { Metadata } from "next";
import Link from "next/link";
import { photoUrl } from "@/lib/catalog";
import { CONDITION_WORDS, hoursText, priceText, unitName } from "@/lib/equipment";
import { channelFor, equipmentPath, listedUnits, townOf } from "@/lib/equipment-public";
import { getCatalog } from "@/lib/server";
import { lookStyle } from "@/lib/storefront";
import { storeForRequest } from "@/lib/storefront-server";

export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };
const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : null);

async function load({ searchParams }: Props) {
  const { look, storefront } = await storeForRequest(one((await searchParams).storefront));
  const { channel, dealerId } = channelFor(storefront);
  const [units, catalog] = await Promise.all([listedUnits(channel, dealerId), getCatalog()]);
  return { look, channel, units, storeName: look?.name || catalog.settings.store_name };
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const { look, units, storeName } = await load(props);
  return {
    title: `Equipment for sale | ${storeName}`,
    description: `Used and new equipment for sale from ${storeName}.`,
    alternates: { canonical: "/equipment" },
    // An empty list, or a staff preview of a store that isn't open yet, stays out of search.
    ...(look?.preview || units.length === 0 ? { robots: { index: false, follow: false } } : {}),
  };
}

export default async function EquipmentPage(props: Props) {
  const { look, channel, units, storeName } = await load(props);
  const suffix = look?.preview ? `?storefront=${look.slug}` : "";
  const home = `/${suffix}`;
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
      <main className="wrap eqp">
        <h1>Equipment for sale</h1>
        {units.length === 0 ? (
          <p className="empty">No equipment is listed right now. Check back soon.</p>
        ) : (
          <ul className="eqp-grid">
            {units.map((u) => (
              <li key={u.id}>
                <Link className="eqp-card" href={`${equipmentPath(u.id)}${suffix}`}>
                  {u.photos[0] ? (
                    // eslint-disable-next-line @next/next/no-img-element -- stored photo, already sized for the web
                    <img src={photoUrl(u.photos[0])} alt="" loading="lazy" />
                  ) : (
                    <span className="eqp-nophoto">Photo coming soon</span>
                  )}
                  <span className="eqp-name">{unitName(u)}</span>
                  <span className="eqp-price">
                    {priceText(u.price_cents)}
                    {u.status === "on_hold" && <span className="eqp-hold">On hold</span>}
                  </span>
                  <span className="eqp-line">{[hoursText(u.hours), CONDITION_WORDS[u.condition]].filter(Boolean).join(" · ")}</span>
                  <span className="eqp-line">{[channel === "backroad" ? u.dealer_name : "", townOf(u)].filter(Boolean).join(" · ")}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </main>
    </div>
  );
}
