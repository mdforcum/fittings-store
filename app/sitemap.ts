// The list of pages for search engines: the shop's front page and one page
// per part this store sells. Built for whichever store's address was asked.
import type { MetadataRoute } from "next";
import { headers } from "next/headers";
import { listable, originOf, partPath } from "@/lib/seo";
import { channelFor, equipmentPath, listedUnits } from "@/lib/equipment-public";
import { hasServiceShops } from "@/lib/service-requests-server";
import { getShopCatalog } from "@/lib/server";
import { storeForRequest } from "@/lib/storefront-server";

export const dynamic = "force-dynamic";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const h = await headers();
  const origin = originOf(h.get("x-forwarded-host") ?? h.get("host"), h.get("x-forwarded-proto"));
  if (!origin) return [];
  const { look, storefront } = await storeForRequest(null);
  const ownDealer = storefront && storefront.stock_scope === "own" ? storefront.dealer_id : null;
  const listing = channelFor(storefront);
  const [catalog, units, service] = await Promise.all([getShopCatalog(ownDealer, storefront?.dealer_id ?? null), listedUnits(listing.channel, listing.dealerId), hasServiceShops(listing.channel, listing.dealerId)]);
  return [
    { url: `${origin}/`, changeFrequency: "daily", priority: 1 },
    ...(look ? [] : [{ url: `${origin}/hose`, changeFrequency: "monthly" as const, priority: 0.5 }]),
    ...(service ? [{ url: `${origin}/service`, changeFrequency: "weekly" as const, priority: 0.9 }] : []),
    ...(units.length ? [{ url: `${origin}/equipment`, changeFrequency: "daily" as const, priority: 0.9 }] : []),
    ...units.slice(0, 4000).map((u) => ({ url: `${origin}${equipmentPath(u.id)}`, changeFrequency: "daily" as const, priority: 0.8 })),
    ...catalog.products.filter(listable).slice(0, 45000).map((p) => ({ url: `${origin}${partPath(p.id)}`, changeFrequency: "weekly" as const, priority: 0.8 })),
  ];
}
