// One unit's own page. It exists only while the unit is listed for this store:
// once it is sold, removed or switched off, the address stops working.
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { photoUrl } from "@/lib/catalog";
import { CALL_FOR_PRICE, CONDITION_WORDS, hoursText, priceText, unitName } from "@/lib/equipment";
import { channelFor, equipmentPath, listedUnits, townOf } from "@/lib/equipment-public";
import { getCatalog } from "@/lib/server";
import { lookStyle } from "@/lib/storefront";
import { storeForRequest } from "@/lib/storefront-server";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };
const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : null);

async function load({ params, searchParams }: Props) {
  const id = decodeURIComponent((await params).id);
  const { look, storefront } = await storeForRequest(one((await searchParams).storefront));
  const { channel, dealerId } = channelFor(storefront);
  const [units, catalog] = await Promise.all([listedUnits(channel, dealerId), getCatalog()]);
  const unit = units.find((u) => u.id === id) ?? null;
  return { look, channel, unit, storeName: look?.name || catalog.settings.store_name, email: look?.email || catalog.settings.email, phone: look?.phone ?? "" };
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const { look, unit, storeName } = await load(props);
  if (!unit) return { title: `Not listed | ${storeName}`, robots: { index: false } };
  const title = `${unitName(unit)} for sale | ${storeName}`;
  const description = [unitName(unit), hoursText(unit.hours), CONDITION_WORDS[unit.condition], priceText(unit.price_cents), townOf(unit)].filter(Boolean).join(". ");
  const images = unit.photos.slice(0, 4).map(photoUrl);
  return {
    title,
    description,
    alternates: { canonical: equipmentPath(unit.id) },
    ...(look?.preview ? { robots: { index: false, follow: false } } : {}),
    openGraph: { title, description, url: equipmentPath(unit.id), siteName: storeName, type: "website", ...(images.length ? { images } : {}) },
  };
}

export default async function UnitPage(props: Props) {
  const { look, channel, unit, storeName, email, phone } = await load(props);
  if (!unit) notFound();
  const suffix = look?.preview ? `?storefront=${look.slug}` : "";
  const home = `/${suffix}`;
  const name = unitName(unit);
  const subject = encodeURIComponent(`${name}${unit.stock_number ? ` (stock no. ${unit.stock_number})` : ""}${channel === "backroad" ? ` at ${unit.dealer_name}` : ""}`);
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
            <Link href={`/equipment${suffix}`}>All equipment</Link>
            <Link href={home}>Parts</Link>
          </nav>
        </div>
      </header>
      <main className="wrap part-page eqp">
        <p className="crumbs">
          <Link href={`/equipment${suffix}`}>Equipment for sale</Link> <span aria-hidden="true">›</span> {name}
        </p>
        <div className="part-cols">
          <div className="gallery part-photos" tabIndex={0} aria-label="Photos">
            {unit.photos.length > 0 ? (
              unit.photos.map((path, i) => (
                <div key={path}>
                  {/* eslint-disable-next-line @next/next/no-img-element -- stored photo, already sized for the web */}
                  <img src={photoUrl(path)} alt={`${name}, photo ${i + 1} of ${unit.photos.length}`} loading={i === 0 ? "eager" : "lazy"} />
                </div>
              ))
            ) : (
              <div className="eqp-nophoto">Photo coming soon</div>
            )}
          </div>
          <div className="part-info">
            <h1>{name}</h1>
            <p className="eqp-bigprice">
              {priceText(unit.price_cents)}
              {unit.status === "on_hold" && <span className="eqp-hold">On hold</span>}
            </p>
            {unit.status === "on_hold" && <p className="hint">Someone has asked the dealer to hold this unit. Ask if it comes back up for sale.</p>}
            <dl className="specs">
              {unit.hours != null && (
                <>
                  <dt>Hours</dt>
                  <dd>{hoursText(unit.hours)}</dd>
                </>
              )}
              <dt>Condition</dt>
              <dd>{CONDITION_WORDS[unit.condition]}</dd>
              {unit.stock_number && (
                <>
                  <dt>Stock no.</dt>
                  <dd>{unit.stock_number}</dd>
                </>
              )}
              {townOf(unit) && (
                <>
                  <dt>Where it is</dt>
                  <dd>{townOf(unit)}</dd>
                </>
              )}
              {channel === "backroad" && (
                <>
                  <dt>Offered by</dt>
                  <dd>{unit.dealer_name}</dd>
                </>
              )}
            </dl>
            {unit.description && <p className="eqp-desc">{unit.description}</p>}
            {email && (
              <a className="btn" href={`mailto:${email}?subject=${subject}`}>
                {unit.price_cents == null ? `Email to ask the price` : "Email about this unit"}
              </a>
            )}
            {phone && (
              <p>
                Or call <a href={`tel:${phone.replace(/[^\d+]/g, "")}`}>{phone}</a>.
              </p>
            )}
            <p className="hint">
              {unit.price_cents == null ? `${CALL_FOR_PRICE}. ` : ""}
              The details here come from the dealer. Look the machine over yourself before you buy.
            </p>
          </div>
        </div>
      </main>
    </div>
  );
}
