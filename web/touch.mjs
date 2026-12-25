// Chromium can suppress the first compatibility click immediately after a
// fling. Route genuine taps at pointer-up. Keep native scrolling, mouse clicks,
// assistive technology and keyboard activation. Never retarget a late click
// to a new button underneath a dialog or a choice that just disappeared.
export function bindTouch(doc, valid) {
  const fingers = new Set();
  let down = null,
    last = null;
  const direct = e => e.pointerType === 'touch' || e.pointerType === 'pen';
  const moved = (a, e) => Math.hypot(e.clientX - a.x, e.clientY - a.y) > 14;
  const mark = e => {
    last = { x: e.clientX, y: e.clientY, at: performance.now() };
  };
  doc.addEventListener(
    'pointerdown',
    e => {
      if (!direct(e)) return;
      fingers.add(e.pointerId);
      const target = e.target.closest('button');
      if (!target || e.button !== 0 || !e.isPrimary || fingers.size !== 1 || target.disabled) {
        down = null;
        return;
      }
      down = { id: e.pointerId, x: e.clientX, y: e.clientY, target };
    },
    true
  );
  doc.addEventListener(
    'pointermove',
    e => {
      if (down?.id === e.pointerId && moved(down, e)) down = null;
    },
    true
  );
  doc.addEventListener(
    'pointercancel',
    e => {
      fingers.delete(e.pointerId);
      if (down?.id === e.pointerId) down = null;
    },
    true
  );
  doc.addEventListener(
    'pointerup',
    e => {
      if (!direct(e)) return;
      fingers.delete(e.pointerId);
      const start = down;
      down = null;
      if (!start && !e.target.closest('button')) return;
      mark(e);
      if (!start || start.id !== e.pointerId || moved(start, e)) return;
      const b = start.target;
      // The reading surface owns its drag, token and gesture arbitration.
      if (b.id === 'field' || !valid() || !b.isConnected || b.disabled || b.closest('[inert]')) return;
      if (b.contains(doc.elementFromPoint(e.clientX, e.clientY))) b.click();
    },
    true
  );
  doc.addEventListener(
    'mousedown',
    e => {
      if (e.sourceCapabilities?.firesTouchEvents && last && performance.now() - last.at < 750)
        e.preventDefault();
    },
    true
  );
  doc.addEventListener(
    'click',
    e => {
      if (!last || !e.isTrusted || !e.detail || performance.now() - last.at > 750) return;
      if (
        !direct(e) &&
        !e.sourceCapabilities?.firesTouchEvents &&
        (e.pointerType === 'mouse' || moved(last, e))
      )
        return;
      e.preventDefault();
      e.stopImmediatePropagation();
    },
    true
  );
}
