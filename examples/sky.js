// Printed paper lamps, drawn at their final size for both the poster and the scene.
function skyArt(kind) {
  const canvas = kind === 'festival' ? illustrate('night') : document.createElement('canvas');
  if (kind !== 'festival') {
    canvas.width = kind === 'pair' ? 204 : kind === 'small' ? 106 : 248;
    canvas.height = kind === 'pair' ? 154 : kind === 'small' ? 120 : 268;
  }
  const c = canvas.getContext('2d');
  function lamp(x, y, k, angle, accent = false) {
    c.save();
    c.translate(x, y);
    c.rotate(angle);
    c.scale(k, k);
    const glow = c.createRadialGradient(0, 4, 0, 0, 4, 121);
    for (const [r, color] of [
      [0, '#fff898df'],
      [0.36, '#ffb43e75'],
      [0.67, '#ff672128'],
      [1, '#ff552600']
    ])
      glow.addColorStop(r, color);
    c.fillStyle = glow;
    c.fillRect(-121, -117, 242, 242);
    const path = (shape, fill, stroke, width = 1) => {
      const p = new Path2D(shape);
      if (fill) {
        c.fillStyle = fill;
        c.fill(p);
      }
      if (stroke) {
        c.lineWidth = width;
        c.strokeStyle = stroke;
        c.stroke(p);
      }
    };
    const paper = c.createLinearGradient(0, -54, 0, 50);
    for (const [r, color] of [
      [0, '#e24843'],
      [0.3, '#ff8944'],
      [0.73, '#ffda64'],
      [0.96, '#fff7ac'],
      [1, '#ed8745']
    ])
      paper.addColorStop(r, color);
    path('M-39 -43 Q0 -63 39 -43 L36 -7 L24 46 Q0 51 -24 46 L-36 -7Z', paper, '#ffd680', 1.2);
    path('M-39 -43 L-21 -39 L-15 47 L-24 46 L-36 -7Z', '#ea523963');
    path('M39 -43 L20 -38 L15 47 L24 46 L36 -7Z', '#f5594266');
    path('M-20 -39 Q0 -33 20 -39 L14 47 L-13 47Z', '#fff39839');
    for (const y of [-35, -22, -9, 4, 17, 30]) {
      const w = 35 - (y + 35) * 0.12;
      c.beginPath();
      c.moveTo(-w, y);
      c.quadraticCurveTo(0, y + 9, w, y);
      c.strokeStyle = '#ffe3a14d';
      c.stroke();
    }
    c.beginPath();
    c.ellipse(0, 46, 24, 4, 0, 0, Math.PI * 2);
    c.fillStyle = '#c64835';
    c.fill();
    path('M-22 47 Q0 53 22 47 M0 49 Q4 56 0 69 T4 91', null, '#ffb143', 1.5);
    path('M0 51 Q-10 43 2 31 Q0 38 5 43 Q7 50 0 51', '#fffed7');
    path('M-3 62 L4 64 L7 85 L0 83Z', '#fb7351');
    if (accent) {
      c.save();
      c.translate(0, -5);
      c.rotate(-0.24);
      c.lineWidth = 1.6;
      c.strokeStyle = '#ad3539';
      c.fillStyle = '#ad3539';
      for (const r of [14, 17]) {
        c.beginPath();
        c.arc(0, 0, r, 0, 2 * Math.PI);
        c.stroke();
      }
      c.textAlign = 'center';
      c.font = 'bold 17px serif';
      c.fillText('19', 0, 6);
      c.restore();
    }
    c.restore();
  }
  if (kind === 'gold') lamp(124, 121, 1, -0.11, true);
  else if (kind === 'small') lamp(53, 52, 0.43, 0.14);
  else if (kind === 'pair') {
    lamp(54, 57, 0.38, -0.16);
    lamp(148, 102, 0.27, 0.08);
  } else if (kind === 'festival') {
    for (const [x, y, k] of [
      [62, 224, 0.31],
      [78, 390, 0.42],
      [564, 78, 0.24],
      [523, 168, 0.32],
      [797, 381, 0.3],
      [1040, 74, 0.38],
      [1290, 140, 0.19],
      [1500, 430, 0.52],
      [1377, 322, 0.33],
      [858, 88, 0.22],
      [390, 529, 0.25],
      [161, 542, 0.16],
      [947, 503, 0.4],
      [710, 451, 0.24],
      [858, 510, 0.15],
      [666, 572, 0.15],
      [310, 577, 0.16],
      [1056, 437, 0.21],
      [1394, 78, 0.35],
      [1484, 662, 0.21],
      [986, 273, 0.62]
    ])
      lamp(x, y, k, Math.sin(x) * 0.15);
    lamp(1340, 496, 1.65, -0.15, true);
    lamp(869, 290, 1.08, 0.09, true);
  }
  return canvas;
}
