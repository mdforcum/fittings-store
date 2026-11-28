// Bin labels: which spots get a printed label, and how the sheets are laid
// out. A label carries the spot's code as text and as a bar code, and the
// spot's plain-words line. Pure, so the rules can be tested.
import { QUIET, canEncode, code128Modules } from "./code128.ts";
import { treeRows, type Spot } from "./shelf.ts";

export type BinLabel = {
  id: string;
  /** "MCD-A-03-2": printed big, and what the bar code says. */
  code: string;
  /** "McCormick shop, Aisle A, Section 03, Bin 2" */
  line: string;
  /** The top spot this one sits under (a location's shelf map). */
  top: string;
  /** True when nothing sits under it: the bins themselves, not the aisles above them. */
  leaf: boolean;
  /** What the label is for: a bin, a level above the bins (aisle, section, shelf), or a part. */
  kind: LabelKind;
};

export type LabelKind = "bin" | "level" | "part";

/** What is printed on a label: a bar code, a QR code, or both. All three carry the same text. */
export type CodeStyle = "bar" | "qr" | "both";
export const CODE_STYLES: CodeStyle[] = ["bar", "qr", "both"];
export const STYLE_NAME: Record<CodeStyle, string> = { bar: "Bar code", qr: "QR code", both: "Both" };

/** A shop's usual choice for each kind of label, so bins, aisles and parts can each differ. */
export type LabelStyles = Record<LabelKind, CodeStyle>;
export const DEFAULT_STYLES: LabelStyles = { bin: "bar", level: "bar", part: "bar" };
export const KIND_NAME: Record<LabelKind, string> = { bin: "Bins", level: "Aisles and sections", part: "Parts" };

/** Reads a saved choice; anything missing or odd falls back to bar codes. */
export function readStyles(v: unknown): LabelStyles {
  const o = v && typeof v === "object" ? (v as Record<string, unknown>) : {};
  const pick = (k: LabelKind): CodeStyle => ((CODE_STYLES as string[]).includes(String(o[k])) ? (o[k] as CodeStyle) : DEFAULT_STYLES[k]);
  return { bin: pick("bin"), level: pick("level"), part: pick("part") };
}

/** Backroad Iron's own back office, as an owner of label choices. A dealer's owner is its id. */
export const HOUSE = "house";

/** The config key for one shop's label choices: one row per shop, so two shops saving at once can't undo each other. */
export function labelStylesKey(owner: string): string {
  return `label_styles:${owner}`;
}

/** The style a label prints in. */
export function styleOf(label: BinLabel, styles: LabelStyles): CodeStyle {
  return styles[label.kind];
}

/**
 * Labels for parts: the part number as the code, the name as the line. A part
 * with no part number, or one that can't be printed, gets no label.
 */
export function partLabels(parts: Array<{ id: string; name: string; part_number: string }>): BinLabel[] {
  const seen = new Set<string>();
  const out: BinLabel[] = [];
  for (const p of parts) {
    const code = (p.part_number ?? "").trim();
    if (!code || !canEncode(code) || seen.has(code)) continue;
    seen.add(code);
    out.push({ id: `part:${p.id}`, code, line: p.name, top: "", leaf: true, kind: "part" });
  }
  return out.sort((a, b) => a.code.localeCompare(b.code, "en", { numeric: true }));
}

/**
 * Every spot that can carry a label, in shelf order. `tops`, when given,
 * keeps only spots under those top spots (a dealer's own locations).
 */
export function binLabels(spots: Spot[], tops?: Set<string>): BinLabel[] {
  const parents = new Set(spots.map((s) => s.parent_id).filter((p): p is string => !!p));
  const out: BinLabel[] = [];
  let top = "";
  for (const row of treeRows(spots)) {
    if (row.depth === 0) top = row.spot.id;
    if (tops && !tops.has(top)) continue;
    if (!canEncode(row.code)) continue;
    const leaf = !parents.has(row.spot.id);
    out.push({ id: row.spot.id, code: row.code, line: row.line, top, leaf, kind: leaf ? "bin" : "level" });
  }
  return out;
}

