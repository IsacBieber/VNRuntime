import * as zlib from 'node:zlib';

// Optional build-time metadata for still, non-interlaced RGBA8 PNG. Predictors
// never mix channels, so only the alpha byte of each pixel needs unfiltering.
// Do not resample, re-encode or change the source asset or its logical origin.
function paeth(a, b, c) {
  const x = Math.abs(b - c),
    y = Math.abs(a - c),
    z = Math.abs(a + b - c - c);
  return x <= y && x <= z ? a : y <= z ? b : c;
}
export function alphaBounds(bytes) {
  if (
    typeof zlib.crc32 !== 'function' ||
    bytes.length < 45 ||
    bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a'
  )
    return null;
  const w = bytes.readUInt32BE(16),
    h = bytes.readUInt32BE(20);
  if (
    !w ||
    !h ||
    w > 32768 ||
    h > 32768 ||
    w * h > 16 * 1024 * 1024 ||
    bytes.subarray(24, 29).toString('hex') !== '0806000000'
  )
    return null;
  let at = 8,
    end = false;
  const chunks = [];
  while (at + 12 <= bytes.length) {
    const size = bytes.readUInt32BE(at),
      tail = at + 8 + size;
    if (tail + 4 > bytes.length || zlib.crc32(bytes.subarray(at + 4, tail)) !== bytes.readUInt32BE(tail))
      return null;
    const kind = bytes.toString('latin1', at + 4, at + 8);
    if (at === 8) {
      if (kind !== 'IHDR' || size !== 13) return null;
    } else if (kind === 'IDAT') {
      if (chunks.length >= 65536) return null;
      chunks.push(bytes.subarray(at + 8, tail));
    } else if (kind === 'IEND') {
      end = size === 0 && tail + 4 === bytes.length;
      break;
    } else if (!['sRGB', 'gAMA', 'cHRM', 'iCCP', 'pHYs', 'sBIT', 'bKGD', 'tIME'].includes(kind)) {
      // Among others: orientation metadata, animation, unknown critical chunks.
      return null;
    }
    at = tail + 4;
  }
  if (!end || !chunks.length) return null;
  const stride = 4 * w + 1;
  let raw;
  try {
    raw = zlib.inflateSync(Buffer.concat(chunks), { maxOutputLength: stride * h });
  } catch {
    return null;
  }
  if (raw.length !== stride * h) return null;
  let left = w,
    top = h,
    right = 0,
    bottom = 0;
  const row = new Uint8Array(w);
  for (let y = 0; y < h; y++) {
    const filter = raw[y * stride];
    if (filter > 4) return null;
    let a = 0,
      c = 0;
    for (let x = 0, j = y * stride + 4; x < w; x++, j += 4) {
      const b = row[x];
      const predict =
        filter === 0 ? 0 : filter === 1 ? a : filter === 2 ? b : filter === 3 ? (a + b) >>> 1 : paeth(a, b, c);
      a = row[x] = (raw[j] + predict) & 255;
      c = b;
      if (!a) continue;
      if (x < left) left = x;
      if (x >= right) right = x + 1;
      if (y < top) top = y;
      bottom = y + 1;
    }
    // A larger bounding box cannot qualify, regardless of later rows.
    if (4 * (right - left) * (bottom - top) >= 3 * w * h && bottom) return null;
  }
  if (!bottom) return null;
  return [w, h, left, top, right - left, bottom - top];
}
