import fs from 'node:fs';
import { browser } from './headless.mjs';
fs.mkdirSync('out/media', { recursive: true });
const art = fs.readFileSync('examples/art.js', 'utf8');
await browser(async p => {
  await p.evaluate(art);
  await p.evaluate(fs.readFileSync('examples/sky.js', 'utf8'));
  for (const name of ['festival', 'gold', 'small', 'pair']) {
    const encoded = await p.evaluate("skyArt('" + name + "').toDataURL('image/png').split(',')[1]");
    fs.writeFileSync('out/media/' + name + '.png', Buffer.from(encoded, 'base64'));
  }
  if (process.argv.includes('--sky-only')) return;
  for (const name of ['dusk', 'night', 'dawn', 'beamsea', 'beambay', 'boat']) {
    const encoded = await p.evaluate("illustrate('" + name + "').toDataURL('image/png').split(',')[1]");
    fs.writeFileSync('out/media/' + name + '.png', Buffer.from(encoded, 'base64'));
  }
  const preview = await p.evaluate(
    "(()=>{let a=document.createElement('canvas');a.width=800;a.height=450;a.getContext('2d').drawImage(illustrate('dusk'),0,0,800,450);return a.toDataURL().split(',')[1]})()"
  );
  fs.writeFileSync('out/preview.png', Buffer.from(preview, 'base64'));
});