/** A sheet layout, in inches, for US letter paper. */
export type Sheet = { id: string; name: string; note: string; cols: number; rows: number; width: number; height: number; gapX: number; gapY: number; marginTop: number; marginSide: number; /** Side padding inside a label, in inches. */ padX: number; /** The side of a printed QR code, in inches. */ qr: number };

export const SHEETS: Sheet[] = [
  { id: "address", name: "Address labels, 30 to a sheet", note: "1 by 2⅝ inch labels, three across and ten down (the common 5160 layout).", cols: 3, rows: 10, width: 2.625, height: 1, gapX: 0.125, gapY: 0, marginTop: 0.5, marginSide: 0.1875, padX: 0.12, qr: 0.84 },
  { id: "shipping", name: "Large labels, 10 to a sheet", note: "2 by 4 inch labels, two across and five down (the common 5163 layout).", cols: 2, rows: 5, width: 4, height: 2, gapX: 0.1875, gapY: 0, marginTop: 0.5, marginSide: 0.15625, padX: 0.2, qr: 1.5 },
  { id: "plain", name: "Plain paper, cut apart", note: "Two across and seven down on plain paper or a full-sheet label, with lines to cut along.", cols: 2, rows: 7, width: 3.75, height: 1.4, gapX: 0, gapY: 0, marginTop: 0.5, marginSide: 0.5, padX: 0.12, qr: 1.2 },
];

/** Space between the QR code and the words beside it, in inches. */
export const QR_GAP = 0.1;

/** How wide the bar code can print on a label, in inches: the label less its side padding, less the QR code when both print. */
export function barRoom(sheet: Sheet, style: CodeStyle): number {
  return Math.max(0, sheet.width - sheet.padX * 2 - (style === "both" ? sheet.qr + QR_GAP : 0));
}

/**
 * The width of the thinnest bar, in thousandths of an inch. A long code on a
 * small label squeezes the bars; a QR code keeps its size better.
 */
export function barMils(text: string, sheet: Sheet, style: CodeStyle): number {
  const modules = code128Modules(text) + QUIET * 2;
  return (barRoom(sheet, style) * 1000) / modules;
}

/**
 * Below this, bars are fine enough that some printers blur them and some
 * scanners miss them. A working rule for the warning, not a tested limit:
 * print one sheet and try it before printing them all.
 */
export const FINE_BAR_MILS = 7.5;

/** How many of these labels would print a bar code finer than the working rule. */
export function fineBars(labels: BinLabel[], sheet: Sheet, styles: LabelStyles): number {
  return labels.filter((l) => {
    const style = styleOf(l, styles);
    return style !== "qr" && barMils(l.code, sheet, style) < FINE_BAR_MILS;
  }).length;
}

export function sheetById(id: string | null | undefined): Sheet {
  return SHEETS.find((s) => s.id === id) ?? SHEETS[0];
}

/** Labels split into sheets, with `skip` blank places first so a part-used sheet can go back in the printer. */
export function pagesOf<T>(labels: T[], sheet: Sheet, skip = 0): Array<Array<T | null>> {
  const per = sheet.cols * sheet.rows;
  const blanks = Math.min(Math.max(0, Math.floor(skip) || 0), per - 1);
  const all: Array<T | null> = [...Array.from({ length: blanks }, () => null), ...labels];
  const pages: Array<Array<T | null>> = [];
  for (let i = 0; i < all.length; i += per) pages.push(all.slice(i, i + per));
  return labels.length ? pages : [];
}

/** True when a sheet fits on US letter paper (8.5 by 11 inches) with its margins. */
export function fitsLetter(s: Sheet): boolean {
  const w = s.marginSide * 2 + s.cols * s.width + (s.cols - 1) * s.gapX;
  const h = s.marginTop + s.rows * s.height + (s.rows - 1) * s.gapY;
  return w <= 8.5 + 1e-9 && h <= 11 + 1e-9;
}
