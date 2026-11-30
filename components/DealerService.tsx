"use client";
// Service: work orders for the shop. One job on one machine: what's wrong,
// what was found, what was done, the labor, the parts and other charges, the
// customer's OK, and the bill. Rules are in lib/service.ts and
// supabase/add-service.sql. A billed job is an invoice on the Counter tab.
import { useCallback, useEffect, useState } from "react";
import type { PortalData, PortalStock } from "@/app/api/dealer/route";
import { unitName, type Unit } from "@/lib/equipment";
import { EXEMPT_REASONS, EXEMPT_WORDS, PAY_WORDS, money, rateText, saleNumber, type ExemptReason, type PayKind, type Sale } from "@/lib/pos";
import type { PosData } from "@/lib/pos-server";
import type { Machine } from "@/lib/pos-records";
import {
  ACTIVE, APPROVAL_WAYS, APPROVAL_WORDS, PRINT_NOTE_MAX, SERVICE_NOT_SET_UP, STATUS_WORDS, daysLate, eventLine, machineName, nextStatuses, orderTotals, overApproved, workOrderNumber,
  type ApprovalWay, type OrderStatus, type ServiceLine, type WorkOrder,
} from "@/lib/service";
import type { OrderDetail, ServiceData } from "@/lib/service-server";
import { ROUND_STEPS, ROUND_WORDS, type RoundStep } from "@/lib/service-clock";
import { ListingSettings, Requests } from "./DealerServiceRequests";
import Receipt from "./pos/Receipt";
import ServiceClock, { OnTheClock } from "./ServiceClock";
import ServicePaper, { type PaperCopy } from "./ServicePaper";
import ServiceReport from "./ServiceReport";

type Reply = { ok: boolean; message?: string; result?: Record<string, unknown> };
type Call = (body: Record<string, unknown>) => Promise<Reply>;
type Say = (text: string, bad?: boolean) => void;
type Screen = "shop" | "requests" | "finished" | "report" | "settings";

const dayText = (day: string | null) => (day ? new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : "");
const whenText = (iso: string) => (iso ? new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "");
const hours = (n: number) => `${n} hr`;

export default function DealerService({ data, call }: { data: PortalData; call: Call }) {
  const manager = data.me.role === "manager";
  const [svc, setSvc] = useState<ServiceData | null>(null);
  const [open, setOpen] = useState<OrderDetail | null>(null);
  const [adding, setAdding] = useState(false);
  const [screen, setScreen] = useState<Screen>("shop");
  const [receipt, setReceipt] = useState<{ pos: PosData; sale: Sale } | null>(null);
  const [paper, setPaper] = useState<PaperCopy | null>(null);
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null);
  const say: Say = (text, bad = false) => setNote({ text, bad });

  const take = useCallback((r: Record<string, unknown> | undefined) => {
    if (r?.service) setSvc(r.service as ServiceData);
    if (r && "detail" in r) setOpen((r.detail as OrderDetail | null) ?? null);
  }, []);
  useEffect(() => {
    const t = setTimeout(async () => {
      const r = await call({ action: "service.load" });
      if (r.ok && r.result) take(r.result);
      else setNote({ text: r.message ?? "Service could not be loaded. Try again.", bad: true });
    }, 0);
    return () => clearTimeout(t);
  }, [call, take]);

  async function openJob(id: number) {
    setNote(null);
    const r = await call({ action: "service.get", id });
    if (r.ok && r.result?.detail) setOpen(r.result.detail as OrderDetail);
    else say(r.message ?? "That work order could not be opened. Try again.", true);
  }
  /** Shows a job's invoice the way the Counter tab does, so it prints and voids the same. */
  async function showInvoice(saleId: number) {
    const r = await call({ action: "pos.load" });
    const pos = r.result?.pos as PosData | undefined;
    const sale = pos?.sales.find((x) => x.id === saleId);
    if (!r.ok || !pos || !sale) return say(r.message ?? "The invoice could not be loaded. Find it on the Counter tab, under Sales.", true);
    setReceipt({ pos, sale });
  }

  if (!svc) return <p className={note?.bad ? "err" : "hint"}>{note?.text ?? "Loading service…"}</p>;
  if (!svc.ready) return <p className="empty">{SERVICE_NOT_SET_UP.replace("Email Backroad Iron", `Email ${data.support_email}`)}</p>;
  if (!svc.locations.length) return <p className="empty">Your dealership has no shop set up yet. Email {data.support_email} to add one.</p>;

  const code = (locId: string) => svc.locations.find((l) => l.id === locId)?.code ?? "";
  const inShop = svc.orders.filter((o) => ACTIVE.includes(o.status));
  const finished = svc.orders.filter((o) => !ACTIVE.includes(o.status));
  const asking = svc.requests.list.filter((r) => r.status === "new").length;

  if (receipt) {
    return (
      <section className="dc pos sv" aria-labelledby="sv-title">
        <h2 id="sv-title" className="pos-noprint">
          Service
        </h2>
        <Receipt
          sale={receipt.sale}
          pos={receipt.pos}
          dealerName={data.dealer.name}
          me={{ name: data.me.name, manager }}
          change={0}
          backLabel={open ? "Back to the job" : "Back to all jobs"}
          job={open && open.order.id === receipt.sale.work_order_id ? { machine: machineName(open.order), serial: open.order.machine_serial, hours_in: open.order.hours_in, complaint: open.order.complaint, cause: open.order.cause, correction: open.order.correction } : null}
          call={call}
          onData={async (r) => {
            // A void on the receipt reopens the job: show the job again, as it now stands.
            const pos = r.pos as PosData | undefined;
            const sale = pos?.sales.find((x) => x.id === receipt.sale.id);
            if (sale?.voided && open) {
              setReceipt(null);
              const again = await call({ action: "service.get", id: open.order.id });
              const fresh = await call({ action: "service.load" });
              take({ ...(fresh.result ?? {}), ...(again.result ?? {}) });
              say("The invoice is void. The job is open again, with its parts still on it.");
            } else if (pos && sale) setReceipt({ pos, sale });
          }}
          onBack={() => setReceipt(null)}
        />
      </section>
    );
  }

  if (paper && open) {
    return (
      <section className="dc pos sv" aria-labelledby="sv-title">
        <h2 id="sv-title" className="pos-noprint">
          Service
        </h2>
        <ServicePaper d={open} svc={svc} dealerName={data.dealer.name} copy={paper} onBack={() => setPaper(null)} />
      </section>
    );
  }

  return (
    <section className="dc pos sv" aria-labelledby="sv-title">
      <h2 id="sv-title">Service</h2>
      {note && (
        <p className={note.bad ? "err" : "po-saved"} role={note.bad ? "alert" : "status"}>
          {note.text}
        </p>
      )}
      {adding ? (
        <NewJob
          svc={svc}
          call={call}
          onCancel={() => setAdding(false)}
          onOpened={(r) => {
            take(r);
            setAdding(false);
            say("The job is written up. Add the labor and parts as the work goes.");
          }}
        />
      ) : open ? (
        <Job
          key={open.order.id}
          d={open}
          svc={svc}
          me={{ id: data.me.id, name: data.me.name }}
          manager={manager}
          call={call}
          onData={take}
          say={say}
          onInvoice={(id) => void showInvoice(id)}
          onPaper={(copy) => {
            setNote(null);
            setPaper(copy);
          }}
          onBack={() => {
            setOpen(null);
            setNote(null);
          }}
        />
      ) : (
        <>
          <button type="button" className="btn pos-main" onClick={() => { setAdding(true); setNote(null); }}>
            New work order
          </button>
          <OnTheClock svc={svc} onOpen={(id) => void openJob(id)} />
          <nav className="pos-nav" aria-label="Which jobs">
            {(
              [
                ["shop", `In the shop (${inShop.length})`],
                ...(svc.requests.ready ? ([["requests", `Requests (${asking})`]] as Array<[Screen, string]>) : []),
                ["finished", `Finished (${finished.length})`],
                ...(manager ? ([["report", "Report"], ["settings", "Service settings"]] as Array<[Screen, string]>) : []),
              ] as Array<[Screen, string]>
            ).map(([k, label]) => (
              <button key={k} type="button" className="tab" aria-current={screen === k ? "page" : undefined} onClick={() => setScreen(k)}>
                {label}
              </button>
            ))}
          </nav>
          {screen === "report" && manager ? (
            <ServiceReport today={svc.today} call={call} />
          ) : screen === "settings" && manager ? (
            <>
              <Settings svc={svc} call={call} onData={take} say={say} />
              <ListingSettings svc={svc} call={call} onData={take} say={say} />
            </>
          ) : screen === "requests" && svc.requests.ready ? (
            <Requests svc={svc} manager={manager} test={data.dealer.test} call={call} onData={take} say={say} onOpenJob={(id) => void openJob(id)} />
          ) : screen === "shop" ? (
            inShop.length === 0 ? (
              <p className="empty">No jobs in the shop. Write up a work order when a machine comes in, or an estimate before the work starts.</p>
            ) : (
              ACTIVE.filter((st) => inShop.some((o) => o.status === st)).map((st) => (
                <div key={st}>
                  <h3>
                    {STATUS_WORDS[st]} ({inShop.filter((o) => o.status === st).length})
                  </h3>
                  <JobList jobs={inShop.filter((o) => o.status === st)} code={code} today={svc.today} onOpen={(id) => void openJob(id)} />
                </div>
              ))
            )
          ) : finished.length === 0 ? (
            <p className="empty">No jobs finished in the last two months.</p>
          ) : (
            <JobList jobs={finished} code={code} today={svc.today} onOpen={(id) => void openJob(id)} />
          )}
        </>
      )}
    </section>
  );
}

