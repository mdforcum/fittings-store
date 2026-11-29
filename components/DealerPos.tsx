"use client";
// The counter: ring up a sale from the shop's own shelves, take payment, keep
// customers' accounts, and see the day's numbers. Rules are in lib/pos.ts and
// supabase/add-pos.sql; the screens are in components/pos.
import { useCallback, useEffect, useState } from "react";
import type { PortalData } from "@/app/api/dealer/route";
import { POS_NOT_SET_UP, money, owedOn, saleNumber } from "@/lib/pos";
import Customers from "./pos/Customers";
import Drawers from "./pos/Drawers";
import Oversells from "./pos/Oversells";
import Receipt from "./pos/Receipt";
import Reports from "./pos/Reports";
import Sale from "./pos/Sale";
import Settings from "./pos/Settings";
import { dayText, type Call, type PortalStock, type PosData } from "./pos/types";

type Screen = "sale" | "customers" | "sales" | "drawer" | "report" | "settings";

export default function DealerPos({ data, call }: { data: PortalData; call: Call }) {
  const me = { name: data.me.name, manager: data.me.role === "manager" };
  const [pos, setPos] = useState<PosData | null>(null);
  const [stock, setStock] = useState<PortalStock | null>(null);
  const [screen, setScreen] = useState<Screen>("sale");
  const [receipt, setReceipt] = useState<{ id: number; change: number } | null>(null);
  const [saleKey, setSaleKey] = useState(0);
  const [note, setNote] = useState<string | null>(null);

  const take = useCallback((r: Record<string, unknown>) => {
    if (r.pos) setPos(r.pos as PosData);
    if (r.stock) setStock(r.stock as PortalStock);
  }, []);
  useEffect(() => {
    const t = setTimeout(async () => {
      const r = await call({ action: "pos.load" });
      if (r.ok && r.result) take(r.result);
      else setNote(r.message ?? "The counter could not be loaded. Try again.");
    }, 0);
    return () => clearTimeout(t);
  }, [call, take]);

  if (!pos) return <p className={note ? "err" : "hint"}>{note ?? "Loading the counter…"}</p>;
  if (!pos.ready || !stock) return <p className="empty">{POS_NOT_SET_UP}</p>;
  if (!pos.locations.length) return <p className="empty">Your dealership has no shop set up yet. Email {data.support_email} to add one.</p>;

  const shown = receipt ? pos.sales.find((s) => s.id === receipt.id) : null;
  const go = (s: Screen) => {
    setScreen(s);
    setReceipt(null);
  };
  const tabs: Array<[Screen, string]> = [["sale", "New sale"], ["customers", "Customers"], ["sales", "Sales"], ["drawer", "Cash drawer"], ["report", "Report"], ...(me.manager ? ([["settings", "Counter settings"]] as Array<[Screen, string]>) : [])];
  const code = (locId: string) => pos.locations.find((l) => l.id === locId)?.code ?? "";

  return (
    <section className="dc pos" aria-labelledby="pos-title">
      <h2 id="pos-title" className="pos-noprint">
        Counter
      </h2>
      <nav className="pos-nav pos-noprint" aria-label="Counter">
        {tabs.map(([k, label]) => (
          <button key={k} type="button" className="tab" aria-current={!receipt && screen === k ? "page" : undefined} onClick={() => go(k)}>
            {label}
          </button>
        ))}
      </nav>
      {!shown && screen === "sale" && <Oversells oversells={pos.oversells} locations={pos.locations} manager={me.manager} call={call} onData={take} />}
      {shown ? (
        <Receipt
          sale={shown}
          pos={pos}
          dealerName={data.dealer.name}
          me={me}
          change={receipt?.change ?? 0}
          call={call}
          onData={take}
          onBack={() => {
            setReceipt(null);
            setScreen("sale");
            setSaleKey((k) => k + 1);
          }}
        />
      ) : screen === "sale" ? (
        <Sale
          key={saleKey}
          pos={pos}
          stock={stock}
          me={me}
          call={call}
          onData={take}
          onDone={(r, change) => {
            take(r);
            if (typeof r.sale_id === "number") setReceipt({ id: r.sale_id, change });
          }}
        />
      ) : screen === "customers" ? (
        <Customers pos={pos} me={me} dealerName={data.dealer.name} call={call} onData={take} onOpenSale={(id) => setReceipt({ id, change: 0 })} />
      ) : screen === "drawer" ? (
        <Drawers pos={pos} me={me} myId={data.me.id} call={call} onData={take} />
      ) : screen === "report" ? (
        <Reports pos={pos} call={call} />
      ) : screen === "settings" && me.manager ? (
        <Settings pos={pos} call={call} onData={take} />
      ) : (
        <div className="pos-step">
          <h3>Sales in the last few weeks, and any still owed</h3>
          {pos.sales.length === 0 ? (
            <p className="empty">No counter sales yet.</p>
          ) : (
            <ul className="pos-list">
              {pos.sales.map((s) => (
                <li key={s.id}>
                  <button type="button" className="btn ghost" onClick={() => setReceipt({ id: s.id, change: 0 })}>
                    <span>
                      {saleNumber(code(s.location_id), s.id)} · {dayText(s.sold_on)}
                      {s.customer_name ? ` · ${s.customer_name}` : ""}
                    </span>
                    <span className={s.voided ? "err" : "hint"}>
                      {money(s.total_cents)} · {s.voided ? "Void" : owedOn(s) > 0 ? `Owes ${money(owedOn(s))}` : "Paid"}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
