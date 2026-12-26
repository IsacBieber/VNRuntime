// Paint an immutable base and an optional transparent overlay at their
// natural size on a dedicated, untransformed 2D canvas. Bounds are trusted
// half-open pixel extents [left, top, right, bottom] covering *all* nonzero
// alpha. Unknown bounds are safe. A source must not change under the same
// identity. A shade pass must act on each pixel separately and preserve alpha.
function createLayerPainter(shade) {
  const previous = new WeakMap(), ids = new WeakMap(), watched = new WeakSet();

  // Store tokens, never a reference to an image or its decoded bitmap.
  function identity(image) {
    let key = ids.get(image);
    if (!key) { key = {}; ids.set(image, key); }
    return key;
  }
  function invalidate(canvas) {
    previous.delete(canvas);
  }
  function lost() { invalidate(this); }

  function valid(rect, w, h) {
    return Array.isArray(rect) && rect.length === 4 &&
      Number.isSafeInteger(rect[0]) && Number.isSafeInteger(rect[1]) &&
      Number.isSafeInteger(rect[2]) && Number.isSafeInteger(rect[3]) &&
      rect[0] >= 0 && rect[1] >= 0 && rect[0] < rect[2] && rect[1] < rect[3] &&
      rect[2] <= w && rect[3] <= h;
  }
  function union(a, b) {
    return [Math.min(a[0], b[0]), Math.min(a[1], b[1]),
      Math.max(a[2], b[2]), Math.max(a[3], b[3])];
  }
  function blit(ctx, image, rect) {
    const x = rect[0], y = rect[1], w = rect[2] - x, h = rect[3] - y;
    ctx.drawImage(image, x, y, w, h, x, y, w, h);
  }

  function draw(ctx, base, overlay, w, h, mode, baseBounds, overlayBounds) {
    const canvas = ctx.canvas;
    const old = previous.get(canvas);
    previous.delete(canvas);
    const known = canvas && canvas.width === w && canvas.height === h &&
      base.naturalWidth === w && base.naturalHeight === h &&
      overlay && valid(overlayBounds, w, h) &&
      overlay.naturalWidth >= overlayBounds[2] && overlay.naturalHeight >= overlayBounds[3] &&
      typeof canvas.addEventListener === 'function' &&
      !(typeof ctx.isContextLost === 'function' && ctx.isContextLost());
    let area = null, token;
    if (known) {
      if (!watched.has(canvas)) {
        canvas.addEventListener('contextlost', lost);
        canvas.addEventListener('contextrestored', lost);
        watched.add(canvas);
      }
      token = identity(base);
      if (old && old.base === token && old.w === w && old.h === h && old.mode === mode)
        area = union(old.overlay, overlayBounds);
    }
    if (area) {
      // Include the old extent. Drawing the new overlay alone would leave
      // stale pixels wherever the old expression was larger or displaced.
      ctx.clearRect(area[0], area[1], area[2] - area[0], area[3] - area[1]);
      blit(ctx, base, area);
      blit(ctx, overlay, overlayBounds);
    } else {
      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(base, 0, 0);
      if (overlay) ctx.drawImage(overlay, 0, 0);
    }
    if (mode) {
      const box = area || (known && valid(baseBounds, w, h)
        ? union(baseBounds, overlayBounds) : [0, 0, w, h]);
      const pixels = ctx.getImageData(box[0], box[1], box[2] - box[0], box[3] - box[1]);
      shade(pixels.data, mode);
      ctx.putImageData(pixels, box[0], box[1]);
    }
    // A partial write, bad source, exception or lost context must never
    // qualify the next frame for a partial update.
    if (known && !(typeof ctx.isContextLost === 'function' && ctx.isContextLost()))
      previous.set(canvas, { base:token, w, h, mode, overlay:overlayBounds.slice() });
    return area;
  }
  return { draw, invalidate };
}

export { createLayerPainter };
