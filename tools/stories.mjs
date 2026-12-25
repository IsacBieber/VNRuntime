import fs from 'node:fs';
import bgi from '../examples/radio.bgi.mjs';
import { writeProgram, compileFile } from './compile.mjs';

// Compile the examples without recreating or replacing any media.
// Keep example sources read-only, including in a clean checkout.
if (JSON.stringify(bgi) !== JSON.stringify(JSON.parse(fs.readFileSync('examples/radio.bgi.json', 'utf8'))))
  throw Error('The public BGI sample and its generator disagree');
const resources = {};
for (const id of ['dusk', 'dawn', 'night', 'beamsea', 'beambay', 'boat']) resources[id] = 'image';
for (const id of ['drift', 'nocturne', 'relay', 'signal', 'wave']) resources[id] = 'audio';

for (const [type, suffix] of [
  ['bgi', 'bgi.json'],
  ['kag', 'ks']
]) {
  const compiled = compileFile('examples/radio.' + suffix, 'radio', resources, ['tune']);
  const meta = writeProgram(compiled, 'out/' + type + '.vnb');
  console.log(type, meta.sources.length, 'ops', compiled.bytes.length, 'bytes');
}
