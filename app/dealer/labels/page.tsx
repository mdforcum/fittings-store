import type { Metadata } from "next";
import BinLabelSheet from "@/components/BinLabelSheet";
import { loadBinLabels, loadLabelStyles, loadPartLabels } from "@/lib/bin-labels-server";
import { currentDealer } from "@/lib/dealer-session";
import { agreementLocked } from "@/lib/terms-server";
import { adminDb } from "@/lib/server";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Bin labels", robots: { index: false, follow: false } };

export default async function DealerLabelsPage() {
  const db = adminDb();
  const s = await currentDealer(db);
  if (!s || (await agreementLocked(db, s.dealer.id))) {
    return (
      <main className="center portal">
        <p>Sign in to the dealer page first, then open bin labels from there.</p>
        <a className="btn" href="/dealer">
          Go to the dealer page
        </a>
      </main>
    );
  }
  // Only this dealer's own locations: never another shop's shelves.
  const lo = await db.from("fittings_locations").select("id").eq("dealer_id", s.dealer.id).eq("kind", "store");
  const mine = ((lo.data ?? []) as Array<{ id: string }>).map((l) => l.id);
  // Part labels cover the parts on this dealer's own shelves. The usual code style is the dealer's own choice.
  const [data, parts, styles] = await Promise.all([loadBinLabels(db, mine), loadPartLabels(db, mine), loadLabelStyles(db, s.dealer.id)]);
  return (
    <BinLabelSheet
      labels={data.labels}
      parts={parts}
      tops={data.tops}
      problem={data.problem}
      styles={styles}
      save={{ url: "/api/dealer", allowed: s.user.role === "manager" }}
      back={{ href: "/dealer#layout", text: "Back to the dealer page" }}
    />
  );
}
