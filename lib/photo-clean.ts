// Takes the hidden details out of a JPEG before it is stored: where it was
// taken (GPS), the phone it came from, and anything else a camera tucks in.
// The picture itself is untouched. Equipment photos can be shown to the public,
// so nothing is stored that says where a machine was photographed.

/** True when the bytes start like a JPEG. */
export function isJpeg(b: Uint8Array): boolean {
  return b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
}

/**
 * The same JPEG without its metadata segments (APP1 to APP15, which hold EXIF,
 * GPS and XMP, and comments). APP0 (the JFIF header) stays. Returns null when
 * the bytes aren't a JPEG we can read.
 */
export function stripJpegMeta(input: Uint8Array): Uint8Array | null {
  if (!isJpeg(input)) return null;
  const out: Uint8Array[] = [input.subarray(0, 2)];
  let i = 2;
  while (i + 4 <= input.length) {
    if (input[i] !== 0xff) return null;
    const marker = input[i + 1];
    // Padding between segments.
    if (marker === 0xff) {
      i += 1;
      continue;
    }
    // Start of scan: the picture data runs from here to the end.
    if (marker === 0xda) {
      out.push(input.subarray(i));
      return join(out);
    }
    const len = (input[i + 2] << 8) | input[i + 3];
    if (len < 2 || i + 2 + len > input.length) return null;
    const meta = (marker >= 0xe1 && marker <= 0xef) || marker === 0xfe;
    if (!meta) out.push(input.subarray(i, i + 2 + len));
    i += 2 + len;
  }
  return null;
}

function join(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
