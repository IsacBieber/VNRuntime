import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { identifier } from '../lib/ir.mjs';
import { alphaBounds } from './alpha.mjs';

const mime = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg'
};
const MiB = 1024 * 1024;
function fileDigest(name) {
  const hash = createHash('sha256'),
    buf = Buffer.allocUnsafe(512 * 1024);
  const fd = fs.openSync(name, 'r');
  try {
    for (;;) {
      const n = fs.readSync(fd, buf, 0, buf.length, null);
      if (!n) break;
      hash.update(buf.subarray(0, n));
    }
    return hash.digest('hex');
  } finally {
    fs.closeSync(fd);
  }
}

export function mediaFiles(input, base, out, { inline, split }) {
  const assets = Object.create(null),
    external = Object.create(null),
    types = Object.create(null);
  const entries = new Map();
  let total = 0;
  if (split) fs.mkdirSync(path.join(out, 'media'), { recursive: true });
  for (const [id, rel] of Object.entries(input)) {
    identifier(id, 'media');
    const ext = path.extname(rel).toLowerCase(),
      type = mime[ext];
    if (!type) throw Error('Unknown asset type ' + rel);
    const file = path.resolve(base, rel);
    const { size } = fs.statSync(file);
    if (!size || size > 32 * MiB) throw Error('Media file outside 1 byte to 32 MiB range: ' + rel);
    total += size;
    types[id] = type.split('/')[0];
    const payload = inline || ext === '.png' ? fs.readFileSync(file) : null;
    const crop = ext === '.png' ? alphaBounds(payload) : null;
    if (inline) {
      if (total > 32 * MiB) throw Error('Inline budget exceeded (32 MiB). Use --split');
      assets[id] = { mime: type, data: payload.toString('base64') };
      if (crop) assets[id].crop = crop;
    }
    if (split) {
      const sha = payload ? createHash('sha256').update(payload).digest('hex') : fileDigest(file);
      const target = 'media/' + sha + ext;
      if (!entries.has(target)) {
        const dest = path.join(out, target);
        if (!fs.existsSync(dest)) fs.copyFileSync(file, dest, fs.constants.COPYFILE_EXCL);
        if (fileDigest(dest) !== sha) throw Error('Conflicting output: ' + target);
        entries.set(target, { path: target, size, sha, mime: type });
      }
      external[id] = crop ? { ...entries.get(target), crop } : entries.get(target);
    }
  }
  // Only entries in this allowlist belong to this build. Never glob an old media directory.
  if (split)
    fs.writeFileSync(path.join(out, 'media.json'), JSON.stringify([...entries.values()], null, 2) + '\n');
  return { assets, external, types };
}
