// Mirrors core/vn.cpp makeView/between. All integer products are below 2^53.
// A frame is an immutable render plan. The engine is only notified at the
// boundary (or on skip), so a late display frame cannot deliver a script event.
const unit = 65535;
function fraction(time, duration) {
  if (time >= duration) return unit;
  const t = Math.trunc((time * unit) / duration);
  return Math.trunc((t * t * (3 * unit - 2 * t)) / (unit * unit));
}
function project(layers, { index, from, to }, mix) {
  const lerp = key => from[key] + Math.trunc(((to[key] - from[key]) * mix) / unit);
  layers[index] = { asset: to.asset, x: lerp('x'), y: lerp('y'), opacity: lerp('opacity') };
}
export function sampleFrame(frame, elapsed) {
  if (frame.phase !== 'timer' || frame.fx === 'NONE') return frame;
  const time = frame.duration - frame.remain + Math.min(frame.remain, Math.max(0, Math.trunc(elapsed)));
  const mix = fraction(time, frame.duration);
  if (!frame.motion && !frame.tracks) return { ...frame, mix: mix / unit };
  const layers = frame.layers.slice();
  if (frame.motion) project(layers, frame.motion, mix);
  else
    for (const track of frame.tracks)
      project(layers, track, track.duration === frame.duration ? mix : fraction(time, track.duration));
  return { ...frame, mix: mix / unit, layers };
}
