import type { Metadata } from "next";
import BinLabelSheet from "@/components/BinLabelSheet";
import Login from "@/components/Login";
import { isAdmin } from "@/lib/auth";
import { HOUSE } from "@/lib/bin-labels";
import { loadBinLabels, loadLabelStyles, loadPartLabels } from "@/lib/bin-labels-server";
import { adminDb } from "@/lib/server";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Bin labels", robots: { index: false, follow: false } };

export default async function AdminLabelsPage() {
  if (!(await isAdmin())) return <Login />;
  const db = adminDb();
  const [data, parts, styles] = await Promise.all([loadBinLabels(db), loadPartLabels(db), loadLabelStyles(db, HOUSE)]);
  return (
    <BinLabelSheet
      labels={data.labels}
      parts={parts}
      tops={data.tops}
      problem={data.problem}
      styles={styles}
      save={{ url: "/api/admin", allowed: true }}
      back={{ href: "/admin#spots", text: "Back to the shelf map" }}
    />
  );
}
