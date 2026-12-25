// Generate the sample sound effects and music locally from the example code.
import fs from 'node:fs';
fs.mkdirSync('out/media', { recursive: true });

const hz = 22050,
  pi = Math.PI,
  turn = 2 * pi;
function wave(id, length, fn) {
  const n = Math.round(length * hz),
    b = Buffer.alloc(44 + 2 * n);
  b.write('RIFF', 0);
  b.writeUInt32LE(36 + 2 * n, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(hz, 24);
  b.writeUInt32LE(2 * hz, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(2 * n, 40);
  for (let i = 0; i < n; i++) {
    const v = fn(i / hz, length);
    if (!Number.isFinite(v)) throw Error('nonfinite sample');
    b.writeInt16LE(Math.round(Math.max(-0.96, Math.min(0.96, v)) * 32000), 44 + i * 2);
  }
  fs.writeFileSync('out/media/' + id + '.wav', b);
}
let state = 18;
const noise = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2147483648 - 1;
const bell = (t, f) =>
  t < 0
    ? 0
    : (1 - Math.exp(-70 * t)) *
      Math.exp(-2.8 * t) *
      (Math.sin(f * turn * t) + 0.23 * Math.sin(f * 2.001 * turn * t) + 0.11 * Math.sin(f * 3.01 * turn * t));
wave('signal', 0.94, t => (bell(t, 660) + bell(t - 0.19, 990)) * 0.35);
wave(
  'relay',
  0.28,
  t => noise() * (0.42 * Math.exp(-60 * t) + (t > 0.083 ? 0.33 * Math.exp(-85 * (t - 0.083)) : 0))
);
let filtered = 0;
wave('wave', 3.8, (t, len) => {
  filtered = 0.965 * filtered + 0.035 * noise();
  return (filtered * 1.55 + 0.027 * noise()) * Math.sin((pi * t) / len) ** 2;
});
for (const [id, notes, bass] of [
  ['drift', [64, 69, 71, 76, 74, 71, 69, 66, 62, 64, 69, 71, 73, 71, 64, 62], [45, 42, 38, 40]],
  ['nocturne', [69, 64, 60, 62, 64, 67, 62, 59, 57, 60, 64, 69, 67, 64, 62, 59], [41, 43, 45, 40]]
]) {
  const tone = m => 440 * Math.pow(2, (m - 69) / 12);
  const length = 16;
  const events = [];
  notes.forEach((note, i) => {
    const t = i + (i % 4 === 1 ? 0.25 : 0);
    events.push([t, tone(note), 0.225, 1.22]);
    if (i % 4 === 2) events.push([t + 0.5, tone(note + 12), 0.055, 0.75]);
    if (i % 4 === 0) {
      const f = tone(bass[i / 4]);
      for (const [k, v] of [
        [1, 0.13],
        [1.5, 0.077],
        [2, 0.058]
      ])
        events.push([i, f * k, v, 0.75]);
    }
  });
  wave(id, length, t => {
    let sample = 0;
    for (const [when, f, v, d] of events) {
      const a = t >= when ? t - when : t - when + length;
      if (a > 7) continue;
      const envelope = Math.min(1, (7 - a) * 4) * (1 - Math.exp(-12 * a)) * Math.exp(-a * d);
      sample +=
        v *
        envelope *
        (Math.sin(turn * f * a) + 0.29 * Math.sin(turn * 2.001 * f * a) + 0.045 * Math.sin(turn * 3 * f * a));
    }
    return sample;
  });
}
