// QR codes for labels. A QR code carries exactly the same text as the bar
// code would, so a bin or part reads the same either way: which one is
// printed is only a matter of what the shop's scanners and phones read best.
// Made with the encoder that ships inside the decoder library already in use.
import { QRCodeDecoderErrorCorrectionLevel, QRCodeEncoder } from "@zxing/library";
import { canEncode } from "./code128.ts";

/** The quiet zone a QR code needs on every side, in modules. */
export const QR_QUIET = 4;

/** The dark squares, row by row. Null when the text can't be printed. */
export function qrMatrix(text: string): boolean[][] | null {
  if (!canEncode(text)) return null;
  // Level M: reads with about a sixth of the code scuffed or covered, which suits a shop shelf.
  const m = QRCodeEncoder.encode(text, QRCodeDecoderErrorCorrectionLevel.M).getMatrix();
  const rows: boolean[][] = [];
  for (let y = 0; y < m.getHeight(); y++) {
    const row: boolean[] = [];
    for (let x = 0; x < m.getWidth(); x++) row.push(m.get(x, y) === 1);
    rows.push(row);
  }
  return rows;
}

/** The QR code as a square SVG that stretches to the size it is given. Empty when the text can't be printed. */
export function qrSvg(text: string): string {
  const m = qrMatrix(text);
  if (!m) return "";
  const size = m.length + QR_QUIET * 2;
  let d = "";
  m.forEach((row, y) => {
    // One run of dark squares in a row becomes one stroke of the path.
    for (let x = 0; x < row.length; x++) {
      if (!row[x]) continue;
      let end = x;
      while (end + 1 < row.length && row[end + 1]) end++;
      d += `M${x + QR_QUIET} ${y + QR_QUIET}h${end - x + 1}v1h-${end - x + 1}z`;
      x = end;
    }
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" role="img" aria-label="QR code ${text.replace(/[<>&"]/g, "")}" shape-rendering="crispEdges"><rect width="${size}" height="${size}" fill="#fff"/><path fill="#000" d="${d}"/></svg>`;
}
