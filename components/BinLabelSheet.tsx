"use client";
// Printable labels for bins, the aisles and sections above them, and parts.
// Each label carries its code in big letters and as a bar code, a QR code, or
// both: all three say the same thing, so a label scans the same either way.
// Pick the sheet, pick what to print and how, press Print.
import { useMemo, useState } from "react";
import {
  CODE_STYLES,
  KIND_NAME,
  QR_GAP,
  SHEETS,
  STYLE_NAME,
  fineBars,
  pagesOf,
  sheetById,
  styleOf,
  type BinLabel,
  type CodeStyle,
  type LabelKind,
  type LabelStyles,
  type Sheet,
} from "@/lib/bin-labels";
import { code128Svg } from "@/lib/code128";
import { qrSvg } from "@/lib/qr";

type Top = { id: string; name: string };
type What = "bins" | "parts";

// Drawing a code is the slow part of a big sheet, so each one is drawn once.
const drawn = new Map<string, string>();
function draw(kind: "bar" | "qr", code: string): string {
  const key = `${kind}:${code}`;
  let svg = drawn.get(key);
  if (svg === undefined) {
    svg = kind === "qr" ? qrSvg(code) : code128Svg(code, 30);
    drawn.set(key, svg);
  }
  return svg;
}

/** Past this many characters a code is set smaller beside a QR code, so it wraps onto fewer lines. */
const LONG_CODE = 12;

function Label({ l, style, sheet }: { l: BinLabel; style: CodeStyle; sheet: Sheet }) {
  if (style === "bar") {
    return (
      <div className="bl-label" data-style="bar">
        <span className="bl-code">{l.code}</span>
        <span className="bl-bars" dangerouslySetInnerHTML={{ __html: draw("bar", l.code) }} />
        <span className="bl-line">{l.line}</span>
      </div>
    );
  }
  return (
    <div className={`bl-label bl-has-qr${style === "both" ? " bl-both" : ""}${l.code.length > LONG_CODE ? " bl-long" : ""}`} data-style={style} style={{ columnGap: `${QR_GAP}in` }}>
      <span className="bl-qr" style={{ width: `${sheet.qr}in`, height: `${sheet.qr}in` }} dangerouslySetInnerHTML={{ __html: draw("qr", l.code) }} />
      <span className="bl-text">
        <span className="bl-code">{l.code}</span>
        {style === "both" && <span className="bl-bars" dangerouslySetInnerHTML={{ __html: draw("bar", l.code) }} />}
        <span className="bl-line">{l.line}</span>
      </span>
    </div>
  );
}

