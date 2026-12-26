// Size a save or validation message without materializing a second large buffer.
// Count as TextEncoder does, including replacement of unpaired surrogates.
function utf8ByteLength(text) {
  if (typeof text !== 'string') throw new TypeError('Expected a string');
  if (text.length < 262144 && typeof TextEncoder === 'function') {
    return new TextEncoder().encode(text).length;
  }

  // Each UTF-16 code unit is at least one byte. Find the runs that need
  // extra bytes. A surrogate pair needs two more in total, as does U+FFFD.
  let bytes = text.length;
  const wide = /[^\x00-\x7f]/g;
  let budget = Math.max(1, text.length >>> 7);
  let i = 0;
  while (wide.test(text)) {
    i = wide.lastIndex - 1;
    // For alternating runs, finish with a single scan once the search
    // budget is spent. Both paths count each code unit exactly once.
    --budget;
    do {
      const c = text.charCodeAt(i++);
      if (c >= 128) bytes += c < 2048 ? 1 : 2;
      if ((c & 0xfc00) === 0xd800 && (text.charCodeAt(i) & 0xfc00) === 0xdc00) ++i;
    } while (budget ? text.charCodeAt(i) >= 128 : i < text.length);
    if (!budget) break;
    wide.lastIndex = i;
  }
  // Legacy RegExp.input otherwise retains the entire last save.
  if (i) /x/.test('x');
  return bytes;
}

export { utf8ByteLength };
