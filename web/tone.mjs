// Straight RGBA8 buffer, synchronous and in place. Optional SIMD module.
// Hosts retain their canvas and own the bytes, including the alpha channel.
function createTone(binary) {
  let tile, apply;
  if (binary && typeof WebAssembly === 'object') {
    try {
      const mod = new WebAssembly.Module(binary);
      const core = new WebAssembly.Instance(mod).exports;
      const capacity = core.vn_tone_capacity();
      if (capacity === 131072 && typeof core.vn_tone === 'function') {
        tile = new Uint8Array(core.memory.buffer, core.vn_tone_buffer(), capacity);
        apply = core.vn_tone;
      }
    } catch (_) {
      // Older WebView, a restrictive CSP, or an unsupported instruction set.
    }
  }
  function valid(n) { return Number.isInteger(n) && n >= -255 && n <= 255; }
  function shiftRGBA(data, r, g, b) {
    if (!(data instanceof Uint8ClampedArray || data instanceof Uint8Array) ||
        data.length % 4 || !valid(r) || !valid(g) || !valid(b)) throw new RangeError('RGBA8 shift');
    if (!(r || g || b)) return data;
    let start = 0;
    if (tile && data.length >= 4096) {
      try {
        while (start < data.length) {
          const source = data.subarray(start, start + tile.length);
          tile.set(source);
          if (apply(source.length, r, g, b) !== 1) throw Error('Invalid RGBA8 tile');
          source.set(source.length === tile.length ? tile : tile.subarray(0, source.length));
          start += source.length;
        }
        return data;
      } catch (_) {
        // A trap can leave scratch memory partly changed. Only fully copied
        // tiles have reached the canvas. Continue from the first untouched
        // pixel, and retire the failed instance for subsequent frames.
        tile = apply = null;
      }
    }
    if (data instanceof Uint8ClampedArray) {
      for (let i = start; i < data.length; i += 4) {
        data[i] += r;
        data[i+1] += g;
        if (b) data[i+2] += b;
      }
    } else {
      for (let i = start; i < data.length; i += 4) {
        data[i] = Math.max(0, Math.min(255, data[i]+r));
        data[i+1] = Math.max(0, Math.min(255, data[i+1]+g));
        data[i+2] = Math.max(0, Math.min(255, data[i+2]+b));
      }
    }
    return data;
  }
  return Object.freeze({ shiftRGBA, get simd() { return !!tile; } });
}

export { createTone };
