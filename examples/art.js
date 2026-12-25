// Original, reproducible scenery in a 1600 × 900 logical viewport.
// Coordinates of the lantern and shoreline stay fixed across the three times of day.
function illustrate(kind) {
  const canvas = document.createElement('canvas');
  canvas.width = 1600;
  canvas.height = 900;
  const c = canvas.getContext('2d'),
    tau = Math.PI * 2;
  const night = kind === 'night',
    morning = kind === 'dawn';
  let seed = 85771;
  const rand = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 8) / 16777216;
  const fill = color => {
    c.fillStyle = color;
    c.fill();
  };
  const rect = (x, y, w, h, color) => {
    c.fillStyle = color;
    c.fillRect(x, y, w, h);
  };
  const dot = (x, y, r, color) => {
    c.beginPath();
    c.arc(x, y, r, 0, tau);
    fill(color);
  };
  const path = points => {
    c.beginPath();
    for (let j = 0; j < points.length; j += 2) c.lineTo(points[j], points[j + 1]);
  };
  const shape = (points, color) => {
    path(points);
    fill(color);
  };
  const line = (points, w, color) => {
    path(points);
    c.lineWidth = w;
    c.strokeStyle = color;
    c.stroke();
  };
  const gradient = (g, colors) => {
    for (let i = 0; i < colors.length; i++) g.addColorStop(i / (colors.length - 1), colors[i]);
    return g;
  };
  const vertical = (a, b, ...colors) => gradient(c.createLinearGradient(0, a, 0, b), colors);
  const glow = (x, y, r, color) => gradient(c.createRadialGradient(x, y, 0, x, y, r), [color, 'rgba(0,0,0,0)']);
  const lamp = (x, y, r) => {
    dot(x, y, r * 8, glow(x, y, r * 8, '#ff9455aa'));
    dot(x, y, r, '#fff2b6');
  };
  const ink = night ? '#071029' : '#102039';
  if (kind === 'beamsea' || kind === 'beambay') {
    const spread = kind === 'beamsea' ? [0, 370, 0, 809] : [1600, 358, 1600, 543];
    const g = gradient(c.createLinearGradient(1186, 255, spread[0], 500), [
      '#ffeda3b0',
      '#fff6b63d',
      '#ffeabe00'
    ]);
    shape([1186, 249, ...spread, 1186, 270], g);
    lamp(1186, 264, 8);
    return canvas;
  }
  if (kind === 'boat') {
    shape([147, 598, 224, 598, 209, 610, 162, 610], ink);
    line([187, 548, 187, 602], 3, ink);
    shape([184, 553, 184, 594, 151, 594], '#ffe8bc');
    shape([191, 562, 218, 593, 191, 593], '#e59c85');
    line([190, 552, 206, 555, 191, 558], 2, '#eb7054');
    lamp(185, 550, 2);
    for (let i = 0; i < 16; i++) rect(150 + rand() * 75, 611 + rand() * 10, rand() * 36 + 10, 1, '#fff3d487');
    return canvas;
  }
  const dusk = !night && !morning;
  const sunX = night ? 730 : morning ? 515 : 805,
    sunY = night ? 211 : morning ? 350 : 433;
  const sky = night
    ? ['#060e2a', '#112450', '#284878', '#7e7196', '#f3aaa1']
    : morning
      ? ['#327996', '#69b7cd', '#bce6df', '#f9eacb', '#ffbd9b']
      : ['#162744', '#465783', '#b07794', '#ff997b', '#ffdb90'];
  rect(0, 0, 1600, 566, vertical(0, 560, ...sky));
  c.globalCompositeOperation = 'screen';
  dot(sunX, sunY, 560, glow(sunX, sunY, 560, night ? '#5899da88' : '#ff8737e0'));
  dot(173, 420, 470, glow(173, 420, 470, night ? '#3891b844' : '#6da4e445'));
  c.globalCompositeOperation = 'source-over';
  // Stars range from scattered pinpricks to the navigation triangle.
  if (!morning)
    for (let i = 0; i < 1250; i++) {
      const x = rand() * 1600,
        y = rand() * (night ? 520 : 238),
        k = rand();
      c.globalAlpha = (night ? 0.75 : 0.45) * k * (1 - y / 600);
      dot(x, y, 0.4 + k * k * k * 1.2, '#fff5d9');
      if (k > 0.99) {
        rect(x - 0.45, y - 5, 0.9, 10, '#fff7cf');
        rect(x - 5, y - 0.45, 10, 0.9, '#fff7cf');
      }
    }
  c.globalAlpha = 1;
  if (night) {
    dot(sunX, sunY, 44, '#fff4da');
    dot(sunX - 13, sunY - 8, 40, '#274675');
  } else {
    dot(sunX, sunY, 60, morning ? '#fffdef' : '#fff6c5');
    c.globalCompositeOperation = 'screen';
    dot(sunX, sunY, 155, glow(sunX, sunY, 155, '#ffc34fbb'));
    c.globalCompositeOperation = 'source-over';
  }
  // Long, wind-sheared banks. Lit underside and shadow have different profiles.
  for (let j = 0; j < 64; j++) {
    const x = rand() * 2000 - 300,
      y = rand() * 386 + 85,
      w = 40 + rand() * 465;
    if (y < 300 && x < 700) continue;
    const ht = (j % 4 ? 1 : 2.5) * (3 + rand() * 9),
      p = [];
    for (let i = 0; i <= 26; i++) {
      const u = i / 26,
        dy = Math.sin(u * Math.PI) * (0.6 + rand() * 0.28 + 0.28 * Math.cos(u * 13));
      p.push(x + u * w, y - ht * dy - u * 9);
    }
    c.globalAlpha = 0.25 + rand() * 0.42;
    shape([...p, x + w * 0.6, y - 2, x + w * 0.24, y + 2], night ? '#405283' : morning ? '#ecf4e7' : '#985979');
    shape(
      [x, y, x + w * 0.75, y - 4, x + w * 0.33, y + 4],
      night ? '#ab899f' : morning ? '#fff3d1' : '#ffcd98'
    );
  }
  c.globalAlpha = 1;
  const sea = night
    ? ['#967597', '#235482', '#112d56', '#07122c']
    : morning
      ? ['#f4dabc', '#69b4bb', '#2c788c', '#153957']
      : ['#ef9576', '#785c83', '#314366', '#142944'];
  rect(0, 555, 1600, 345, vertical(555, 900, ...sea));
  for (let i = 0; i < 3900; i++) {
    const t = rand() ** 1.7,
      x = rand() * 1600,
      y = 556 + t * 345;
    const warm = Math.abs(x - sunX) < (25 + 275 * t) * (1 + rand() * 2);
    c.globalAlpha = rand() * (warm ? 0.9 : 0.35);
    rect(
      x,
      y,
      (3 + rand() * 34) * (0.55 + t),
      0.5 + rand() * 1.7 * (t + 0.3),
      warm ? (night ? '#c2ddff' : '#fff4bf') : rand() > 0.5 ? '#bcd7ea' : ink
    );
  }
  c.globalAlpha = 1;
  const coast = (x0, x1, y, amp, color, offset) => {
    const pts = [x0, y + 20];
    for (let x = x0; x <= x1; x += 6) {
      const t = (x - x0) / (x1 - x0);
      const h =
        Math.sin(t * Math.PI) *
        (amp * (0.57 + 0.24 * Math.sin(x / 52 + offset) + 0.13 * Math.sin(x / 18) + rand() * 0.05));
      pts.push(x, y - h);
    }
    shape([...pts, x1, y + 3, x0, y + 3], color);
  };
  coast(-240, 655, 555, 97, night ? '#283456' : morning ? '#81a7b0' : '#876588', 2);
  coast(859, 1650, 555, 75, night ? '#343e63' : morning ? '#819da7' : '#966e88', 1);
  coast(-330, 497, 567, 92, night ? '#171f43' : morning ? '#547f93' : '#504867', 7);
  coast(50, 333, 588, 22, night ? '#101d3d' : '#333452', 2);
  for (let i = 0; i < 80; i++) {
    const x = rand() * 375,
      y = 560 + rand() * 3;
    if (!morning) lamp(x, y, 0.5 + rand());
    if (i % 9 === 0) rect(x, 578, 1, rand() * 13, '#fbac7b7a');
  }
  if (!night)
    for (const [x, y, r] of [
      [680, 264, 15],
      [631, 227, 10],
      [710, 205, 7],
      [756, 246, 9],
      [717, 304, 6],
      [945, 354, 9]
    ]) {
      c.beginPath();
      c.moveTo(x - r, y - 4);
      c.quadraticCurveTo(x - 3, y - 5, x, y + 3);
      c.quadraticCurveTo(x + 3, y - 5, x + r, y - 6);
      c.strokeStyle = '#273351';
      c.lineWidth = r / 7;
      c.stroke();
    }
  // Cliff facets, short quay and structures of the radio station.
  const land = night ? '#0f1833' : morning ? '#25465c' : '#242a4a';
  const ridge = [
    792, 730, 837, 683, 881, 682, 915, 605, 953, 598, 971, 540, 1044, 528, 1074, 493, 1232, 463, 1305, 480,
    1414, 429, 1600, 408
  ];
  shape([...ridge, 1600, 900, 840, 900], land);
  shape(
    [840, 695, 911, 628, 931, 660, 917, 719, 1066, 709, 1162, 511, 1360, 571, 1600, 465, 1600, 900, 724, 900],
    ink
  );
  shape([974, 542, 1086, 512, 1000, 584, 966, 666, 942, 604], night ? '#24304b' : '#544160');
  shape(
    [...ridge, 1436, 473, 1289, 533, 1141, 509, 1010, 566, 896, 670, 799, 761],
    night ? '#172747' : morning ? '#516c65' : '#443c58'
  );
  const roof = night ? '#402c4d' : '#8c3843',
    brick = night ? '#7984a0' : '#f3bc9f',
    wall = night ? '#273555' : morning ? '#7393a6' : '#925b70';
  // Small building and radio mast
  rect(1248, 413, 157, 62, wall);
  shape([1248, 407, 1290, 374, 1331, 411, 1331, 475, 1248, 475], brick);
  shape([1232, 417, 1289, 365, 1384, 365, 1426, 414, 1324, 414, 1289, 378, 1249, 417], roof);
  line([1231, 419, 1290, 364, 1386, 364], 4, '#ffcc8c');
  for (let i = 0; i < 4; i++) rect(1266 + i * 36, 428, 18, 23, night ? '#ffd58a' : ink);
  line([1358, 364, 1371, 163, 1384, 364], 3, ink);
  rect(1369, 128, 3, 230, ink);
  for (let i = 0; i < 6; i++) rect(1354 + i * 2, 197 + i * 24, 33 - i * 3, 2, ink);
  lamp(1370, 127, 2.5);
  const wire = (x, y, x1, y1, d) => {
    c.beginPath();
    c.moveTo(x, y);
    c.quadraticCurveTo((x + x1) / 2, (y + y1) / 2 + d, x1, y1);
    c.strokeStyle = ink;
    c.lineWidth = 2;
    c.stroke();
  };
  wire(1370, 173, 1578, 293, 95);
  wire(1370, 183, 1578, 306, 115);
  line([1360, 362, 1415, 433], 3, ink);
  rect(1574, 270, 9, 170, ink);
  rect(1554, 290, 46, 7, ink);
  // Tapered tower, warm left rim, recessed doors and railings.
  const facade = gradient(c.createLinearGradient(1132, 0, 1240, 0), [
    brick,
    night ? '#8e8495' : '#ffdda7',
    wall,
    land
  ]);
  shape([1160, 304, 1212, 304, 1240, 505, 1133, 505], facade);
  for (const y of [345, 426]) {
    const w = 26 + (y - 304) * 0.135;
    shape(
      [1186 - w, y, 1186 + w, y, 1190 + w, y + 29, 1182 - w, y + 29],
      gradient(c.createLinearGradient(1140, 0, 1232, 0), [morning ? '#fa8761' : '#dc5846', roof, land])
    );
  }
  rect(1173, 465, 20, 40, ink);
  rect(1164, 386, 9, 19, ink);
  rect(1167, 320, 7, 12, ink);
  rect(1129, 501, 116, 9, ink);
  shape([1146, 294, 1226, 294, 1210, 312, 1162, 312], land);
  rect(1140, 290, 92, 9, ink);
  rect(1156, 240, 60, 50, land);
  rect(1160, 245, 52, 36, night ? '#ffd182' : '#ffb872');
  rect(1149, 236, 74, 7, ink);
  shape([1145, 236, 1186, 207, 1227, 236], roof);
  line([1146, 236, 1186, 207], 2.5, '#f6b26e');
  rect(1184, 180, 4, 33, ink);
  dot(1186, 209, 6, ink);
  for (const x of [1160, 1175, 1196, 1210]) rect(x, 242, 3, 48, ink);
  rect(1139, 274, 94, 3, ink);
  for (let i = 0; i <= 8; i++) rect(1140 + i * 11.3, 274, 2, 20, ink);
  if (!morning) {
    c.globalCompositeOperation = 'screen';
    dot(1186, 263, 105, glow(1186, 263, 105, '#fec466c9'));
    lamp(1186, 263, 6);
    c.globalCompositeOperation = 'source-over';
  }
  // Low fence, footpath and shrubs.
  for (let i = 0; i < 8; i++) rect(962 + 26 * i, 524 - i * 5, 4, 31, ink);
  line([962, 530, 1144, 495], 3, ink);
  line([962, 542, 1144, 507], 2, ink);
  shape(
    [1150, 511, 1249, 524, 1190, 544, 1213, 575, 1420, 706, 1230, 542, 1294, 526, 1183, 511],
    night ? '#515076' : '#b87366'
  );
  for (let j = 0; j < 5; j++) {
    const x0 = 1020 + j * 70,
      y0 = 535 + j * 22;
    for (let i = 0; i < 165; i++) {
      const x = x0 + rand() * 580,
        y = y0 - 58 * Math.sin((x - x0) / 170) + rand() * 79;
      dot(x, y, 2 + rand() * 9, j % 2 ? ink : land);
    }
  }
  for (let i = 0; i < 500; i++) {
    const x = rand() * 1750,
      y = 817 + 85 * Math.sin(x / 200) - Math.max(0, x - 980) * 0.4 + rand() * 215;
    const h = rand() * 105 + 10;
    line([x, y, x - h * 0.15, y - h * 0.63, x - h * 0.45, y - h], 1 + rand() * 4, ink);
    if (i % 5 === 0) line([x - h * 0.45, y - h, x - h * 0.6, y - h * 1.21], 5, ink);
  }
  return canvas;
}
