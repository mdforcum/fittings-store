// Ask for service on a machine. The person types their ZIP code, is shown the
// shops near them (closest first), picks one, and tells that shop what is
// wrong. On a dealer's own site only that dealer's shops are offered.
import type { Metadata } from "next";
import Link from "next/link";
import ServiceRequest from "@/components/ServiceRequest";
import { channelFor } from "@/lib/equipment-public";
import { takesRequests } from "@/lib/service-requests-server";
import { getCatalog } from "@/lib/server";
import { lookStyle } from "@/lib/storefront";
import { storeForRequest } from "@/lib/storefront-server";

export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };
const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : null);

async function load({ searchParams }: Props) {
  const { look, storefront } = await storeForRequest(one((await searchParams).storefront));
  const { channel, dealerId } = channelFor(storefront);
  const [open, catalog] = await Promise.all([takesRequests(channel, dealerId), getCatalog()]);
  return { look, channel, open, storeName: look?.name || catalog.settings.store_name, email: look?.email || catalog.settings.email };
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const { look, open, storeName } = await load(props);
  return {
    title: `Get a machine fixed | ${storeName}`,
    description: "Tell a repair shop near you what is wrong with your machine. Pick the shop, send the details, and they answer you.",
    alternates: { canonical: "/service" },
    // With no shop taking requests, or a staff preview of a store that isn't open yet, the page stays out of search.
    ...(look?.preview || !open ? { robots: { index: false, follow: false } } : {}),
  };
}

export default async function ServicePage(props: Props) {
  const { look, channel, open, storeName, email } = await load(props);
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
      <main className="wrap rq">
        <h1>Get a machine fixed</h1>
        {open ? (
          <ServiceRequest storefront={look?.preview ? look.slug : ""} ownSite={channel === "dealer"} supportEmail={email} />
        ) : (
          <p className="empty">
            No shop is taking service requests here yet.
            {email ? (
              <>
                {" "}
                Email <a href={`mailto:${email}`}>{email}</a> and we&apos;ll help you find one.
              </>
            ) : null}
          </p>
        )}
      </main>
    </div>
  );
}
