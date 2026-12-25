import fs from 'node:fs';
import { browser } from '../tools/headless.mjs';
import { controls } from './ui-kit.mjs';
import { playLantern } from './lantern-ui.mjs';

fs.mkdirSync('out/ui', { recursive: true });
const result = await browser(async p => {
  await p.resize(1160, 540, true);
  const navigate = () => controls(p).open('out/lantern/index.html');
  await navigate();
  return playLantern(p, navigate, true);
});
fs.writeFileSync('out/lantern.json', JSON.stringify(result, null, 2) + '\n');
console.log(result);
