import assert from "node:assert/strict";
import { test } from "node:test";
import { decodePixels, type Pixels } from "../lib/decode.ts";
import { QR_QUIET, qrMatrix, qrSvg } from "../lib/qr.ts";

/** Draws the squares as a picture, 6 pixels a module, the way a label prints. */
function picture(m: boolean[][]): Pixels {
  const unit = 6;
  const size = (m.length + QR_QUIET * 2) * unit;
  const data = new Uint8ClampedArray(size * size * 4).fill(245);
  m.forEach((row, y) =>
    row.forEach((dark, x) => {
      if (!dark) return;
      for (let dy = 0; dy < unit; dy++) {
        for (let dx = 0; dx < unit; dx++) {
          const i = (((y + QR_QUIET) * unit + dy) * size + (x + QR_QUIET) * unit + dx) * 4;
          data[i] = data[i + 1] = data[i + 2] = 15;
        }
      }
    }),
  );
  for (let i = 3; i < data.length; i += 4) data[i] = 255;
  return { data, width: size, height: size };
}

test("a printed QR code reads back as the same text the bar code carries", () => {
  for (const text of ["MCD-A-03-2", "EFF-1-105-07-3-12", "A-3", "830-FS-08", "2603-08", "Bin ~ {x} | 7"]) {
    const m = qrMatrix(text);
    assert.ok(m, text);
    assert.equal(decodePixels(picture(m)), text);
  }
});

test("a QR code is square, small for a short code, and bigger only when it has to be", () => {
  const short = qrMatrix("A-3")!;
  assert.equal(short.length, 21, "the smallest QR size");
  assert.ok(short.every((r) => r.length === 21));
  assert.ok(qrMatrix("X".repeat(40))!.length > 21);
  assert.ok(short[0].slice(0, 7).every(Boolean) && !short[0][7], "the finder square is in the corner");
});

test("what can't be printed is refused, and the SVG is well formed", () => {
  assert.equal(qrMatrix(""), null);
  assert.equal(qrMatrix("Ünïcode"), null, "the same limit as the bar code, so both always carry the same text");
  assert.equal(qrSvg("é"), "");
  const svg = qrSvg("MCD-A-03-2");
  assert.ok(svg.startsWith("<svg ") && svg.endsWith("</svg>"));
  assert.ok(svg.includes(`viewBox="0 0 ${21 + QR_QUIET * 2} ${21 + QR_QUIET * 2}"`), "a quiet zone on every side");
  assert.ok(/<path fill="#000" d="M\d+ \d+h\d+v1h-\d+z/.test(svg));
  assert.ok(!qrSvg('A<b>"&').includes("<b>"));
});
