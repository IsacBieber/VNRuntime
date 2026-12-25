// Host bridge shared by both offline bundles. Own the module and its tiny
// private IO buffer per player. No access to script or Android native memory.
export function sharedHost(bytes) {
  if (!bytes) return null;
  try {
    const api = new WebAssembly.Instance(new WebAssembly.Module(bytes), {}).exports;
    const capacity = api.vn_frame_capacity();
    if (api.vn_frame_version() !== 1 || capacity !== 16 || !api.vn_input_end) return null;
    const io = new Int32Array(api.memory.buffer, api.vn_frame_buffer(), 4 * capacity);
    return {
      input: (up, peakX, peakY) => api.vn_input_end(0, up, peakX, peakY),
      regions(width, height, previous, next) {
        if (!previous || width < 1 || height < 1 || width > 32768 || height > 32768) return null;
        // An unchanged fractional layer can still intersect another layer's
        // damage. Never replace subpixel sampling with integer rectangles.
        for (const g of next)
          if (g && (!Number.isInteger(g.x) || !Number.isInteger(g.y))) return null;
        let n = 0;
        for (let i = 0; i < Math.max(previous.length, next.length); i++) {
          const a = previous[i], b = next[i];
          if (!a && !b) continue;
          if (a && b && a.asset === b.asset && a.x === b.x && a.y === b.y &&
              a.w === b.w && a.h === b.h && a.opacity === b.opacity) continue;
          for (const r of [a, b]) {
            if (!r) continue;
            if (n === capacity) return null;
            const right = r.x + r.w, bottom = r.y + r.h;
            // VN scenes use integer pixel coordinates. Fall back before any
            // conversion that could wrap or silently truncate a future format.
            if (![r.x,r.y,right,bottom].every(v => (v | 0) === v)) return null;
            io[n*4] = r.x;
            io[n*4+1] = r.y;
            io[n*4+2] = right;
            io[n*4+3] = bottom;
            n++;
          }
        }
        let count = api.vn_frame_plan(width, height, n, 4096);
        if (count < 0 || count > capacity) return null;
        // Cropping a translucent draw can change the browser's rounding at
        // the edge. Expand intersecting foreground sprites transitively; draw
        // them with exactly the original source, origin, size and opacity.
        const base = next.find(v => v);
        for (let pass=0; pass<=next.length; pass++) {
          let more = count;
          for (const g of next) {
            if (!g || (g === base && g.opacity === 255)) continue;
            const l=Math.max(0,g.x), t=Math.max(0,g.y);
            const r=Math.min(width,g.x+g.w), b=Math.min(height,g.y+g.h);
            if (l>=r || t>=b) continue;
            let partial = false;
            for (let i=0; i<count*4; i+=4) {
              if (io[i]>=r || io[i+1]>=b || io[i+2]<=l || io[i+3]<=t) continue;
              if (io[i]>l || io[i+1]>t || io[i+2]<r || io[i+3]<b) partial=true;
            }
            if (!partial) continue;
            if (more===capacity || pass===next.length) return null;
            io.set([l,t,r,b],4*more++);
          }
          if (more===count) break;
          const m = api.vn_frame_plan(width,height,more,4096);
          if (m<1 || m>capacity) return null;
          count=m;
        }
        let pixels = 0;
        for (let i = 0; i < count*4; i+=4)
          pixels += (io[i+2] - io[i]) * (io[i+3] - io[i+1]);
        // At high coverage a single full clear is cheaper than clipping.
        if (pixels * 4 >= width * height * 3) return null;
        return { rects: io.subarray(0, count*4), pixels };
      }
    };
  } catch {
    // Older Android WebViews still have the JNI VM and full scene renderer.
    return null;
  }
}

export function intent(host, up, peakX, peakY) {
  if (host) return host.input(up, peakX, peakY);
  if (up > 42 && up > peakX * 1.25) return 2;
  return peakX < 15 && peakY < 15 ? 1 : 0;
}