function JobList({ jobs, code, today, onOpen }: { jobs: WorkOrder[]; code: (locId: string) => string; today: string; onOpen: (id: number) => void }) {
  return (
    <ul className="pos-list sv-list">
      {jobs.map((o) => {
        const late = daysLate(o, today);
        const number = workOrderNumber(code(o.location_id), o.id);
        return (
          <li key={o.id} className="sv-card">
            <div className="sv-what">
              <strong>
                {number} · {o.kind === "shop" ? "Shop job" : o.customer_name}
              </strong>
              <span>{machineName(o) || "No machine written down"}</span>
              <span className="hint">{o.complaint.length > 90 ? `${o.complaint.slice(0, 90)}…` : o.complaint}</span>
              <span className="hint">
                {[
                  o.status === "waiting" && o.waiting_on ? `Waiting on: ${o.waiting_on}` : "",
                  !ACTIVE.includes(o.status) ? STATUS_WORDS[o.status] : "",
                  o.assigned_name ? `Tech: ${o.assigned_name}` : "No tech yet",
                  o.promised_on ? `Promised ${dayText(o.promised_on)}` : "",
                  o.subtotal_cents ? `${money(o.subtotal_cents)} so far` : "",
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
              {late > 0 && (
                <span className="sv-late">
                  {late} {late === 1 ? "day" : "days"} past the promised day
                </span>
              )}
            </div>
            <button type="button" className="btn" onClick={() => onOpen(o.id)} aria-label={`Open work order ${number}`}>
              Open
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function Settings({ svc, call, onData, say }: { svc: ServiceData; call: Call; onData: (r: Record<string, unknown> | undefined) => void; say: Say }) {
  const [rate, setRate] = useState(svc.settings.labor_rate_cents ? String(svc.settings.labor_rate_cents / 100) : "");
  const [taxLabor, setTaxLabor] = useState(svc.settings.tax_labor);
  const [printNote, setPrintNote] = useState(svc.settings.print_note);
  const [round, setRound] = useState<RoundStep>(svc.settings.clock_round_minutes);
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    const r = await call({ action: "service.settings.save", labor_rate: rate, tax_labor: taxLabor, print_note: printNote, clock_round_minutes: round });
    setBusy(false);
    if (!r.ok) return say(r.message ?? "That didn't save. Try again.", true);
    onData(r.result);
    say("Service settings saved. They apply to lines added from now on.");
  }
  return (
    <fieldset className="pos-pay" disabled={busy}>
      <legend>Service settings</legend>
      <label>
        What an hour of labor is billed at, in dollars
        <input className="field" inputMode="decimal" value={rate} maxLength={8} onChange={(e) => setRate(e.target.value)} />
      </label>
      <label className="pos-check">
        <input type="checkbox" checked={taxLabor} onChange={(e) => setTaxLabor(e.target.checked)} />
        Figure sales tax on labor
      </label>
      <p className="hint">Parts always have sales tax figured on them unless the bill is marked no tax. Whether labor is taxed is your call: ask your accountant if you aren&apos;t sure.</p>
      {svc.clock.ready && (
        <label>
          How clocked time is rounded when it goes on the bill
          <select className="field" value={round} onChange={(e) => setRound(Number(e.target.value) as RoundStep)}>
            {ROUND_STEPS.map((r) => (
              <option key={r} value={r}>
                {ROUND_WORDS[r]}
              </option>
            ))}
          </select>
        </label>
      )}
      <label>
        Your shop&apos;s own words, printed at the bottom of every estimate and work order
        <textarea className="field" rows={5} value={printNote} maxLength={PRINT_NOTE_MAX} onChange={(e) => setPrintNote(e.target.value)} />
      </label>
      <p className="hint">Shops use this for their terms, like how long an estimate is good for or storage after a job is done. Backroad Iron does not write these for you: ask your attorney what yours should say. Leave it blank to print nothing.</p>
      <button type="button" className="btn pos-main" onClick={() => void save()}>
        {busy ? "Saving…" : "Save service settings"}
      </button>
    </fieldset>
  );
}

function NewJob({ svc, call, onCancel, onOpened }: { svc: ServiceData; call: Call; onCancel: () => void; onOpened: (r: Record<string, unknown> | undefined) => void }) {
  const [kind, setKind] = useState<"customer" | "shop">("customer");
  const [customerId, setCustomerId] = useState("");
  const [machines, setMachines] = useState<Machine[] | null>(null);
  const [machineId, setMachineId] = useState("");
  const [typed, setTyped] = useState({ make: "", model: "", year: "", serial: "" });
  const [units, setUnits] = useState<Unit[] | null>(null);
  const [unitId, setUnitId] = useState("");
  const [d, setD] = useState({ location_id: svc.locations.length === 1 ? svc.locations[0].id : "", hours_in: "", complaint: "", promised_on: "", assigned_to: "" });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function pickCustomer(id: string) {
    setCustomerId(id);
    setMachineId("");
    setMachines(null);
    if (!id) return;
    const r = await call({ action: "pos.customer.get", customer_id: id });
    const list = ((r.result?.record as { machines?: Machine[] } | undefined)?.machines ?? []).filter((m) => m.active);
    setMachines(list);
    if (list.length === 1) setMachineId(list[0].id);
  }
  async function pickKind(k: "customer" | "shop") {
    setKind(k);
    if (k === "shop" && units === null) {
      const r = await call({ action: "equip.load" });
      const list = ((r.result?.equipment as { units?: Unit[] } | undefined)?.units ?? []).filter((u) => u.status === "in_stock" || u.status === "on_hold");
      setUnits(list);
    }
  }
  async function save(start: "open" | "estimate") {
    setBusy(true);
    setProblem(null);
    const r = await call({ action: "service.open", kind, start, customer_id: customerId, machine_id: machineId || null, machine: typed, equipment_id: unitId || null, ...d });
    setBusy(false);
    if (!r.ok) return setProblem(r.message ?? "That didn't save. Try again.");
    onOpened(r.result);
  }
  const typing = kind === "customer" ? !!customerId && !machineId : !unitId;

  return (
    <fieldset className="pos-pay" disabled={busy}>
      <legend>New work order</legend>
      <label>
        Whose machine is it?
        <select className="field" value={kind} onChange={(e) => void pickKind(e.target.value as "customer" | "shop")}>
          <option value="customer">A customer&apos;s machine</option>
          <option value="shop">One of our own units (not billed)</option>
        </select>
      </label>
      {kind === "customer" ? (
        <>
          <label>
            Customer
            <select className="field" value={customerId} onChange={(e) => void pickCustomer(e.target.value)}>
              <option value="">Pick a customer</option>
              {svc.customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                  {c.company ? ` (${c.company})` : ""}
                </option>
              ))}
            </select>
            <span className="hint">Not on the list? Add them on the Counter tab, under Customers.</span>
          </label>
          {customerId && machines && machines.length > 0 && (
            <label>
              Which machine
              <select className="field" value={machineId} onChange={(e) => setMachineId(e.target.value)}>
                <option value="">One that isn&apos;t on their record yet</option>
                {machines.map((m) => (
                  <option key={m.id} value={m.id}>
                    {[m.year ? String(m.year) : "", m.make, m.model].filter(Boolean).join(" ")}
                    {m.nickname ? ` (${m.nickname})` : ""}
                    {m.serial ? ` · ${m.serial}` : ""}
                  </option>
                ))}
              </select>
            </label>
          )}
        </>
      ) : (
        units &&
        units.length > 0 && (
          <label>
            Which unit
            <select className="field" value={unitId} onChange={(e) => setUnitId(e.target.value)}>
              <option value="">One that isn&apos;t in Equipment</option>
              {units.map((u) => (
                <option key={u.id} value={u.id}>
                  {unitName(u)}
                  {u.stock_number ? ` · ${u.stock_number}` : ""}
                </option>
              ))}
            </select>
          </label>
        )
      )}
      {typing && (
        <>
          <label>
            Make (optional), like Case IH
            <input className="field" value={typed.make} maxLength={80} onChange={(e) => setTyped({ ...typed, make: e.target.value })} />
          </label>
          <label>
            Model{kind === "customer" ? " (leave blank if there is no machine)" : ""}
            <input className="field" value={typed.model} maxLength={120} onChange={(e) => setTyped({ ...typed, model: e.target.value })} />
          </label>
          {kind === "customer" && (
            <label>
              Year (optional)
              <input className="field" inputMode="numeric" value={typed.year} maxLength={4} onChange={(e) => setTyped({ ...typed, year: e.target.value })} />
            </label>
          )}
          <label>
            Serial number (optional)
            <input className="field" value={typed.serial} maxLength={60} autoCapitalize="characters" onChange={(e) => setTyped({ ...typed, serial: e.target.value })} />
          </label>
          {kind === "customer" && <p className="hint">A machine typed here is saved on the customer&apos;s record, so the next job can pick it.</p>}
        </>
      )}
      <label>
        Hours on the meter (optional)
        <input className="field" inputMode="decimal" value={d.hours_in} maxLength={10} onChange={(e) => setD({ ...d, hours_in: e.target.value })} />
      </label>
      <label>
        What is wrong, in the customer&apos;s words
        <textarea className="field" value={d.complaint} maxLength={2000} rows={3} onChange={(e) => setD({ ...d, complaint: e.target.value })} />
      </label>
      <label>
        Promised day (optional)
        <input className="field" type="date" value={d.promised_on} min={svc.today} onChange={(e) => setD({ ...d, promised_on: e.target.value })} />
      </label>
      <label>
        Give the job to (optional)
        <select className="field" value={d.assigned_to} onChange={(e) => setD({ ...d, assigned_to: e.target.value })}>
          <option value="">Nobody yet</option>
          {svc.team.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
      </label>
      {svc.locations.length > 1 && (
        <label>
          Which shop
          <select className="field" value={d.location_id} onChange={(e) => setD({ ...d, location_id: e.target.value })}>
            <option value="">Pick a shop</option>
            {svc.locations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {problem && (
        <p className="err" role="alert">
          {problem}
        </p>
      )}
      <button type="button" className="btn pos-main" onClick={() => void save("open")}>
        {busy ? "Saving…" : "Open the job"}
      </button>
      {kind === "customer" && (
        <button type="button" className="btn" onClick={() => void save("estimate")}>
          Save as an estimate
        </button>
      )}
      <button type="button" className="btn ghost" onClick={onCancel}>
        Cancel
      </button>
    </fieldset>
  );
}

type Panel = null | "words" | "labor" | "part" | "other" | "approve" | "waiting" | "cancel" | "bill";

function Job({ d, svc, me, manager, call, onData, say, onInvoice, onPaper, onBack }: { d: OrderDetail; svc: ServiceData; me: { id: string; name: string }; manager: boolean; call: Call; onData: (r: Record<string, unknown> | undefined) => void; say: Say; onInvoice: (saleId: number) => void; onPaper: (copy: PaperCopy) => void; onBack: () => void }) {
  const { order: o, lines, events, machines } = d;
  const [panel, setPanel] = useState<Panel>(null);
  const [busy, setBusy] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const shop = svc.locations.find((l) => l.id === o.location_id);
  const number = workOrderNumber(shop?.code ?? "", o.id);
  const working = ["estimate", "open", "waiting", "done"].includes(o.status);
  const live = lines.filter((l) => !l.removed);
  const est = orderTotals(lines, svc.tax_default_on, shop?.rate ?? null);
  const over = overApproved(o, est.total_cents);
  const late = daysLate(o, svc.today);
  const unpulled = live.filter((l) => l.kind === "part" && !l.pulled).length;
  const machine = machines.find((m) => m.id === o.machine_id);

  async function send(body: Record<string, unknown>, done: string): Promise<Reply> {
    setBusy(true);
    const r = await call({ ...body, id: body.line_id ? undefined : o.id });
    setBusy(false);
    if (!r.ok) {
      say(r.message ?? "That didn't save. Try again.", true);
      return r;
    }
    onData(r.result);
    setPanel(null);
    say(done);
    return r;
  }
  const move = (to: OrderStatus) => {
    if (to === "waiting") return setPanel("waiting");
    if (to === "cancelled") return setPanel("cancel");
    const done: Partial<Record<OrderStatus, string>> = { open: "The job is open.", done: o.kind === "shop" ? "The work is marked done. Close the job when you are finished with it." : "The work is marked done. It is ready to bill.", closed: "The job is closed." };
    void send({ action: "service.status", status: to }, done[to] ?? "Saved.");
  };
  const moveLabel = (to: OrderStatus) =>
    to === "open" ? (o.status === "estimate" ? "Open the job" : o.status === "waiting" ? "Take it off waiting" : o.status === "done" ? "Work on it again" : "Open it again") : to === "waiting" ? "Mark it waiting" : to === "done" ? "Mark the work done" : to === "closed" ? "Close the job" : "Cancel the job";

  return (
    <div className="sv-job">
      <button type="button" className="btn ghost" onClick={onBack}>
        Back to all jobs
      </button>
      <h3>
        Work order {number}
        <span className={`sv-tag ${o.status}`}>{STATUS_WORDS[o.status]}</span>
      </h3>
      <dl className="eq-facts">
        <dt>{o.kind === "shop" ? "Job" : "Customer"}</dt>
        <dd>{o.kind === "shop" ? "One of our own units (not billed)" : o.customer_name}</dd>
        <dt>Machine</dt>
        <dd>
          {machineName(o) || "None written down"}
          {machine?.nickname ? ` (${machine.nickname})` : ""}
        </dd>
        {o.machine_serial && (
          <>
            <dt>Serial number</dt>
            <dd>{o.machine_serial}</dd>
          </>
        )}
        {o.hours_in !== null && (
          <>
            <dt>Hours in</dt>
            <dd>{o.hours_in.toLocaleString("en-US")}</dd>
          </>
        )}
        <dt>Tech</dt>
        <dd>{o.assigned_name || "Nobody yet"}</dd>
        {o.promised_on && (
          <>
            <dt>Promised</dt>
            <dd>{dayText(o.promised_on)}</dd>
          </>
        )}
        {o.status === "waiting" && (
          <>
            <dt>Waiting on</dt>
            <dd>{o.waiting_on}</dd>
          </>
        )}
        {o.status === "cancelled" && (
          <>
            <dt>Cancelled</dt>
            <dd>{o.cancel_why}</dd>
          </>
        )}
      </dl>
      {late > 0 && (
        <p className="sv-warn" role="status">
          This job is {late} {late === 1 ? "day" : "days"} past the promised day.
        </p>
      )}
      {working && (
        <div className="svr-acts">
          <button type="button" className="btn ghost" onClick={() => onPaper("customer")}>
            {o.status === "estimate" ? "Print the estimate" : "Print the work order"}
          </button>
          <button type="button" className="btn ghost" onClick={() => onPaper("tech")}>
            Print the tech&apos;s copy
          </button>
        </div>
      )}

      <ServiceClock o={o} stretches={d.clock ?? []} svc={svc} me={me} manager={manager} call={call} onData={onData} say={say} />

      <h4>The job</h4>
      {panel === "words" ? (
        <Words o={o} svc={svc} busy={busy} onCancel={() => setPanel(null)} onSave={(body) => void send({ action: "service.save", ...body }, "Saved.")} />
      ) : (
        <>
          <dl className="sv-words">
            <dt>What is wrong</dt>
            <dd>{o.complaint}</dd>
            <dt>What was found</dt>
            <dd>{o.cause || <span className="hint">Not written yet</span>}</dd>
            <dt>What was done</dt>
            <dd>{o.correction || <span className="hint">Not written yet</span>}</dd>
            {o.note && (
              <>
                <dt>Shop note (not shown to the customer)</dt>
                <dd>{o.note}</dd>
              </>
            )}
          </dl>
          {working && (
            <button type="button" className="btn" disabled={busy} onClick={() => setPanel("words")}>
              Change the write-up
            </button>
          )}
        </>
      )}

      <h4>Labor, parts and other charges</h4>
      {live.length === 0 ? (
        <p className="hint">Nothing on the job yet.</p>
      ) : (
        <ul className="pos-list sv-lines">
          {live.map((l) => (
            <li key={l.id}>
              <div className="sv-line">
                <strong>
                  {l.kind === "labor" ? "Labor: " : ""}
                  {l.description}
                  {l.part_number ? <span className="hint"> {l.part_number}</span> : null}
                </strong>
                <span className="hint">
                  {[
                    l.kind === "labor" ? `${hours(l.qty)} at ${money(l.price_cents)} an hour` : `${l.qty} at ${money(l.price_cents)}`,
                    l.kind === "labor" && l.tech_name ? l.tech_name : "",
                    l.kind === "part" ? (l.pulled ? "Pulled from the shelf" : o.status === "estimate" ? "Quoted" : "Not pulled yet") : "",
                    l.kind !== "part" ? (l.taxable ? "Sales tax" : "No sales tax") : "",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </div>
              <span className="sv-amt">{l.no_charge ? "No charge" : money(l.amount_cents)}</span>
              {working && (
                <span className="sv-line-acts">
                  {l.kind === "part" && !l.pulled && o.status !== "estimate" && (
                    <button type="button" className="btn" disabled={busy} onClick={() => void send({ action: "service.line.pull", line_id: l.id }, `Pulled ${l.qty} of ${l.description} from the shelf.`)}>
                      Pull from the shelf
                    </button>
                  )}
                  <button type="button" className="btn ghost" disabled={busy} aria-label={`Take off ${l.description}`} onClick={() => void send({ action: "service.line.remove", line_id: l.id }, l.pulled ? `${l.description} is off the job and back on the shelf.` : `${l.description} is off the job.`)}>
                    Take off
                  </button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {working && panel === null && (
        <div className="eq-acts">
          <button type="button" className="btn" disabled={busy} onClick={() => setPanel("labor")}>
            Add labor
          </button>
          <button type="button" className="btn" disabled={busy} onClick={() => setPanel("part")}>
            Add a part
          </button>
          <button type="button" className="btn" disabled={busy} onClick={() => setPanel("other")}>
            Add another charge
          </button>
        </div>
      )}
      {panel === "labor" && <AddLabor o={o} svc={svc} manager={manager} busy={busy} onCancel={() => setPanel(null)} onAdd={(line) => void send({ action: "service.line.add", line }, "Labor added.")} />}
      {panel === "part" && <AddPart o={o} manager={manager} busy={busy} call={call} onCancel={() => setPanel(null)} onAdd={(line, what) => void send({ action: "service.line.add", line }, what)} />}
      {panel === "other" && <AddOther manager={manager} busy={busy} onCancel={() => setPanel(null)} onAdd={(line) => void send({ action: "service.line.add", line }, "Charge added.")} />}

      <dl className="pos-totals sv-totals">
        <div>
          <dt>Labor</dt>
          <dd>{money(est.labor_cents)}</dd>
        </div>
        <div>
          <dt>Parts</dt>
          <dd>{money(est.parts_cents)}</dd>
        </div>
        {est.other_cents > 0 && (
          <div>
            <dt>Other charges</dt>
            <dd>{money(est.other_cents)}</dd>
          </div>
        )}
        {o.kind === "customer" && svc.tax_default_on && shop?.rate != null && (
          <div>
            <dt>
              Sales tax ({rateText(shop.rate)} on {money(est.taxable_cents)})
            </dt>
            <dd>{money(est.tax_cents)}</dd>
          </div>
        )}
        <div className="pos-total">
          <dt>{o.status === "invoiced" ? "Billed, before any change at billing" : o.kind === "shop" ? "Cost so far" : "Total so far"}</dt>
          <dd>{money(o.kind === "shop" ? est.subtotal_cents : est.total_cents)}</dd>
        </div>
      </dl>

      {o.kind === "customer" && (
        <>
          <h4>The customer&apos;s OK</h4>
          {o.approved_at ? (
            <p>
              {o.approved_by} said yes{o.approved_how ? `, ${APPROVAL_WORDS[o.approved_how].toLowerCase()}` : ""}
              {o.approved_cents !== null ? `, up to ${money(o.approved_cents)}` : ", with no limit set"}. <span className="hint">Written down by {o.approval_taken_by}, {whenText(o.approved_at)}.</span>
            </p>
          ) : (
            <p className="hint">Nobody has written down the customer&apos;s OK yet.</p>
          )}
          {over && (
            <p className="sv-warn" role="status">
              This job is at {money(est.total_cents)}, past the {money(o.approved_cents ?? 0)} the customer said yes to. Get their OK for the new amount and write it down.
            </p>
          )}
          {working && panel === null && (
            <button type="button" className="btn" disabled={busy} onClick={() => setPanel("approve")}>
              {o.approved_at ? "Write down a new OK" : "Write down the customer's OK"}
            </button>
          )}
          {panel === "approve" && <Approve o={o} total={est.total_cents} busy={busy} onCancel={() => setPanel(null)} onSave={(body) => void send({ action: "service.approve", ...body }, "The customer's OK is written down.")} />}
        </>
      )}

      {o.status === "invoiced" && o.sale_id !== null && (
        <>
          <h4>The bill</h4>
          <p>Billed on invoice {saleNumber(shop?.code ?? "", o.sale_id)}. A billed job is kept as it was. To change it, a manager voids the invoice.</p>
          <button type="button" className="btn pos-main" onClick={() => onInvoice(o.sale_id ?? 0)}>
            See the invoice
          </button>
        </>
      )}

      {panel === "waiting" && (
        <Ask legend="Mark it waiting" label="What is the job waiting on?" hint="Like a part on order, or the customer's OK." button="Mark it waiting" busy={busy} onCancel={() => setPanel(null)} onSave={(text) => void send({ action: "service.status", status: "waiting", waiting_on: text }, "The job is marked waiting.")} />
      )}
      {panel === "cancel" && (
        <Ask legend="Cancel the job" label="Why is it being cancelled?" hint="The job is kept on the record. Take any pulled parts off it first, so they go back on the shelf." button="Cancel the job" busy={busy} onCancel={() => setPanel(null)} onSave={(text) => void send({ action: "service.status", status: "cancelled", cancel_why: text }, "The job is cancelled. It is kept on the record.")} />
      )}
      {panel === "bill" && shop && (
        <Bill
          o={o}
          lines={lines}
          svc={svc}
          rate={shop.rate}
          busy={busy}
          onCancel={() => setPanel(null)}
          onBill={async (body) => {
            const r = await send({ action: "service.invoice", ...body }, "Billed.");
            if (r.ok && typeof r.result?.sale_id === "number") onInvoice(r.result.sale_id);
          }}
        />
      )}
      {panel === null && (nextStatuses(o, manager).length > 0 || (o.kind === "customer" && ["open", "waiting", "done"].includes(o.status))) && (
        <>
          <h4>What happens next</h4>
          {unpulled > 0 && o.status !== "estimate" && (
            <p className="hint">
              {unpulled} {unpulled === 1 ? "part hasn't" : "parts haven't"} been pulled from the shelf yet. Pull {unpulled === 1 ? "it" : "them"} or take {unpulled === 1 ? "it" : "them"} off before billing.
            </p>
          )}
          <div className="eq-acts">
            {o.kind === "customer" && ["open", "waiting", "done"].includes(o.status) && (
              <button type="button" className={o.status === "done" ? "btn pos-main" : "btn"} disabled={busy || live.length === 0} onClick={() => setPanel("bill")}>
                Bill this job
              </button>
            )}
            {nextStatuses(o, manager).map((to) => (
              <button key={to} type="button" className={to === "cancelled" ? "btn ghost" : "btn"} disabled={busy} onClick={() => move(to)}>
                {moveLabel(to)}
              </button>
            ))}
          </div>
        </>
      )}

      <h4>History</h4>
      {!showHistory ? (
        <button type="button" className="btn ghost" onClick={() => setShowHistory(true)}>
          Show this job&apos;s history
        </button>
      ) : (
        <ul className="pos-list eq-history">
          {events.map((e) => (
            <li key={e.id}>
              {eventLine(e)}
              <span className="hint"> · {whenText(e.created_at)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Words({ o, svc, busy, onCancel, onSave }: { o: WorkOrder; svc: ServiceData; busy: boolean; onCancel: () => void; onSave: (body: Record<string, unknown>) => void }) {
  const [w, setW] = useState({ complaint: o.complaint, cause: o.cause, correction: o.correction, note: o.note, promised_on: o.promised_on ?? "", hours_in: o.hours_in !== null ? String(o.hours_in) : "", assigned_to: o.assigned_to ?? "" });
  return (
    <fieldset className="pos-pay" disabled={busy}>
      <legend>Change the write-up</legend>
      <label>
        What is wrong, in the customer&apos;s words
        <textarea className="field" value={w.complaint} maxLength={2000} rows={3} onChange={(e) => setW({ ...w, complaint: e.target.value })} />
      </label>
      <label>
        What was found
        <textarea className="field" value={w.cause} maxLength={2000} rows={3} onChange={(e) => setW({ ...w, cause: e.target.value })} />
      </label>
      <label>
        What was done
        <textarea className="field" value={w.correction} maxLength={2000} rows={3} onChange={(e) => setW({ ...w, correction: e.target.value })} />
      </label>
      <label>
        Shop note (never shown to the customer)
        <textarea className="field" value={w.note} maxLength={2000} rows={2} onChange={(e) => setW({ ...w, note: e.target.value })} />
      </label>
      <label>
        Hours on the meter (optional)
        <input className="field" inputMode="decimal" value={w.hours_in} maxLength={10} onChange={(e) => setW({ ...w, hours_in: e.target.value })} />
      </label>
      <label>
        Promised day (optional)
        <input className="field" type="date" value={w.promised_on} onChange={(e) => setW({ ...w, promised_on: e.target.value })} />
      </label>
      <label>
        Tech
        <select className="field" value={w.assigned_to} onChange={(e) => setW({ ...w, assigned_to: e.target.value })}>
          <option value="">Nobody yet</option>
          {svc.team.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
      </label>
      <button type="button" className="btn pos-main" onClick={() => onSave(w)}>
        {busy ? "Saving…" : "Save the write-up"}
      </button>
      <button type="button" className="btn ghost" onClick={onCancel}>
        Cancel
      </button>
    </fieldset>
  );
}

function Ask({ legend, label, hint, button, busy, onCancel, onSave }: { legend: string; label: string; hint: string; button: string; busy: boolean; onCancel: () => void; onSave: (text: string) => void }) {
  const [text, setText] = useState("");
  return (
    <fieldset className="pos-pay" disabled={busy}>
      <legend>{legend}</legend>
      <label>
        {label}
        <input className="field" value={text} maxLength={200} onChange={(e) => setText(e.target.value)} />
        <span className="hint">{hint}</span>
      </label>
      <button type="button" className="btn pos-main" onClick={() => onSave(text)}>
        {button}
      </button>
      <button type="button" className="btn ghost" onClick={onCancel}>
        Go back
      </button>
    </fieldset>
  );
}

function AddLabor({ o, svc, manager, busy, onCancel, onAdd }: { o: WorkOrder; svc: ServiceData; manager: boolean; busy: boolean; onCancel: () => void; onAdd: (line: Record<string, unknown>) => void }) {
  const [l, setL] = useState({ description: "", qty: "", price: "", tech_id: o.assigned_to ?? "", no_charge: false });
  return (
    <fieldset className="pos-pay" disabled={busy}>
      <legend>Add labor</legend>
      <label>
        What was the work?
        <input className="field" value={l.description} maxLength={300} onChange={(e) => setL({ ...l, description: e.target.value })} />
      </label>
      <label>
        Hours, like 1.5
        <input className="field" inputMode="decimal" value={l.qty} maxLength={6} onChange={(e) => setL({ ...l, qty: e.target.value })} />
      </label>
      <label>
        Who did it
        <select className="field" value={l.tech_id} onChange={(e) => setL({ ...l, tech_id: e.target.value })}>
          <option value="">Me</option>
          {svc.team.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
      </label>
      {manager ? (
        <>
          <label>
            Rate for an hour, in dollars (optional)
            <input className="field" inputMode="decimal" value={l.price} maxLength={8} placeholder={svc.settings.labor_rate_cents ? String(svc.settings.labor_rate_cents / 100) : ""} onChange={(e) => setL({ ...l, price: e.target.value })} />
            <span className="hint">{svc.settings.labor_rate_cents ? `Leave it blank for the shop rate, ${money(svc.settings.labor_rate_cents)} an hour.` : "No shop rate is set yet. Set one under Service settings, or type the rate here."}</span>
          </label>
          <label className="pos-check">
            <input type="checkbox" checked={l.no_charge} onChange={(e) => setL({ ...l, no_charge: e.target.checked })} />
            Don&apos;t charge for this
          </label>
        </>
      ) : (
        <p className="hint">{svc.settings.labor_rate_cents ? `It goes on at the shop rate, ${money(svc.settings.labor_rate_cents)} an hour.` : "A manager needs to set the shop's labor rate first."}</p>
      )}
      <button type="button" className="btn pos-main" onClick={() => onAdd({ kind: "labor", ...l })}>
        Add this labor
      </button>
      <button type="button" className="btn ghost" onClick={onCancel}>
        Cancel
      </button>
    </fieldset>
  );
}

function AddPart({ o, manager, busy, call, onCancel, onAdd }: { o: WorkOrder; manager: boolean; busy: boolean; call: Call; onCancel: () => void; onAdd: (line: Record<string, unknown>, done: string) => void }) {
  const [stock, setStock] = useState<PortalStock | null>(null);
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const [qty, setQty] = useState("1");
  const [price, setPrice] = useState("");
  const [wait, setWait] = useState(false);
  const [free, setFree] = useState(false);
  useEffect(() => {
    const t = setTimeout(async () => {
      const r = await call({ action: "stock.load" });
      setStock((r.result?.stock as PortalStock | undefined) ?? { products: [], onhand: {}, low: [] });
    }, 0);
    return () => clearTimeout(t);
  }, [call]);
  const have = (id: string) => stock?.onhand[id]?.[o.location_id] ?? 0;
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = stock && words.length ? stock.products.filter((p) => words.every((w) => `${p.name} ${p.part_number}`.toLowerCase().includes(w))).slice(0, 8) : [];
  const part = stock?.products.find((p) => p.id === picked);
  const quote = o.status === "estimate";
  return (
    <fieldset className="pos-pay" disabled={busy}>
      <legend>Add a part</legend>
      {!part ? (
        <>
          <label>
            Find the part by name or part number
            <input className="field" value={q} onChange={(e) => setQ(e.target.value)} />
          </label>
          {!stock ? <p className="hint">Loading your parts…</p> : words.length > 0 && matches.length === 0 ? <p className="hint">No part matches. For something not in the catalog, use &ldquo;Add another charge&rdquo;.</p> : null}
          <ul className="pos-list">
            {matches.map((p) => (
              <li key={p.id}>
                <button type="button" className="btn ghost sv-pick" onClick={() => setPicked(p.id)}>
                  <strong>{p.name}</strong>
                  <span className="hint">
                    {[p.part_number, p.price_cents ? money(p.price_cents) : "No price yet", `${have(p.id)} on the shelf`].filter(Boolean).join(" · ")}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <>
          <p>
            <strong>{part.name}</strong> <span className="hint">{[part.part_number, part.price_cents ? `${money(part.price_cents)} each` : "No price yet", `${have(part.id)} on the shelf`].filter(Boolean).join(" · ")}</span>
          </p>
          <label>
            How many
            <input className="field" inputMode="numeric" value={qty} maxLength={4} onChange={(e) => setQty(e.target.value)} />
          </label>
          {manager && (
            <>
              <label>
                Price of one, in dollars (optional)
                <input className="field" inputMode="decimal" value={price} maxLength={10} placeholder={part.price_cents ? String(part.price_cents / 100) : ""} onChange={(e) => setPrice(e.target.value)} />
                <span className="hint">Leave it blank for the list price.</span>
              </label>
              <label className="pos-check">
                <input type="checkbox" checked={free} onChange={(e) => setFree(e.target.checked)} />
                Don&apos;t charge for this
              </label>
            </>
          )}
          {quote ? (
            <p className="hint">On an estimate a part is only a quote. Nothing comes off the shelf until the job is open.</p>
          ) : (
            <label className="pos-check">
              <input type="checkbox" checked={wait} onChange={(e) => setWait(e.target.checked)} />
              It isn&apos;t on the shelf yet. Add it without pulling it.
            </label>
          )}
          <button
            type="button"
            className="btn pos-main"
            onClick={() => onAdd({ kind: "part", product_id: part.id, qty, price, pull: !wait, no_charge: free }, quote ? `${part.name} is on the estimate.` : wait ? `${part.name} is on the job, not pulled yet.` : `${part.name} is on the job and off the shelf.`)}
          >
            {quote ? "Add it to the estimate" : wait ? "Add it without pulling" : "Add it and pull it from the shelf"}
          </button>
          <button type="button" className="btn ghost" onClick={() => setPicked(null)}>
            Pick a different part
          </button>
        </>
      )}
      <button type="button" className="btn ghost" onClick={onCancel}>
        Cancel
      </button>
    </fieldset>
  );
}

function AddOther({ manager, busy, onCancel, onAdd }: { manager: boolean; busy: boolean; onCancel: () => void; onAdd: (line: Record<string, unknown>) => void }) {
  const [l, setL] = useState({ description: "", qty: "1", price: "", taxable: false, no_charge: false });
  return (
    <fieldset className="pos-pay" disabled={busy}>
      <legend>Add another charge</legend>
      <label>
        What is it for?
        <input className="field" value={l.description} maxLength={300} onChange={(e) => setL({ ...l, description: e.target.value })} />
        <span className="hint">Like work sent out, shop supplies, hauling, or a part that isn&apos;t in the catalog.</span>
      </label>
      <label>
        How many
        <input className="field" inputMode="decimal" value={l.qty} maxLength={7} onChange={(e) => setL({ ...l, qty: e.target.value })} />
      </label>
      <label>
        Price of one, in dollars
        <input className="field" inputMode="decimal" value={l.price} maxLength={10} onChange={(e) => setL({ ...l, price: e.target.value })} />
      </label>
      <label className="pos-check">
        <input type="checkbox" checked={l.taxable} onChange={(e) => setL({ ...l, taxable: e.target.checked })} />
        Figure sales tax on this
      </label>
      {manager && (
        <label className="pos-check">
          <input type="checkbox" checked={l.no_charge} onChange={(e) => setL({ ...l, no_charge: e.target.checked })} />
          Don&apos;t charge for this
        </label>
      )}
      <button type="button" className="btn pos-main" onClick={() => onAdd({ kind: "other", ...l })}>
        Add this charge
      </button>
      <button type="button" className="btn ghost" onClick={onCancel}>
        Cancel
      </button>
    </fieldset>
  );
}

function Approve({ o, total, busy, onCancel, onSave }: { o: WorkOrder; total: number; busy: boolean; onCancel: () => void; onSave: (body: Record<string, unknown>) => void }) {
  const [a, setA] = useState({ approved_by: o.approved_by || o.customer_name, approved_how: (o.approved_how || "in_person") as ApprovalWay, amount: total ? String(Math.ceil(total / 100)) : "" });
  return (
    <fieldset className="pos-pay" disabled={busy}>
      <legend>The customer&apos;s OK</legend>
      <label>
        Who said yes?
        <input className="field" value={a.approved_by} maxLength={120} onChange={(e) => setA({ ...a, approved_by: e.target.value })} />
      </label>
      <label>
        How did they say it?
        <select className="field" value={a.approved_how} onChange={(e) => setA({ ...a, approved_how: e.target.value as ApprovalWay })}>
          {APPROVAL_WAYS.map((w) => (
            <option key={w} value={w}>
              {APPROVAL_WORDS[w]}
            </option>
          ))}
        </select>
      </label>
      <label>
        Up to how much, in dollars (optional)
        <input className="field" inputMode="decimal" value={a.amount} maxLength={10} onChange={(e) => setA({ ...a, amount: e.target.value })} />
        <span className="hint">The job shows a warning if it runs past this. Leave it blank if they set no limit.</span>
      </label>
      <button type="button" className="btn pos-main" onClick={() => onSave(a)}>
        Write it down
      </button>
      <button type="button" className="btn ghost" onClick={onCancel}>
        Cancel
      </button>
    </fieldset>
  );
}

function Bill({ o, lines, svc, rate, busy, onCancel, onBill }: { o: WorkOrder; lines: ServiceLine[]; svc: ServiceData; rate: number | null; busy: boolean; onCancel: () => void; onBill: (body: Record<string, unknown>) => void }) {
  const customer = svc.customers.find((c) => c.id === o.customer_id);
  const canCharge = svc.allow_account && customer?.on_account === true;
  const kinds = svc.pay_kinds.filter((k) => k !== "other");
  const [taxed, setTaxed] = useState(svc.tax_default_on);
  const [reason, setReason] = useState<ExemptReason | "">("");
  const [exemptNote, setExemptNote] = useState("");
  const [pay, setPay] = useState<PayKind | "account" | "">("");
  const [ref, setRef] = useState("");
  const sum = orderTotals(lines, taxed, rate);
  const body = {
    taxed,
    exempt_reason: taxed ? "" : reason,
    exempt_note: taxed ? "" : exemptNote,
    payments: pay && pay !== "account" && sum.total_cents > 0 ? [{ kind: pay, amount_cents: sum.total_cents, ref }] : [],
    expect_total_cents: sum.total_cents,
  };
  return (
    <fieldset className="pos-pay" disabled={busy}>
      <legend>Bill this job</legend>
      <label className="pos-check">
        <input type="checkbox" checked={taxed} onChange={(e) => setTaxed(e.target.checked)} />
        Charge sales tax{rate !== null ? ` (${rateText(rate)})` : ""}
      </label>
      {!taxed && (
        <>
          <label>
            Why is there no sales tax?
            <select className="field" value={reason} onChange={(e) => setReason(e.target.value as ExemptReason | "")}>
              <option value="">Pick a reason</option>
              {EXEMPT_REASONS.map((x) => (
                <option key={x} value={x}>
                  {EXEMPT_WORDS[x]}
                </option>
              ))}
            </select>
          </label>
          <label>
            What it is for{reason === "other" ? "" : " (optional)"}
            <input className="field" value={exemptNote} maxLength={200} onChange={(e) => setExemptNote(e.target.value)} />
          </label>
        </>
      )}
      <dl className="pos-totals">
        <div>
          <dt>Labor</dt>
          <dd>{money(sum.labor_cents)}</dd>
        </div>
        <div>
          <dt>Parts</dt>
          <dd>{money(sum.parts_cents)}</dd>
        </div>
        {sum.other_cents > 0 && (
          <div>
            <dt>Other charges</dt>
            <dd>{money(sum.other_cents)}</dd>
          </div>
        )}
        <div>
          <dt>{taxed ? `Sales tax on ${money(sum.taxable_cents)}` : "No sales tax"}</dt>
          <dd>{money(sum.tax_cents)}</dd>
        </div>
        <div className="pos-total">
          <dt>Total</dt>
          <dd>{money(sum.total_cents)}</dd>
        </div>
      </dl>
      <label>
        How is it being paid?
        <select className="field" value={pay} onChange={(e) => setPay(e.target.value as PayKind | "account" | "")}>
          <option value="">Pick one</option>
          {kinds.map((k) => (
            <option key={k} value={k}>
              {PAY_WORDS[k]}, paid in full
            </option>
          ))}
          {canCharge && <option value="account">Put it on their account</option>}
        </select>
        <span className="hint">
          {canCharge ? "To take part now and leave the rest on their account, put it on the account, then take the payment on the Counter tab." : `${customer?.name ?? "This customer"} has no account here, so the job is paid in full.`}
        </span>
      </label>
      {(pay === "check" || pay === "card") && (
        <label>
          {pay === "check" ? "Check number (optional)" : "Last four of the card (optional)"}
          <input className="field" value={ref} maxLength={60} onChange={(e) => setRef(e.target.value)} />
        </label>
      )}
      <p className="hint">Billing makes an invoice on the Counter tab. Card payments are written down here, not run: run the card on your own machine.</p>
      <button type="button" className="btn pos-main" disabled={!pay} onClick={() => onBill(body)}>
        {busy ? "Billing…" : `Bill it: ${money(sum.total_cents)}`}
      </button>
      <button type="button" className="btn ghost" onClick={onCancel}>
        Go back
      </button>
    </fieldset>
  );
}