export default function BinLabelSheet({
  labels,
  parts = [],
  tops,
  back,
  problem,
  styles: usual,
  save,
}: {
  labels: BinLabel[];
  parts?: BinLabel[];
  tops: Top[];
  back: { href: string; text: string };
  problem?: string;
  /** The shop's usual code for each kind of label. */
  styles: LabelStyles;
  /** Where "Save as our usual" goes, and whether this person may save. */
  save?: { url: string; allowed: boolean };
}) {
  const [sheetId, setSheetId] = useState(SHEETS[0].id);
  const [what, setWhat] = useState<What>(labels.length || !parts.length ? "bins" : "parts");
  const [top, setTop] = useState(tops.length === 1 ? tops[0].id : "all");
  const [every, setEvery] = useState(false);
  const [skip, setSkip] = useState("");
  const [under, setUnder] = useState("");
  const [styles, setStyles] = useState<LabelStyles>(usual);
  const [saved, setSaved] = useState<LabelStyles>(usual);
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null);
  const sheet = sheetById(sheetId);
  const chosen = useMemo(() => {
    const prefix = under.trim().toUpperCase();
    if (what === "parts") return parts.filter((l) => !prefix || l.code.toUpperCase().startsWith(prefix));
    return labels.filter((l) => (top === "all" || l.top === top) && (every || l.leaf) && (!prefix || l.code.startsWith(prefix)));
  }, [labels, parts, what, top, every, under]);
  const pages = pagesOf(chosen, sheet, Number.parseInt(skip, 10) || 0);
  const per = sheet.cols * sheet.rows;
  const any = labels.length > 0 || parts.length > 0;
  const kinds: LabelKind[] = what === "parts" ? ["part"] : every ? ["bin", "level"] : ["bin"];
  const changed = kinds.some((k) => styles[k] !== saved[k]);
  const fine = fineBars(chosen, sheet, styles);

  async function keep() {
    if (!save) return;
    setSaving(true);
    setNote(null);
    try {
      const r = await fetch(save.url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "labels.style.save", styles }) });
      const body = (await r.json().catch(() => null)) as { ok?: boolean; message?: string } | null;
      if (!r.ok || !body?.ok) setNote({ text: body?.message || "That choice didn't save. Try again.", bad: true });
      else {
        setSaved(styles);
        setNote({ text: "Saved. Labels will start this way next time.", bad: false });
      }
    } catch {
      setNote({ text: "That choice didn't save. Check the connection and try again.", bad: true });
    }
    setSaving(false);
  }

  return (
    <main className="wrap bl">
      <style>{`@page { size: letter; margin: ${sheet.marginTop}in ${sheet.marginSide}in 0; }`}</style>
      <div className="bl-controls">
        <p className="eyebrow">Shelf map</p>
        <h1>Bin and part labels</h1>
        <p className="sub">
          Each label has its code as text and as a bar code, a QR code, or both. Stick one on every bin: scanning it in the part finder lists every part
          kept there. Part labels scan straight to the part.
        </p>
        {problem && (
          <p className="err" role="alert">
            {problem}
          </p>
        )}
        {!problem && !any && <p className="empty">No shelf spots yet. Add aisles and bins on the shelf map first, then come back to print their labels.</p>}
        {any && (
          <div className="bl-form">
            <label htmlFor="bl-sheet">
              Label sheet
              <select id="bl-sheet" value={sheetId} onChange={(e) => setSheetId(e.target.value)}>
                {SHEETS.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            {parts.length > 0 && (
              <label htmlFor="bl-what">
                What to print
                <select
                  id="bl-what"
                  value={what}
                  onChange={(e) => {
                    setWhat(e.target.value === "parts" ? "parts" : "bins");
                    setUnder("");
                  }}
                >
                  <option value="bins">Bin and shelf labels</option>
                  <option value="parts">Part labels</option>
                </select>
              </label>
            )}
            {what === "bins" && tops.length > 1 && (
              <label htmlFor="bl-top">
                Location
                <select id="bl-top" value={top} onChange={(e) => setTop(e.target.value)}>
                  <option value="all">Every location</option>
                  {tops.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label htmlFor="bl-under">
              {what === "parts" ? "Only part numbers starting with" : "Only codes starting with"}
              <input
                id="bl-under"
                autoComplete="off"
                autoCapitalize="characters"
                placeholder={what === "parts" ? (parts[0]?.code.slice(0, 3) ?? "") : (labels.find((l) => !l.leaf)?.code ?? "A")}
                value={under}
                onChange={(e) => setUnder(e.target.value)}
              />
            </label>
            <label htmlFor="bl-skip">
              Skip used places on the first sheet
              <input id="bl-skip" inputMode="numeric" autoComplete="off" placeholder="0" value={skip} onChange={(e) => setSkip(e.target.value.replace(/\D/g, ""))} />
            </label>
            {kinds.map((k) => (
              <label htmlFor={`bl-style-${k}`} key={k}>
                {KIND_NAME[k]} print as
                <select id={`bl-style-${k}`} value={styles[k]} onChange={(e) => setStyles({ ...styles, [k]: e.target.value as CodeStyle })}>
                  {CODE_STYLES.map((c) => (
                    <option key={c} value={c}>
                      {STYLE_NAME[c]}
                    </option>
                  ))}
                </select>
              </label>
            ))}
            {what === "bins" && (
              <label className="bl-check">
                <input type="checkbox" checked={every} onChange={(e) => setEvery(e.target.checked)} /> Also print labels for aisles and sections, not only bins
              </label>
            )}
          </div>
        )}
        {any && (
          <>
            <p className="hint">
              A bar code and a QR code hold the same code, so the part finder reads either one. A QR code reads from any angle and stays easy to read on a
              small label. Some plug-in scanners read only bar codes: if yours is one, keep the bar code or print both.
            </p>
            {save && changed && (
              <div className="inline bl-keep">
                {save.allowed ? (
                  <button type="button" className="btn ghost" disabled={saving} onClick={keep}>
                    {saving ? "Saving…" : "Save as our usual"}
                  </button>
                ) : (
                  <span className="hint">This choice is for this print only. A manager sets the shop&apos;s usual.</span>
                )}
              </div>
            )}
            {note && (
              <p className={note.bad ? "err" : "ok"} role={note.bad ? "alert" : "status"}>
                {note.text}
              </p>
            )}
            {fine > 0 && (
              <p className="bl-fine" role="status">
                {fine === chosen.length ? "These labels have" : `${fine} of these labels ${fine === 1 ? "has" : "have"}`} a long code for this label size, so the bar
                code will print with very thin bars. Print one sheet and try a scan first, or pick QR code or a bigger label.
              </p>
            )}
            <p className="hint">{sheet.note} In the print window, set the scale to 100% (&quot;actual size&quot;), not &quot;fit to page&quot;, so the labels line up.</p>
            <p role="status">
              <b>{chosen.length}</b> label{chosen.length === 1 ? "" : "s"} on <b>{pages.length}</b> sheet{pages.length === 1 ? "" : "s"} ({per} to a sheet).
            </p>
            <div className="inline">
              <button type="button" className="btn" disabled={!chosen.length} onClick={() => window.print()}>
                Print labels
              </button>
              <a className="btn ghost" href={back.href}>
                {back.text}
              </a>
            </div>
          </>
        )}
        {!any && (
          <a className="btn ghost" href={back.href}>
            {back.text}
          </a>
        )}
      </div>

      {pages.map((page, n) => (
        <div
          key={n}
          className={`bl-page bl-${sheet.id}`}
          style={{
            gridTemplateColumns: `repeat(${sheet.cols}, ${sheet.width}in)`,
            gridAutoRows: `${sheet.height}in`,
            columnGap: `${sheet.gapX}in`,
            rowGap: `${sheet.gapY}in`,
            ["--bl-pad" as string]: `${sheet.padX}in`,
          }}
        >
          {page.map((l, i) => (l ? <Label key={l.id} l={l} style={styleOf(l, styles)} sheet={sheet} /> : <div className="bl-label bl-blank" key={`blank-${i}`} aria-hidden="true" />))}
        </div>
      ))}
    </main>
  );
}
